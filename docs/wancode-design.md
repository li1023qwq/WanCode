# WanCode 设计文档

> **迁移历史文档**：本文记录 2026-11-19 至 2026-11-20 的产品设计、Electron 阶段决策、旧架构实测与迁移过程，不代表 WanCode 1.0.0 的当前实现。
>
> 当前实现使用 Rust + Tauri 2 + Vue 3，代码位于仓库根目录的 `Cargo.toml`、`crates/`、`ui/src-tauri/` 与 `ui/src/`。Electron 实现已移除，分发只保留 Windows x64 NSIS 安装包。

> 路线 C：OpenCode 只作内核，UI 完全自研。
> v0.3 · 2026-11-20（M0 冒烟 / M1 UI MVP / M2 桌面壳 / M3 品牌化与发布 / M4 体验收口 均已交付，实测记录见 §8）
> 核查基线：`anomalyco/opencode@d33b578`（dev 分支，2026-11-19 的浅克隆快照，位于 `research/opencode/`，仅作参考，永不入库）+ npm 上 v2 包 `2.3.2`。

---

## 0. 结论摘要

1. **采用 sidecar 架构**：WanCode = Electron 壳 + 随包分发的 `opencode` CLI（本地 server 模式）+ Vue 3 自研 UI，前后端走 HTTP + SSE。
2. **不对上游打任何 patch**。升级 = 更换 pinned 的 CLI 版本，跑一遍契约回归。
3. 官方的聊天 UI（`@opencode/app`、`@opencode/session-ui`）**没有发布到 npm**，且是 SolidJS、强耦合内部包，**不复用**；只复用发布出来的 `@opencode/client`（纯 fetch 客户端）。
4. 复用官方 Electron 打包思路：CLI 二进制放在 `app.asar` 之外，由主进程拉起（官方桌面端同款做法）。
5. MVP 预计 1.5–2 周（不含签名、打磨）。需要你拍板的 4 项见 §10。

---

## 1. 目标与非目标

### 目标（v1）

- Windows 首发的自有品牌桌面客户端，中文界面、本地优先；
- 项目/会话管理、流式对话、工具调用卡片、权限审批、表单问答、模型/agent 切换、diff 查看与回退；
- provider 配置：BYO API Key + 本地 Ollama（OpenAI 兼容端点）。

### 非目标（v1）

- 不改 agent 内核、提示词、工具集（完全用上游能力，必要时用上游插件机制扩展）；
- 云端分享/协作、插件市场、移动端；
- 内置终端 PTY（二期）。

---

## 2. 上游事实核查（2026-11-19）

### 2.1 两条版本线，新项目直接用 v2

| 线 | npm 包 | 版本 | 状态 |
|---|---|---|---|
| v1（旧线） | `opencode-ai` / `@opencode-ai/sdk` | 1.19.6 | 维护中，生态存量最大 |
| v2（现役） | `@opencode/cli`、`@opencode/client`、`@opencode/sdk` 等 | 2.3.2 | 主分支活跃开发，官方桌面端已基于它 |

### 2.2 npm 发布状态

| 包 | 发布 | 用途 |
|---|---|---|
| `@opencode/cli` | ✅ 2.3.2 | CLI + server，`bin: opencode`，按平台分包（如 `@opencode/cli-windows-x64`，内含 `opencode.exe`） |
| `@opencode/client` | ✅ 2.3.2 | Promise 版 fetch 客户端，由 server 的 HttpApi 代码生成，不依赖 Core/Effect，**可直接在浏览器/渲染进程用** |
| `@opencode/sdk` | ✅ 2.3.2 | 进程内嵌 host（`OpenCode.create()`，内存路由、不监听端口） |
| `@opencode/server` `core` `schema` `plugin` `ui` | ✅ 2.3.2 | 上游内部件，WanCode 不直接用 |
| `@opencode/app` | ❌ 未发布 | 官方完整应用层（私有） |
| `@opencode/session-ui` | ❌ 未发布 | 官方聊天时间线组件（私有） |

许可证：仓库根 `LICENSE` 与 `packages/ui/LICENSE` 均为 **MIT**，可自由修改与再分发；"opencode" 名称与 logo 属商标，WanCode 必须换名换图标（本就要做）。

### 2.3 与路线 C 直接相关的架构事实

- **契约权威**：接口唯一真源是 `packages/protocol/openapi.json`；客户端由该契约代码生成（`packages/client/README.md:5-14`）。WanCode 只需盯 openapi diff 即可判断升级影响。
- **事件流**：`GET /api/event`，单条 SSE feed（每个订阅者独立队列，见 `specs/v2/event-stream-architecture.md`），事件体为 `{ id?, event, data: V2EventEncoded }`（2026-11-19 实测帧为 `{id, created, type, data, durable?}`，实现以 §8.1 为准）。
- **交互闭环**：agent 执行中会停下来等两类交互，自定义 UI **必须**实现，否则会话永远挂着：
  - 权限审批：`/api/session/{sessionID}/permission`、`.../permission/{requestID}/reply`；
  - 表单问答（v2 新增的一等公民）：`/api/session/{sessionID}/form`、`.../form/{formID}/reply`。
- **会话与消息**（已核对请求体）：
  - `POST /api/session`，body `{ location: { directory }, agent?, model?, title? }` → `{ data: Session.Info }`；
  - `POST /api/session/{id}/prompt`，body `{ text, files?, delivery?, resume? }` → `{ data: Session.Inbox.User }`；
  - 中断：`POST /api/session/{id}/interrupt`；diff：`GET /api/session/{id}/diff`；回退：`/revert/stage|commit` 一组。
- **本地鉴权**：用户名固定 `opencode` + 密码（HTTP 凭据；`packages/server/src/auth.ts:6-37`），密码经 `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` 注入（`packages/cli/src/env.ts:10-13`）；也可用 `/api/pair` 换会话 Cookie。
- **CLI serve 参数**：`--hostname`、`--port`、`--cors`、`--stdio`、`--service`（`packages/cli/src/commands/handlers/serve.ts:6-17`）。
- **内嵌 SDK 形态**：`OpenCode.create()` 在内存中执行整个路由，无监听端口；默认 `:memory:` 数据库，可给 SQLite 路径（`packages/sdk/src/internal/host.ts:18-71`）。
- **官方桌面端**：Electron；CLI 放在 `app.asar` 之外随应用分发，渲染进程以 server 模式连接（`packages/desktop/README.md` Build 节）。
- **v2 兼容策略**：`/api/experimental/*` 无兼容承诺；稳定接口弃用会保留别名至少一个 minor（根 `AGENTS.md` Experimental API 节）。

---

## 3. 方案对比

### 3.1 内核集成方式

| | A. Sidecar CLI（推荐） | B. 内嵌 SDK | C. 复用官方 UI |
|---|---|---|---|
| 做法 | spawn `opencode serve`，HTTP+SSE | Electron main 里 `OpenCode.create()`，IPC 桥给渲染层 | vendor 未发布的 `@opencode/app`/`session-ui` |
| 耦合度 | 只依赖 HTTP 契约 | 依赖 SDK 源码级接口 + Effect 运行时 | 与上游内部包强耦合（SolidJS） |
| 升级成本 | 换 npm pin + 契约回归 | SDK 升级常伴随 API 变动 | 每次上游重构都要跟，等于 UI 层走路线 B |
| 运行时约束 | 无（CLI 自身是编译好的 exe） | Electron 的 Node 与上游 Bun 模块（codemod/PTY/迁移）有摩擦 | — |
| 多端潜力 | 天然支持 Web/远程/headless | 只能 Node 侧 | 否 |
| 结论 | **采用** | 备选（想省一个进程时再评估） | 否决 |

关键依据：官方桌面端自己就是「Electron + 捆绑 CLI」的 A 方案（`packages/desktop/README.md`），说明这是上游验证过的集成路径；且 `@opencode/cli` 按平台分包（`packages/cli/bin/opencode.cjs:33-42` 里能看到 `@opencode/cli-<platform>-<arch>` 的解析逻辑），直接拿 `opencode.exe` 即可。

### 3.2 桌面壳选型

| | Electron（推荐） | Tauri 2 | 纯本地 Web（M0/M1 形态） |
|---|---|---|---|
| 语言栈 | 纯 JS/TS，全是你的主场 | Rust 侧要写 sidecar 进程管理与打包插件 | 无需壳 |
| 参考实现 | 官方桌面端同款，可直接抄打包/更新方案 | 无现成参考 | — |
| 体积 | ~150MB+ | ~20MB | 0 |
| 结论 | **首发用** | 想瘦身再迁，UI 代码可完全复用 | 先用来验证 API 与 UX，M2 再套壳 |

### 3.3 影响面（零 patch，只读依赖）

不 fork 上游时，"影响面"是依赖面而非改动面——上游文件只读，升级敏感度如下：

| 上游位置 | WanCode 依赖点 | 升级敏感度 |
|---|---|---|
| `packages/cli/src/commands/handlers/serve.ts:6-17` | server 启动参数 | 低 |
| `packages/cli/src/env.ts:10-13` | 密码注入方式 | 低 |
| `packages/cli/bin/opencode.cjs:33-42` | 平台二进制解析/分发 | 低 |
| `packages/client/src/*`（代码生成） | 前端 API 客户端 | 中（随契约漂移） |
| `packages/protocol/openapi.json` | 契约基线、回归依据 | 高（每次升级必查） |
| `packages/sdk/src/internal/host.ts:18-71` | 仅方案 B 会用到 | 中 |
| `packages/desktop/README.md`、`electron-builder.config.ts` | 打包参考 | 无代码耦合 |
| `packages/ui/LICENSE` | MIT 合规 | 无 |

---

## 4. 推荐架构

```
┌────────────────────────────── WanCode.exe (Electron) ──────────────────────────────┐
│                                                                                     │
│  Main (Node)                                                                        │
│   ├─ 端口探测(127.0.0.1) + 随机密码(每次启动)                                        │
│   ├─ spawn resources/cli/opencode.exe serve --hostname 127.0.0.1 --port <p> --cors …│
│   │     env: OPENCODE_PASSWORD=<random>                                             │
│   ├─ 健康检查 GET /api/info → 失败则重启/日志（不弹开发者信息）                      │
│   └─ 退出时 kill 进程树                                                            │
│                                                                                     │
│  Renderer (Vue 3 + Pinia)                                                           │
│   └─ 同源 fetch /api（主进程静态服务代理，注入 Basic 鉴权） + SSE 事件流              │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

### 启动时序

1. 主进程选端口（固定 4096 起探测 + 随机密码 32 字节）；
2. spawn CLI，轮询 `GET /api/info`（超时 10s，带 Basic 凭据）直到 ready；
3. 主进程内起 127.0.0.1 静态+代理服务（托管 UI dist，`/api` 注入 Basic 认证），窗口加载该本地 URL；渲染层拿不到端口与密码；
4. 正常退出：可选先 `POST /api/session/{id}/interrupt`，再 kill 进程树；崩溃重启上限 3 次；
5. 会话数据（SQLite）由 CLI 自己持有，WanCode 不直接读写。

### 安全与网络

- 仅绑定 `127.0.0.1`；密码每次启动随机，由主进程生成；
- 端口与 Basic 凭据不进日志、不进错误弹窗（对齐你的惯例：用户界面不出现开发者信息）；
- CORS：dev 用 Vite proxy，桌面版用主进程静态+代理服务，两者都不向渲染层暴露凭据。

---

## 5. 功能 → 接口映射

| WanCode 功能 | 上游端点 |
|---|---|
| 服务健康检查 | `GET /api/info` |
| 打开项目/目录 | `GET /api/location` + `POST /api/location/reload`（2.3.2 契约实测：`/api/location` 只有 GET） |
| 会话列表/创建/改名/删除 | `GET/POST /api/session`、`PATCH/DELETE /api/session/{id}` |
| 发送消息 | `POST /api/session/{id}/prompt` |
| 流式渲染 | `GET /api/event`（SSE）+ `GET /api/session/{id}/message` |
| 中断 | `POST /api/session/{id}/interrupt` |
| 模型/agent 切换 | `GET /api/model`、`GET /api/model/default`（引擎解析后的默认模型，含配置文件 `model` 键）、`GET /api/agent`、`POST /api/session/{id}/model`、`POST /api/session/{id}/agent` |
| 会话改名/删除 | `PATCH /api/session/{id}`（`{title}`）、`DELETE /api/session/{id}` |
| 全局配置读取 | `GET /api/config`（只读；v2 无 `PATCH /api/config`，写配置走随包 `opencode.json` 文件） |
| provider 密钥 | `GET /api/integration`（实测 326 个集成均支持 `key` 方法）、`POST /api/integration/{id}/connect/key` |
| 权限审批 | `GET /api/session/{id}/permission`、`POST .../permission/{requestID}/reply` |
| 表单问答 | `GET /api/session/{id}/form`、`POST .../form/{formID}/reply` |
| diff 查看 | `GET /api/session/{id}/diff`（快照机制，要求项目目录是 Git 仓库）、`GET /api/vcs/diff` |
| 回退 | `POST /api/session/{id}/revert/stage`、`/revert/commit`、`DELETE /api/session/{id}/revert` |
| 配置 | `GET/PATCH /api/config` |
| provider 登录/OAuth | `/api/integration/{id}/connect/oauth/*`、`/auth/connect/{code}`（细节 M0 实测） |
| 终端（二期） | `/api/pty`、`/api/pty/{id}/connect-token` |

---

## 6. UI 设计（Vue 3）

页面：

1. 欢迎/项目选择页：最近目录、选择文件夹；
2. 主界面三栏：会话列表 / 消息时间线 / 上下文面板（模型、agent、diff、token 用量）；
3. 设置页：provider 与密钥、默认模型（推荐本地 Ollama 置顶）、权限策略、主题 —— M4 已落地前三项（默认模型 / 权限预设 / 服务商密钥）+ 中文回复开关，主题未做；
4. diff 查看器（全屏页签）；
5. 终端页（二期）。

核心组件：`MessageTimeline`（流式 markdown + 代码高亮 + 思考折叠）、`ToolCallCard`（read/edit/bash/write 等工具卡片）、`PermissionDialog`、`FormDialog`、`ModelPicker`、`SessionItem`、`EmptyState`。

状态：Pinia 三个 store —— `service`（连接/健康）、`sessions`（列表与当前会话）、`timeline`（事件 fold 成视图模型）。事件 reducer 直接以 `V2EventEncoded` 的持久事件 fold（参照 `specs/v2/session.md` 的语义，不要在 UI 里发明状态机）。

---

## 7. 工程结构

```
WanCode/
├─ apps/
│  ├─ desktop/            # Electron main + 本地静态/代理服务 + electron-builder 配置
│  │  ├─ src/engine-env.js    # 引擎数据隔离（XDG 四根目录），一个常量开关
│  │  ├─ src/meta.js          # 关于页元信息（版本/数据位置，不含凭据）
│  │  ├─ build/icon*.svg      # 图标源文件（生成物 icon.png/ico 不入库）
│  │  └─ scripts/             # build-icons / sync-assets / e2e-* / smoke-*
│  └─ ui/                 # Vue 3 + Vite + Pinia + TDesign
├─ legal/                 # NOTICE.txt + LICENSE-OpenCode.txt（随包分发）
├─ docs/contract/         # 引擎 OpenAPI 契约基线（冒烟脚本 diff 用）
├─ spike/                 # M0 冒烟与 E2E 工作区
├─ research/opencode/     # 上游浅克隆（参考用，.gitignore，勿提交）
└─ ...
```

原计划的 `packages/adapter` 未单独建包：`@opencode/client` 的 exports 指向 TS 源码，接入 Vite 需额外转译，M1 起前端直接用 `apps/ui/src/api/client.ts`（REST + fetch-SSE + 自动重连）；引擎侧的公共约定集中在 `apps/desktop/src/engine-env.js`，被 UI 的 dev 脚本与冒烟脚本共用。若将来做 Web/远程端，再把这两处抽成独立包。

依赖钉版本：CLI `@opencode/cli-windows-x64@2.3.2`（安装包内置，不做运行时下载）；界面层 Vue 3.5 / Pinia 4 / TDesign 1.20 / Vite 8。

---

## 8. 里程碑

### M0 · Spike（0.5–1 天）✅ 2026-11-19 已完成，记录见下

- 安装 `@opencode/cli@2.3.2`，验证 `opencode serve` 在 Windows 的行为、数据库落点（`opencode debug paths`）、Basic 认证；
- 用 curl 走通：`/api/info` → 建会话 → prompt → 订阅 `/api/event` 看到流式事件；
- 确认平台分包与 `opencode.exe` 的实际路径与体积；
- 验收：一条 prompt 流式跑通，事件可读、可中断。

#### M0 实测记录（2026-11-19）

| 验证项 | 结果 |
|---|---|
| 安装 | 在 `spike/` 本地安装成功（未污染全局；回退＝删除该目录）。平台包 `@opencode/cli-windows-x64` 175MB，`-baseline` 变体也会一并装上，打包时注意只取需要的那个 |
| 版本/启动 | `opencode --version` → `v2.3.2`；`serve --hostname 127.0.0.1 --port 4197` 秒起；`GET /api/info` 返回 `{version, pid, urls, capabilities:{persistentPty:true}}` |
| 鉴权 | 无凭据 401；`-u opencode:<OPENCODE_PASSWORD>` 通过，密码经环境变量注入 |
| 数据落点 | 库 `~/.local/share/opencode/opencode.db`（SQLite，本机已有 54MB 存量数据）；配置 `~/.config/opencode/opencode.json`（本机已有 MCP 配置）；其余路径见 `opencode debug paths` |
| 模型网关 | v2 自带 provider `opencode`（`https://opencode.ai/inference/openai/v1`，apiKey=public），免费模型 `hy4-flash-free` 可用、cost=0。免费额度以官方为准，只作冒烟用 |
| 会话闭环 | `POST /api/session`（body `{location:{directory}, model:{id,providerID}}`）→ `POST .../prompt` → SSE 全程流式 → 第一轮 `write` 工具真实建出 `hello.txt`（内容核验一致）→ 第二轮 `shell` 工具执行 `echo` 成功 → `session.execution.succeeded` |
| 事件帧格式 | 实际帧为 `data: {"id","created","type","data","durable"?}` + 周期 `: heartbeat`（与 OpenAPI 的描述字段不同，以实测为准）。实测约 45 种事件，核心：`session.step.started/first-token/streamed/ended`、`session.text.started/delta/ended`、`session.reasoning.*`、`session.tool.input.started/ended/called/success/progress`、`session.inbox.enqueued/delivered`、`session.execution.started/succeeded`、`session.usage.updated` |
| 权限链路 | 默认 `build` agent 对 `write`/`shell` 未触发审批（`GET .../permission` 为空）；端点与回复体 `{decision:"once"|"always"|"reject"}` 已核对，M1 用自定义 ruleset 强制触发后再验 UI 交互 |
| 清理 | 测试会话已删除（HTTP 204），server/SSE 进程已停止 |

**对设计的影响**：SSE 解析按实际帧实现，不要照抄 OpenAPI 的 `event/data` 字段名；免费模型可解锁 UI 冒烟，但产品默认体验仍按 §10 #4 引导本地或自有 Key。

### M1 · UI MVP（3–5 天）✅ 2026-11-19 已完成

- 纯本地 Web 形态（Vite dev + 直连 server）；
- 会话列表、流式时间线、工具卡片、权限/表单弹窗、模型切换；
- 验收：能完整完成一次"让 agent 改代码 → 审批 → 看 diff"的闭环。

#### M1 实测记录（2026-11-19）

交付位置：`apps/ui/`（Vue 3.5 + Vite 8 + Pinia 4 + TDesign 1.20）。启动 `npm run dev`：自动拉起本地引擎、分配端口、生成随机密码并写入 `.wancode-dev.json`（已 gitignore），Vite 代理注入 Basic 认证。

实现要点与设计偏差：

- **未直接使用 `@opencode/client`**：npm 包的 exports 指向 TS 源码，接入 Vite 需要额外界接转译；M1 手写同形状轻量客户端（`src/api/client.ts`：REST + fetch-SSE + 自动重连），后续可按需替换。
- SSE 帧按实测格式解析（`{id, created, type, data}`），不照抄 OpenAPI 字段；事件驱动刷新 + 执行期间 1.8s 轮询兜底。
- 默认模型优先选 provider=`opencode` 的内置免费模型，保证零配置可跑。实测发现默认落到未认证的 `github-copilot` 会静默失败（assistant 为空、idle=failed），已在时间线以"本轮执行失败"提示并修正默认选择。
- 权限/表单 UI 均已实现。默认 `build` agent 对 shell/edit 是 allow，E2E 通过会话级 ruleset `[{action:"shell", resource:"*", effect:"ask"}]` 强制触发审批。
- **会话 diff 是快照机制，要求项目目录是 Git 仓库**；非 Git 目录返回空数组（抽屉中已提示）。实测在 git 仓库内编辑文件可正确返回 patch。

E2E（Playwright + 本机 Edge headless，脚本 `apps/ui/scripts/e2e-m1.mjs`）：

| 场景 | 结果 |
|---|---|
| 新建会话（默认免费模型）→ prompt → 读取/编辑工具卡片 → 流式收尾 | 通过；`app.js` 被真实修改为 `Hello WanCode` |
| 打开"改动"抽屉 | 通过；`app.js +1 -1`，patch 着色渲染 |
| 会话级 ask 规则触发权限弹窗 | 通过；展示 action/resources，"允许一次"后 shell 执行成功，会话 `succeeded` |
| 控制台 | 无错误（仅页面刷新时 SSE 请求被主动中断一条，属预期） |

截图：`docs/m1-01-welcome.png` … `docs/m1-07-permission-done.png`。

已知限制：会话数据仍落在全局 `~/.local/share/opencode`（与已有 opencode 共用，隔离方案放到 M2 评估）；无会话删除/重命名 UI；表单弹窗已实现但 E2E 未触发（缺少稳定触发源）；消息刷新为轮询而非逐字流式渲染。

### M2 · 桌面壳（2–3 天）✅ 2026-11-19 已完成

- Electron 壳 + sidecar 生命周期管理 + 首启引导（provider 配置）；
- 打包：CLI 置于 asar 外，electron-builder 出 Windows 安装包；
- 验收：安装后双击即用，无需本机装任何 opencode 组件。

#### M2 实测记录（2026-11-19）

交付位置：`apps/desktop/`（Electron 45 + electron-builder 26）。

- **主进程**：单实例锁；从 4300 起探测空闲端口 + 每次启动随机 16B 密码；拉起 `resources/cli/opencode.exe`（开发态用 `spike` 内的平台包）；30s 健康检查；退出/异常时 `taskkill /T` 清理进程树；仅打包态注入 CSP。
- **渲染层零凭据**：主进程内置 127.0.0.1 静态+代理服务（托管 `apps/ui/dist`，`/api` 注入 Basic 认证，SSE 直通），窗口加载本地 URL；`contextIsolation + sandbox`，禁止 `window.open` 外部导航；渲染层拿不到端口与密码。
- **打包**：extraResources 把 `ui/dist → resources/ui`、`opencode.exe → resources/cli`（asar 外）；portable 单文件 198MB（解包目录 414MB）。
- **E2E**（Playwright `_electron`）：未打包模式通过（编辑 → diff 1 文件 → 无控制台错误）；打包模式（`release-m2/win-unpacked/WanCode.exe`）通过：欢迎页 → 新建会话 → prompt → assistant 正常渲染；portable 单文件实测 15s 拉起 `WanCode.exe` 窗口进程。
- **启动竞态修复**：冷启动（248MB 引擎 + 杀软扫描）时模型/agent 目录尚未加载，UI 提前放开会创建无模型会话导致 prompt 静默失败；已加启动屏，等目录就绪（≤15s）再放开交互，并订阅 `agent/model.updated` 事件刷新。
- **已知限制**：无应用图标、无代码签名（SmartScreen 会提示未知发布者）；产物目录 `release-m2/`（旧 `release/` 被系统扫描器锁定未能删除，重启后可删）；数据仍落全局 `~/.local/share/opencode`；未做自动更新；首启 provider 引导未做（默认免费网关模型零配置可用）。

### M3 · 品牌化与发布（2–3 天）✅ 2026-11-19 已完成

- 名称/图标/关于页/中文文案；默认本地模型引导；
- 冒烟脚本（openapi diff + 关键路径回归）；
- 合规：随包附 opencode 的 MIT LICENSE 与"基于 OpenCode"说明。

#### M3 实测记录（2026-11-19）

交付位置：`apps/desktop/`（0.3.0）+ `apps/ui/`（0.3.0）+ `legal/` + `docs/contract/`。

- **图标（代码符号组合）**：手写 `build/icon.svg`（提示符尖角 + W + 光标）与 `build/icon-sm.svg`（48px 以下去掉尖角和光标，只留 W 主体），`scripts/build-icons.mjs` 用 sharp 逐尺寸栅格化，产出 `icon.ico`（16/20/24/32/48/64/128/256，PNG 负载）、1024px `icon.png`、`ui/public/brand/{favicon.ico,icon.svg,icon-192.png,icon-512.png}`。exe 图标实测：`ExtractAssociatedIcon` 取回 32×32，与 32px 版本一致；`build/preview.png` 是 16→256 的对照图。上游图形与名称未使用。
- **数据隔离**：`src/engine-env.js` 给引擎注入 `XDG_DATA_HOME/CACHE/CONFIG/STATE`（上游四个根目录全部走 XDG，Windows 同样生效，见 `packages/util/src/global-roots.ts:5-8`），默认落到 `%LOCALAPPDATA%\WanCode\engine`。实测 `opencode debug paths` → db 为 `…\WanCode\engine\data\opencode\opencode.db`；再跑一次"建会话→列会话→删会话"，旧库 `~/.local/share/opencode` 的 db/wal/log mtime 三项全部 unchanged，确认零读写。回退：`ISOLATE_ENGINE_HOME=false`，或临时 `WANCODE_ENGINE_SHARED=1` / `WANCODE_ENGINE_HOME=<目录>`。代价：与 CLI 不再共享会话与 provider 授权，首次使用需在 WanCode 内重新配置 Key。
- **关于页与合规**：主进程静态服务新增 `GET /wancode/meta`（只回产品名/应用版本/引擎版本/Electron 版本/数据位置，端口与密码不出代理层），开发态由 Vite 中间件对齐同一形状。关于页含版本表、"基于 OpenCode（MIT）"说明与两份随包文本（`legal/NOTICE.txt`、`legal/LICENSE-OpenCode.txt`，取自上游 `LICENSE`）。随包路径：`resources/legal/` 与 `resources/ui/legal/`。
- **本地模型引导**：默认模型优先级改为 本地（ollama → lmstudio → vllm，对应上游 `packages/core/src/plugin/provider/*.ts` 的三个本地 provider）> 内置免费网关 > 目录首个可用项；欢迎页新增引导卡，无本地模型时给出 Ollama/LM Studio/vLLM 三条接入说明（不做重试按钮，靠 `model.updated` 事件与目录刷新），有本地模型时直接显示"已接入 N 个 + 默认用哪个"。文案体检：界面全中文，`已连接/未连接` 状态点从侧栏移除，改为版本号 + 关于入口。
- **冒烟脚本**：`smoke-contract.mjs` 自拉 pinned 引擎取 `/openapi.json`（实测 200 需 Basic 认证，458KB，142 接口 / 532 模型），与 `docs/contract/opencode-<version>.openapi.json` 基线做 diff，并按 25 个关键接口清单校验方法是否消失（基线首跑已建立，二次跑输出"无破坏性漂移"，退出码 0）。`smoke-paths.mjs` 跑关键路径 5 项：模型目录 → edit 落盘 → 会话 diff → ask 规则触发审批并回复 once → sleep 40 被 interrupt；实测 5/5 通过（outcome 分别为 succeeded / 1 文件 / succeeded / interrupted）。`npm run verify` 串起两者。
- **打包**：`electron-builder --win portable nsis`，产物 `release/WanCode-0.3.0-portable.exe`（207MB）与 `release/WanCode-0.3.0-setup.exe`（224MB，oneClick=false、可选目录、桌面快捷方式）；extraResources 增加 `brand/icon.png` 与 `legal/`。首轮构建时 M2 遗留的 `release/win-unpacked/resources/app.asar` 被系统占用（EBUSY），临时输出到 `release-m3/`；重启后 `release/`、`release-m2/` 已删除，产物重新构建回规范目录 `release/`，`release-m3/` 清除，所有脚本默认路径统一指回 `release/`（可用 `WANCODE_PACKAGED_EXE` 覆盖）。
- **打包态 E2E**（`e2e-m3-packaged.mjs`，Playwright `_electron` 驱动 `release/win-unpacked/WanCode.exe`）：欢迎页品牌标 + 引导卡 → 关于页显示 应用 0.3.0 / 引擎 2.3.2 / Electron 45.4.1 / 会话数据 `%LOCALAPPDATA%\WanCode\engine` → 第三方声明可展开 → 新建会话 → prompt 让 agent 用 edit 改 `app.js` → 文件真实改为 `Hello WanCode` → 改动抽屉 1 个文件 → 无控制台错误、DOM 内无凭据/端口痕迹。截图 `docs/m3-01…m3-07`；重启后重建 `release/` 再跑一遍同样通过。
- **portable 单文件验证**（`e2e-m2-portable.mjs`，`npm run e2e:portable`）：M2 用 `_electron.launch` 直连 portable exe 的方式在 0.3.0 上失效——portable 是「引导进程 → 解包 → 真正的 app 进程」，Playwright 握不到后面那个进程，180s 超时；改为带 `--remote-debugging-port` 启动再 `connectOverCDP` 连回渲染进程。实测 11s 起窗、CDP 断言 `.welcome`/`.guide`/品牌标通过，侧栏底部为「关于 WanCode 0.3.0」，截图 `docs/m3-08-portable.png`，进程清理干净。

**已知限制**：无代码签名（SmartScreen 仍会提示未知发布者）；NSIS 安装包只验证了"能产出"，未做安装态运行验证；自动更新按本轮决策推迟（portable 无法原位更新，做更新时需切到 nsis 通道并给出 feed 地址）；设置页（provider Key 编辑）未做，本地模型引导只到"告诉你怎么接"；图标只做了 Windows 资产，macOS/Linux 未验证；`packages/adapter` 仍未独立成包。

### M4 · 体验收口（3–4 天）✅ 2026-11-20 已完成

- 真流式逐字输出；会话重命名/删除；
- 设置页：默认模型、权限策略、中文回复、服务商密钥；
- agent 中文输出注入（不 patch 内核）。

#### M4 实测记录（2026-11-20）

交付位置：`apps/ui/` + `apps/desktop/`（均 0.4.0）。

- **真流式**：`stores/sessions.ts` 新增 `liveParts` 缓冲，按实测帧 fold `session.text.started/delta/ended` 与 `session.reasoning.*`（字段是 `{assistantMessageID, ordinal, delta|text}`，不是 OpenAPI 里那套名字）；`ChatTimeline` 用缓冲拼一条临时 assistant 消息并带闪烁光标，落库消息一出现就自动过滤掉缓冲，不会重复。兜底轮询从 1.8s 降到 2.5s，且流式期间跳过刷新。实测打包态：`.streaming` 出现、光标在位、缓冲最长 31 字逐步增长、控制台零报错。
- **会话管理**：侧栏会话项悬停出 ⋯ 菜单 → 重命名（内联输入，Enter 提交 / Esc 取消，走 `PATCH /api/session/{id}`）与删除（`DELETE`）。删的是当前会话时清空 `currentId` 回到欢迎页。实测改名生效、删除后列表与引擎都查不到该标题、界面回到欢迎页。
- **设置页**（`SettingsView.vue` + `stores/settings.ts`）：
  - 默认模型写 `opencode.json` 的 `model` 键（`"providerID/modelID"`），引擎 `GET /api/config` 回读为 `{model:{providerID,model}}`；UI 侧同时把 `GET /api/model/default` 作为最高优先级，顶栏显示与之一致（实测选中 DeepSeek V4.1 Flash Free）。
  - 权限策略三档预设：不额外拦截 / `shell` ask / `shell`+`edit` ask。action 名按上游工具实测（read、shell、edit、webfetch、subagent…）。
  - 中文回复开关见下条。
  - 服务商密钥：`GET /api/integration` 实测 326 个集成全部支持 `key` 方法，UI 只列这些并带搜索；提交走 `POST /api/integration/{id}/connect/key`。E2E 只验证到"展开后输入框是 password 型、界面不回显"，**没有提交真实密钥**（避免往引擎凭据存储里写假数据），这条链路留待你用自己的 Key 手动验一次。
  - 传输方式：配置读写走 Electron preload + `ipcRenderer`（`contextIsolation + sandbox` 不变），没有新开本地 HTTP 写接口；纯 Vite 开发态没有桥，这三块区块直接留空。共用模式下（`ISOLATE_ENGINE_HOME=false`）主进程直接拒绝写配置，避免改到你命令行 opencode 的配置。
- **中文输出注入**：不 patch 内核，写上游全局指令文件 `<隔离 config 目录>/AGENTS.md`（`packages/core/src/config/plugin/instruction.ts:44` 的 `globalFile`，`instruction-discovery.ts:104` 里 `global` 默认开启），只维护 `<!-- WANCODE:BEGIN/END -->` 托管块，用户自己写的内容原样保留。对照实测：有块→"你好！"；把块清空→"Hello there!"；重写→"你好！"，**引擎文件监听即时生效，不需要重启或调用 reload**。
- **修掉的两个真 bug**：① `config-store.writeConfig` 原来无条件调 `setLanguageBlock`，导致保存模型/权限时把中文托管块清掉（E2E 里表现为设置显示已开启但回复仍是英文，磁盘复查坐实）；现在只在 patch 明确带 `language` 时才动。② `ChatTimeline` 里 `liveTextLength` 声明在 `watch` 之后，setup 阶段 TDZ 直接抛错。
- **产物目录版本化**：`directories.output` 改为 `release/${version}`。起因是 `release/win-unpacked/resources/app.asar` 又被系统占用（无 WanCode 进程存活，判断是扫描器句柄），EBUSY 直接中断构建；版本化目录让每次构建互不阻塞。脚本统一走 `scripts/paths.mjs`（`packagedExe()/portableExe()`），不再写死版本号。
- **验证**：`vue-tsc` 零错误；`smoke-contract` 关键接口清单扩到 28 个（新增 `/api/model/default`、`/api/integration`、`/api/integration/{id}/connect/key`、`/api/location/reload`），对 2.3.2 基线仍无破坏性漂移；`smoke-paths` 5/5；打包态 M4 E2E 全绿；portable 单文件 CDP 校验通过（侧栏底部「设置 / 关于 WanCode / 0.4.0」）。截图 `docs/m4-01…m4-03`。

**已知限制**：免费小模型偶尔在中文回复前带一个英文词（实测 "Hello! 你好，很高兴见到你。"），指令遵循度取决于模型本身；provider Key 提交链路未做端到端真实提交验证；权限预设只覆盖 shell/edit 两族动作；NSIS 安装态仍未实机验证；仍无代码签名；`release/win-unpacked`（0.3.0 遗留）目录被占用删不掉，等重启后清理。

### M5 · 0.5 微调与 UI 设计（进行中，2026-11-20 起步）

目标：不改内核链路、不加新功能，把界面从"能用"收到"耐看"。灵感与组件来源 https://leibox.pantoria.cn/components 。本轮先落不依赖外部组件的三块，LeiBox 组件按用户点名的清单再逐个接入。

#### 已完成之一：设计 token 体系（`apps/ui/src/styles.css`）

原来 `:root` 只有 15 个变量，其余全是散落的魔法数字——同一份正文分别写成 13px / 13.5px / 13.8px，代码底色 `#0d1117` 写了三遍，`rgba(122, 162, 247, x)` 写了六遍。现在补上五套阶梯，并把它们作为唯一来源：

| 类别 | 取值 | 收敛掉的原值 |
|---|---|---|
| 间距 `--sp-1..7` | 4 / 8 / 12 / 16 / 20 / 26 / 34 | 6、10、14、18、22、24、28、40 等零散值 |
| 字号 `--fs-*` | micro 11 / caption 12 / ui 13 / body 14 / lead 15 / title 16 / h2 18 / h1 21 / hero 34 | 11.5、12.5、13.5、13.8、17、19、20、44 |
| 圆角 `--r-*` | sm 6 / md 8 / card 10 / lg 14 / pill 999 | 5、20、`--radius: 10px` 单点定义 |
| 色彩 | 新增 `--accent-rgb` / `--green-rgb` / `--red-rgb` 三元组 + `--accent-line/-glow/-fg` + `--bg-code` | 硬编码 rgba 与 `#0d1117` / `#1a212c` / `#cfe0ff` |
| 动效 | `--dur-1/2/3` = 120/180/280ms，`--ease` = cubic-bezier(.22,.61,.36,1) | 0.15s / 0.2s 混用 |

主题仍只有 dark（`main.ts:8` 写死 `theme-mode`），浅色留给后续与 `pixel-toggle` 一起做。

#### 已完成之二：状态与反馈动效

- 工具卡片运行态：`.tool-card.running` 顶部一条 1.5s 来回扫的光带（`@keyframes sweep`），完成态补一条弱绿边，失败态沿用红边；不再只靠边框色区分。
- 消息进场：`@keyframes rise`（6px 位移 + 淡入）作用于 `.msg-user` / `.msg-assistant` / `.status-line` / `.main-overlay`，只做一次，不改尺寸，滚动位置不跳。
- 流式光标加了一层 accent 辉光；侧栏选中项加 2px inset 强调条。
- 会话项的 ⋯ 按钮从 `display:none` 硬切改成 opacity + 位移过渡；浮层菜单加 `pop-in`。
- 输入框运行态 `.composer-box.is-running`（`Composer.vue` 绑定 `store.running`）保持弱光边；权限弹窗 `.permission-waiting` 呼吸光。
- 全局 `@media (prefers-reduced-motion: reduce)` 把所有动画与过渡压到 0.01ms。

#### 已完成之三：空状态与引导页

新增 `apps/ui/src/components/EmptyState.vue`（设计文档 §6 早就列了 `EmptyState`，此前一直没建）。图标走内联 SVG，不依赖 TDesign 图标名——名字写错时是静默空白，内联可控。三处接入：时间线空态（prompt 符号）、diff 抽屉空态（+/− 符号，并补了"正在读取改动"的加载态，以前是整片空白）、欢迎页新增 Enter / Shift+Enter 键位提示。侧栏空态改成虚线框。

#### 实测记录（2026-11-20）

验证脚本 `spike/verify-v05-ui.mjs`（静态与 token 落地）、`spike/verify-v05-motion.mjs`（真实跑一轮）、`spike/verify-v05-states.mjs`（三种卡片状态）。

- `vue-tsc --noEmit` 零错误；`vite build` 通过（CSS 468KB / gzip 55.6KB，JS 1.66MB / gzip 468.7KB，chunk 体积告警是 TDesign 全量引入的既有问题）。
- 计算样式抽查：body 14px、composer 圆角 14px、会话项圆角 8px、侧栏 gap 12px、topbar padding 12px 20px、选中项 `rgb(122,162,247) 2px 0 0 0 inset`、`prefers-reduced-motion` 与 `sweep` 规则均在样式表中命中。
- 真实跑一轮（免费模型，临时工作区）：流式光标辉光生效、完成卡片绿边 `rgba(122,211,165,.22)`、markdown 正文 14px、控制台零报错、零 4xx。临时会话与临时目录已删除，历史会话未动。
- 截图 `docs/v05-01…v05-08`。

**顺带发现（未修，属既有行为）**：`NewSessionDialog.vue:60` 的 catch 直接把引擎错误原文塞进 `MessagePlugin.error`，填了不存在的目录时会弹出 `/api/session/{id}/permission -> HTTP 404: {"tag":"LocationNotFoundError",...}` 这种带 URL 和 JSON 的原文。按"用户端界面不留开发者痕迹"的口径应该收敛成一句人话，详细原因只进 debug 日志。

#### LeiBox 选型实测（vue 包，逐个拉下来量过）

本站 66 个组件，`/ai/packages/{slug}/vue.json` 返回 4 个文件（`Xxx.vue` + `XxxEngine.js` + `motion-runtime.ts` + `.d.ts`）。两个通用事实：**`motion-runtime.ts` 全站同一份**（sha1 一致，10.6KB），多组件共用只留一份；**部分 vue 包仍要求装 React**，对纯 Vue 的 WanCode 是硬伤，直接排除。

| 组件 | vue 包依赖 | 包体 | 备注 |
|---|---|---|---|
| `ai-generating` 点阵加载 | 仅 vue | 18KB | 可换掉时间线的三点"正在执行…" |
| `tactile-push-button` 立体按钮 | 仅 vue | 19KB | 纯 CSS 变量，能接现有 token |
| `elastic-panel-resize` 弹性面板 | 仅 vue | 23KB | 侧栏宽度现在是写死的 264px |
| `pixel-toggle` 像素日夜开关 | 仅 vue | 49KB | WebGL；要先有浅色主题才有挂载点 |
| `blister-dropdown` 胶囊下拉 | 仅 vue | 37KB | 会丢掉 `t-select` 的 filterable 搜索 |
| `glass-tab-menu` / `transfer-glow` / `stacked-metadata` | 仅 vue | 209–226KB | 引擎包体积偏大 |
| `fluid-tooltip` 流体提示 | vue + gsap | 614KB | 演示内容撑起来的 |
| `deep-agent-composer` 对话输入框 | vue + react + react-dom + base-ui + lucide + radix + fontawesome + gsap + tailwind-merge | 447KB | 一个输入框换一整套 React，不建议 |
| `border-beam` / `bot-avatars` / `liquid-gooey` / `reasoning-effort-slider` | vue + react + react-dom（slider 另加 10 余个包） | — | React 污染，排除 |

另一个可接的真接口：`api/types.ts:50` 的 `ModelRef.variant` 全项目零引用，而上游契约里 `Model.Info.variants` 是必填数组——"思考强度"不是纯装饰，但本机模型实际声明了哪些 variant 还没实测，接之前要先确认。

#### 已完成之四：LeiBox 组件接入（2026-11-20）

用户点名 10 个，实测后按"有真接口的直接挂、无接口的只借视觉"两条路走。

**先补上前面那条待验证项**：起引擎查 `/api/model`，本机 11 个模型里 **6 个真带 variants**，settings 就是 `reasoningEffort`——`deepseek-v4.1-flash-free` 是 low/high/max，`tidepool-alpha-free`、`flint-40b-free`、`beam-free` 等是 4～6 档，`hy4-flash-free` 只有 none/high。`Model.Ref` 接受 `{id, providerID, variant}`，`client.ts:101` 的 `setModel` 已经在 POST `{model}`，加字段即可；`api/types.ts` 的 `ModelInfo` 补了 `variants?: ModelVariant[]`。

**关键前提：LeiBox 的 vue 包入口是 `mountXxx(target, options)`，而多数包的 `options` 类型就等于 `MotionOptions = { height?, reducedMotion? }`。** grep 引擎里对 `options.` 的实际读取后分成两类：

- 有真接口：`deep-agent-composer`（models / selectedModel / onModelChange / value / onValueChange / onSubmit / onStop / busy / disabled / permission）、`stacked-metadata`（items / heading / theme / expanded / onExpandChange）、`ascii-sharks`（theme / paused / speed / seed / fishCount / showComposer / onSubmit）。
- 零接口、写死演示：`elastic-panel-resize`（拖的是它自己的 `.er-panel`）、`ai-generating`（markup 里写死 "AI is designing the poster"）、`galaxy-effort-slider`（自带 "This control uses local demo state"，档位锁死 6 档）、`glass-folder`（三个空的 `gf-demo-slot`）。这 4 个按决策只借视觉，用原生 Vue 重写并接真实状态。

落地清单：

| 组件 | 落地方式 | 位置 |
|---|---|---|
| `deep-agent-composer` | 整包挂载，替换输入框 | [Composer.vue](../apps/ui/src/components/Composer.vue) |
| `ascii-sharks` | 整包挂载，全局背景层 | [SharkBackdrop.vue](../apps/ui/src/components/SharkBackdrop.vue) |
| `ai-generating` | 点阵呼吸算法移植 | [ThinkingGrid.vue](../apps/ui/src/components/ThinkingGrid.vue) |
| `elastic-panel-resize` | 弹簧 + 橡皮筋 + 描边弯曲移植 | [PanelResizer.vue](../apps/ui/src/components/PanelResizer.vue) |
| `stacked-metadata` | 未接，见下方阻塞项 | — |
| `glass-folder` | 未接，待移植 | — |
| `galaxy-effort-slider` | 未单独做——composer 自带思考档位控件且已接 `variant`，重复 | — |

**接入细节**

- 依赖：按 LeiBox 给的清单装了 react 19.3、react-dom、gsap 3.12.7、`deep-agent-base-ui@npm:@base-ui/react@1.8.0`、`deep-agent-lucide@npm:lucide-react@1.43.0`、fontawesome 三件套、`@radix-ui/react-slider`、react-circular-progressbar、clsx、tailwind-merge，共 +39 包。npm 对 `@fortawesome/react-fontawesome@0.2.6` 报了 deprecated（官方建议升 3.x），但 LeiBox 引擎按 0.2.6 写，先照装。
- 主题：composer 引擎不是硬编码浅色，而是自带一套 `--theme-bg / --theme-fg / --theme-border / --theme-primary / --theme-sidebar / --theme-hover / --theme-elevated / --theme-accent / --theme-accent-hover / --theme-text-secondary / --theme-selection` 加 `.dark` 分支。正确做法是给 shadow root 里的 `.motion-body` 挂 `.dark` 再把这 11 个变量喂成 WanCode 的 token，**不要**去覆盖 `bg-white` / `text-gray-*` 那些类名（第一版这么干，白块没消掉）。舞台原本 `min-height:600px` + `padding:24px 16px`，压回输入框高度。
- `ascii-sharks` 同理：`theme: "dark"` 的底是纯 `#000`，覆盖成透明并把 `--ao-fg` 换成 `--text-dim`；`showComposer: false` 去掉它自带的输入框；`document.hidden` 时 `paused: true` 停 rAF；整层 opacity 0.22（0.5 实测压过正文）。为让背景透出来，侧栏 / 顶栏 / 设置页底色改成半透明 `color-mix`。
- 档位映射：composer 只有 simple/medium/deep 三档，`variantFor()` 取当前模型真实 variants 的首/中/末，模型没有 variants 时不传。
- 模型名：composer 把 `models` 字符串数组直接当按钮文案，`opencode/deepseek-v4.1-flash-free` 会折两行，改为传可读名并用表映射回 `{providerID, id}`，重名才带 provider 消歧。

**实测（`spike/verify-v05-composer-e2e.mjs` 等）**

- 新输入框真实跑通一轮：`echo v05-ok` → 工具卡片 1 张 → 回复含 `v05-ok`，控制台零报错、零 4xx。
- 侧栏拖拽：264 → 418px（上限 420 生效），写入 `localStorage.wancode.sidebarWidth`，刷新后保持；方向键 ±12px（Shift ±32px）可用。
- `vue-tsc` 零错误；`vite build` 通过。
- **体积代价**：JS 从 1.66MB / gzip 469KB 涨到 4.36MB / gzip 1.34MB（+871KB gzip），主要是 React + composer 引擎 425KB + sharks 引擎 214KB。桌面端是本地加载，不影响带宽，但首屏解析变慢，后续可考虑把背景层做成动态 import。

**阻塞项：`stacked-metadata` 不能直接当会话列表。** 它只暴露 `items / heading / theme / expanded / onExpandChange`，**没有点击/选中回调**，整包替换 [AppSidebar.vue:81-110](../apps/ui/src/components/AppSidebar.vue) 的会话项会丢掉切换会话、重命名、删除三件事。要么按"只借视觉"移植它的标签叠放（保留现有 DOM 与交互），要么等 LeiBox 补 `onSelect`。

#### 已完成之五：剩下两个按"自定义"落地（2026-11-20）

决策是不等上游补 props——源码已经落到本地，直接改。两个都换了落点，因为原尺寸在侧栏放不下：

**`stacked-metadata` → 改动列表**（[DiffFileList.vue](../apps/ui/src/components/DiffFileList.vue)，抽屉 760px）。它的列表是 `min(700px, 100%-60px)`、行高 80px、标签叠放需要约 350px，侧栏 264px 根本摆不下，而 diff 抽屉的宽度刚好是它的原生落点。**没有改它的源码**：引擎虽然没有 `onSelect`，但每行本身就是 `<button class="sm-row" data-index>`，所以在 `controller.root` 上做 click 委托即可，行数据用 `items` 传真实文件（title=文件名、priority=状态、date=`+n −m`、assignee=目录段，根目录回退成工作区名而不是一个孤零零的 "."）。选中行决定下方展开哪个 patch。

**`glass-folder` → 欢迎页"最近项目"**（[ProjectFolders.vue](../apps/ui/src/components/ProjectFolders.vue)）。这正对上 §6.1 里"欢迎/项目选择页：最近目录、选择文件夹"一直没做的那块：一个文件夹 = 一个目录，里面的纸片 = 该目录下最近的会话，点纸片切会话。引擎原本硬编码三张演示卡片，用 [spike/patch-glass-folder.mjs](../spike/patch-glass-folder.mjs) 打了四处小补丁（`settings.files` 取代 `SAMPLE_FILES`、sheet 点击回调 `options.onSelect`、开合回调 `options.onOpen`、给了 `folders` 就按真实数据建卡片否则保留演示），补丁是幂等的断言式替换，重跑会报错而不是重复打。

**踩到的坑**：`makeFolder` 里文件对象是 `{...file, id}` 构造的，`id` 是引擎自己的下标（当 sheet 缓存键和抖动种子用）。业务 id 若也叫 `id` 会被静默覆盖成数字，第一版点纸片没反应就是这个原因。改成用 `ref` 字段传会话 id，`.d.ts` 里写清了为什么不能叫 `id`。

**实测（`spike/verify-v05-folders.mjs` / `spike/verify-v05-diffstack.mjs`）**

- 欢迎页文件夹：3 个目录卡片、标题取目录末段、纸片是真实会话标题与相对时间、场景底色 `rgba(0,0,0,0)`；点 `.gf-hit` 展开再点 `.gf-sheet` → 侧栏选中项与顶栏标题都变成 "M3 打包验收 42984"，时间线渲染出来。
- 改动列表：让 agent 真改了一个 git 仓库里的 `a.txt`，抽屉里出现 1 行 `a.txt`，标签 `修改 / +1 −1 / v05-diff-check`，标题 "1 个文件有改动"，行高 80px，下方展开该文件的 patch；控制台零报错。
- **顺带确认**：`/api/session/{id}/diff` 是 git 语义——不在 git 仓库里的目录，agent 写了文件 diff 也是空（空状态文案"Git 仓库内的修改会显示在这里"是准确的）。手工改磁盘文件不算，必须由该会话产生改动。
- `vue-tsc` 零错误；`vite build` 通过，JS 4.58MB / gzip 1.49MB（这两个组件再加约 146KB gzip）。

截图 `docs/v05c-01…v05c-03`、`docs/v05b-01…v05b-06`。

#### 已完成之六：无边框外框、顶栏取消、侧栏浮层（2026-11-20）

三个决策都是用户拍板：完全自绘按钮（不是 `titleBarOverlay`）、TopBar 整体取消、侧栏完全隐藏 + 浮层唤出。

**外框**：`main.js` 的 BrowserWindow 加 `frame: false`，保留 `autoHideMenuBar: true` 让默认菜单的快捷键（Ctrl+R / F11 / DevTools）继续可用。新增 `registerWindowIpc()`——只给动作不给实例：`minimize` / `toggleMaximize` / `close` / `state`，主进程在 `maximize` / `unmaximize` / `restore` 上反向推 `wancode:window:maximized`。`preload.cjs` 多暴露一个同样窄的 `window.wancodeWindow`，`sandbox + contextIsolation` 不变。

**[TitleBar.vue](../apps/ui/src/components/TitleBar.vue)**：40px 一条。左 = 侧栏开关 + 品牌 + 设置 + 关于；中 = 会话标题与目录（也是拖拽区）；右 = 改动 + 最小化/最大化/关闭。整条 `-webkit-app-region: drag`，所有可点元素 `no-drag`（漏一个就点不动）。纯 Vite 开发态 `window.wancodeWindow` 是 undefined，三个窗口按钮直接不渲染，不留半截空位。

**TopBar 的去向**（`TopBar.vue` 已删）：模型、思考档位、权限请求本来就在 composer 里，属于重复，直接消失；会话标题与目录进外框中部；改动按钮进外框右侧；agent 选择与 token 用量做成贴在输入框下方的一条窄行（`.composer-meta`）。agent 没有插进 composer 内部——那是个 React + Shadow DOM 岛，往里塞 Vue 控件不干净。侧栏底部的"设置 / 关于 WanCode"随之删掉，只留版本号。

**侧栏**：`sidebarPinned` 落 localStorage。钉住时在布局里，宽度仍归 PanelResizer 管；取消钉住后 `display:none`，主区吃满宽度。再点开关是浮层唤出（`position:absolute; z-index:18` + 遮罩），选完会话、点遮罩、打开新建对话框都会收回浮层。**收起态下外框那个按钮只负责唤出，钉回去的入口在侧栏品牌行右侧的图钉按钮**——第一版没这个入口，收起后再点只会反复弹浮层，回不去。

**实测（`apps/desktop/scripts/e2e-v06-chrome.mjs`）**

- 窗口：`resizable: true`、`autoHideMenuBar: true`；点 UI 上的最大化 → 主进程 `isMaximized()` 变 `true`，按钮 aria-label 同步成"还原窗口"，再点回 `false`。
- 外框：`-webkit-app-region: drag` 命中，35 个 no-drag 子元素，按钮序列 `收起侧栏 / 设置 / 关于 / 最小化 / 最大化 / 关闭`，高 40px，`.topbar` 已不存在。
- 侧栏：钉住 264px → 收起后主区 1320px → 唤出为 `absolute` + `z-index 18` + 遮罩 → 点遮罩收回 → 点图钉回到钉住，localStorage 记 `1`。
- 输入区：`.composer-meta` 在位，agent 显示 `Build`，用量 `16.0k tokens`，composer 内模型+档位是 `DeepSeek V4.1 Flash Free / 中度`；外框"改动"能开抽屉。
- 泄漏检查：外框文本只有 `WanCode 设置 关于 <会话标题> <目录> 改动`，无 http、无 baseUrl、无 127.0.0.1。
- 控制台零报错；`vue-tsc` 零错误；`build-ui` 通过（JS 4.58MB / gzip 1.49MB）。

**已知代价**：自绘最大化按钮后，Windows 11 的 Snap Layouts 悬浮菜单（悬停最大化按钮那组）不会再出现；拖标题栏贴边分屏仍可用（`-webkit-app-region: drag` 走的是 HTCAPTION）。macOS / Linux 未验证，本轮只按 Windows 做。

截图 `docs/v06-01-peek.png`、`docs/v06-02-chrome.png`。

#### 已完成之七：导航栗、三档主题、0.5.0 打包（2026-11-20）

**版本**：`apps/ui` 与 `apps/desktop` 的 package.json 一起升 **0.5.0**（`meta.js` 走 `app.getVersion()`，不用另改）。

**主题**：`main.ts:8` 那句写死 dark 的去掉了，改成挂载前先按 `localStorage` + `prefers-color-scheme` 解析一次，避免首帧闪色。新增 [stores/theme.ts](../apps/ui/src/stores/theme.ts)：`light | dark | system` 三档，`resolved` 解析后同时写 `<html data-theme>`、TDesign 的 `theme-mode` 和 `style.colorScheme`，system 档监听 `matchMedia` 变化。`styles.css` 加了 `:root[data-theme="light"]` 一整块覆盖，只覆盖色板，间距/字号/圆角/动效阶梯两套共用。

为了让浅色真的能覆盖到，先把散在规则里的 8 个裸色收进 token（`--scroll-thumb`、`--bubble-bg/-border`、`--code-fg`、`--diff-add-fg/-del-fg/-bg`、`--on-danger`）——收之前它们没有落点，浅色主题会留下一堆深色孤岛。

**highlight.js 是个特例**：它的配色是 `.hljs-*` 全局选择器，不吃 token。改成 `?inline` 同时导入 `github-dark.css` 与 `github.css`，由 [composables/useCodeTheme.ts](../apps/ui/src/composables/useCodeTheme.ts) 按主题替换同一个 `<style>` 的内容。不做这步的话浅色下代码块是浅字配浅底。

**四个 LeiBox 岛的主题联动**：composer 喂的是 `--theme-*` 变量、sharks 喂 `--ao-fg/--ao-line`、都指回 light DOM 的 token（自定义属性会继承进 shadow root，所以自动跟着切）；`stacked-metadata` 的 `theme` 和 `glass-folder` 的 `tone` 改成传 `theme.resolved` 并加进 update 的 watch 里。

**导航栗**：最左新增一列 56px，用 `fluid-tooltip` 改造。这里踩的坑比预想深，六道补丁（`spike/patch-fluid-tooltip-1..6`，实际是 1/2/3/4/5/6 六个脚本）：

1. **项目数量**：原包是 `today/tasks/calendar/focus/settings/profile` 六项，砍成四项并换图标（会话用 message-square、版本用 arrow-up-circle，主题沿用 today 那颗 sun-medium）。引擎的契约是「按钮 ↔ 标签行 ↔ ITEMS 按下标对齐」，三处必须同步。
2. **空值崩溃**：`profile()` 里写死 `rows[5]` / `buttons[5]` / `logo.src`，还有 `on(logo, "error", ...)`——四项之后这些全是 null，mounted 直接 `TypeError: Cannot read properties of null (reading 'addEventListener')`，整个应用卡在启动页。全部改成空值安全；键盘边界 `index < 5` 改成 `index < buttons.length`。
3. **几何**：真正的坑。`motion-runtime` 按 surface 的设计尺寸整体缩放，原设计是 `width:1288, height:1080`，舞台靠 `translate(-50%,-50%) scale(var(--ft-fit))` 居中，而 `fit()` 里 `--ft-fit = min(1, scene.clientHeight / 1080)`。在 56px 列里这个比例约 0.05，**48px 的按钮实测被渲染成 2×2px**。靠 CSS 覆盖治不了，必须连 surface 设计尺寸（改成 56×420）、`.ft-scene/.ft-stage/.ft-rail/.ft-trigger/.ft-tooltip/.ft-label-row/.ft-label-track` 七条规则、以及 `fit()` 里的 `- 43`、`+ 64`、`state.width = 252` 一起改尺度。
4. **文案**：第一道只删了两条标签行、没写回新的，导致 `data-label` 和文字还是英文 Today/Tasks/Calendar/Settings。补回来并同步无障碍名。
5. **顺序**：按钮原始 DOM 顺序是 today/tasks/**calendar**/**focus**/**settings**/profile，删掉 calendar 和 profile 后剩下 today/tasks/focus/settings，而 ITEMS 是 theme/sessions/settings/version——下标错位，悬停第 3 个显示的是"版本"。交换 DOM 里的两颗按钮修正。
6. **收尾**：胶囊宽度余量 `+40` 对中文太紧（"会话 Ctrl+2" 被裁）放到 `+64`；烤死的 macOS `⌘` 改成 `Ctrl+1..3`。另外 `motion-runtime` 给 `.motion-frame` 写了 `overflow:hidden`，胶囊会被 56px 列裁掉，挂载后置 visible。

栗上四项：`切换主题`（循环 light→dark→system，标签会显示"跟随系统（浅色）"这种解析结果）、`会话`（收起/浮层）、`设置`、`版本`（显示 `app.meta.version`，点开关于页）。`items` 已开放成可传参，版本号不再烤死在引擎里。

**实测**

- `spike/verify-v07-rail.mjs`：栗宽 56、四项 id `theme/sessions/settings/version`、中文标签齐、按钮 43×43、假面板 `display:none`、场景底色透明；悬停时胶囊 opacity 1、宽 150→190、跟随图标纵向位置。主题循环实测 `system → light → dark → system`，`data-theme`、TDesign `theme-mode`、body 底色三者同步（`rgb(243,245,249)` ↔ `rgb(11,13,17)`）。控制台零报错。
- `vue-tsc` 零错误。
- **打包**：`npm run dist` 产出 `release/0.5.0/WanCode-0.5.0-portable.exe`（199MB）与 `WanCode-0.5.0-setup.exe`（215MB）+ blockmap。`e2e-v06-chrome.mjs` 加上了 `WANCODE_PACKAGED=1` 分支，**对打包产物跑同一套断言全绿**：外框按钮序列齐、最大化往返生效、TopBar 不存在、侧栏收起后主区 1264px（1320 − 56，说明栗在打包态也在）、浮层与钉回正常、agent 显示 Build、用量 16.0k tokens、改动抽屉能开、无 http/baseUrl 泄漏、控制台零报错。
- 仍未做代码签名，SmartScreen 还会提示未知发布者。

截图 `docs/v07-01…v07-03`（开发态）与 `docs/v06-02-chrome.png`（打包态）。

#### 已完成之八：模式切换用 useanimations 动效图标（2026-11-20）

**先核可不可用**：`react-useanimations@3.1.1`，**MIT、零运行时依赖**，图标以 Lottie JSON + 静态 SVG 两种形式随包发布，约 300 个，自带 `prefers-reduced-motion` 处理（减弱动态时定格或直接跳到目标态）。商用无需署名。npm 上**没有 Vue 版**（`useanimations` / `@useanimations/core` / `@useanimations/vue` 都不存在），官方只有 React 组件。

**接入方式**：上游 composer 已经把 react / react-dom 装进来了，所以复用同一套运行时，在 Vue 里挂一个极小的 React 岛（`createRoot` + `createElement`），不新增运行时依赖，只加了 `react-useanimations` 一个包和 `@types/react`、`@types/react-dom` 两个 devDependency。图标 `strokeColor` 传 `currentColor`，实测描边就是我们的 token 色（选中 `rgb(122,162,247)` = `--accent`，未选 `rgb(92,102,120)` = `--text-faint`），所以切主题自动跟。

**顺带修掉一个真问题**：`app.agents` 原来不过滤，模式里会出现 7 项，其中 `compaction / title / summary` 是 `hidden: true` 的内部 agent，`general / explore` 是 subagent（由主 agent 自己调用，不是用户能选的模式）。[ModeSwitch.vue](../apps/ui/src/components/ModeSwitch.vue) 只取 `!hidden && mode === "primary"`，实测就是 **Build / Plan** 两项。`AgentInfo` 补了 `mode` 与 `hidden` 字段。图标：build → `code`，plan → `target`（这两个在目录里原本是 `hover-replay`）。

**交互改成 click-replay**：目录里 `code`/`target` 默认是 hover-replay，但我先用 `interaction: "hover"` 时，连续采样图标几何、`stroke-dashoffset`、`transform` 全部不变，只截到按钮底色那一帧变化——headless 下没法证明悬停在播。改成跟随真实动作（点哪个模式播一次）后，只截图标那一小块、10 帧里出现 3 个不同像素，能看出确实在播。**这条仍建议你在真机上看一眼**，无头浏览器对 lottie 的采样不可靠。

**对话框设计的两处调整**：

- 模型名折行：composer 把 `models` 字符串直接当按钮文案，`DeepSeek V4.1 Flash Free` 在窄按钮里折成两行。加 `MAX_LABEL = 14` 截断，但**只有截断后仍不撞名才截**，否则保留全名宁可折行——选错模型比难看严重。实测现在是 `DeepSeek V4.1…` 一行。
- 模式托盘对齐：composer 卡片在 React 岛内部自己定宽，跟外面 860px 的组宽不一定一致，托盘按组宽排会左偏。改成挂载后量一次卡片相对 host 的左偏移与宽度，写成 `--tray-left` / `--tray-width` 给托盘。注意变量要设在**组容器**上而不是 host 上——托盘是 host 的兄弟节点，自定义属性只向下继承。实测 `deltaLeft = 0`。

**实测**：`spike/verify-v08-mode.mjs`（开发态）与 `apps/desktop/scripts/e2e-v08-mode.mjs`（打包态）都通过：两项 Build/Plan、lottie 节点在位、描边跟随状态、托盘与卡片左对齐、旧的 `.composer-meta` TDesign 下拉已移除、控制台零报错。点 Plan 后服务端 `session.agent` 实测变成 `plan`。截图 `docs/v08-01-mode-dark.png`、`docs/v08-02-packaged-mode.png`。产物已重新打包到 `release/0.5.0/`。

#### 已完成之九：顶栏菜单、功能舱、真实视图历史（2026-11-20，计划第 1–3 步）

计划文件 `stoic-bluff-starling.md`（第 0 步的 PTY/WS 实测结论见「已完成之八」之后的记录）。这一轮把第 1 步（图标去 React 化）、第 2 步（主进程基础设施）、第 3 步（顶栏 + 视图历史 + 功能舱）做完，第 4 步 composer 原生重写、第 5 步终端、第 6 步内置浏览器仍未开始。

**第 1 步 · 图标不再需要 React**：[LottieIcon.vue](../apps/ui/src/components/LottieIcon.vue) 用 `lottie-web/build/player/lottie_svg` 直接吃 `react-useanimations/lib/<name>` 的 `animationData`（那本来就是零 import 的纯 Lottie JSON），`strokeColor` 传 `currentColor`，靠 `.lottie-icon :is(path,g,rect,circle){stroke:currentColor!important}` 把描边抢回 token 控制；`trigger` 支持 hover（进入正放/离开倒放）、click（父级递增 `playKey` 播一次）、none，`prefers-reduced-motion` 时只画首帧。[ModeSwitch.vue](../apps/ui/src/components/ModeSwitch.vue) 里的 `createRoot` 全部删掉。React 现在只剩 composer 一个岛，第 4 步重写它之后就能把 react 全家桶卸掉。

**第 2 步 · 主进程只给动作不给实例**：`registerShellIpc` 的 `wancode:shell:openDirectory` **只允许目录**——先 `statSync`，不是目录返回 `not-a-directory`，不存在返回 `not-found`，空串返回 `empty`，避免 `shell.openPath` 变成通用启动器；`wancode:dialog:pickPaths` 只回路径数组给渲染层（📎 用）。`registerMenuIpc` 用两张白名单 `EDIT_ROLES` / `VIEW_ROLES` 把动作映射到 `webContents` 的原生方法，渲染层拿不到 `Menu` 也拿不到窗口实例。`preload.cjs` + `env.d.ts` 同步暴露，纯 Vite 开发态这三个 bridge 都是 undefined。

**第 3 步 · 顶栏照参考图重排**：[TitleBar.vue](../apps/ui/src/components/TitleBar.vue) 左簇变成 `收起侧栏 / ← / → / 文件 编辑 视图 帮助`，品牌文字、会话标题、设置、关于、改动全部离开顶栏；中间一块 `.titlebar-drag` 承担拖拽。实测按钮序列 `[切换侧栏, 后退, 前进, 文件, 编辑, 视图, 帮助, 最小化, 最大化窗口, 关闭]`，外框 `drag` 而左簇 `no-drag`，菜单弹层继承 `no-drag`（否则 Windows 上点不动）。

[MenuBar.vue](../apps/ui/src/components/MenuBar.vue) 有一条纪律：**列出来的每一项都必须是真动作**，所以菜单内容按能力过滤——没有壳就没有 编辑 整组与 视图 里的重载/缩放/开发者工具，没有会话目录就没有「打开工作区文件夹」，整个菜单空了就整组不出现。划过别的标题会自动切换（像原生菜单栏），Esc 与点外部关闭。

这里踩到一个必须记下来的坑：**点菜单会把焦点从输入框抢走**，于是 编辑 → 复制/粘贴/全选 全打在菜单按钮自己身上，变成静默无效。解法是菜单标题与条目都挂 `@mousedown.prevent`——原生菜单栏之所以没这个问题是因为它是系统级窗口，DOM 级菜单必须自己保住焦点。实测在 composer 的 textarea 里输入 11 个字符、把光标落到末尾，点 编辑 → 全选 后 `selectionStart/End = 0/11` 且焦点仍在 textarea，撤销也真的回退了字符。

[ActionHub.vue](../apps/ui/src/components/ActionHub.vue) 是主区右上角 32px 的悬浮按钮（实测距主区右缘 16px、上缘 12px），展开成 打开工作区文件夹 / 显示改动文件（+ 未来的终端、内置浏览器）。层级取 `z-index: 18`：在聊天流之上，但在侧栏浮层（同 18 且后画）与设置页 `.main-overlay`（20）之下，并且设置页打开时整个功能舱直接隐藏——整页视图不该被一块悬浮按钮戳一下。

「打开工作区文件夹」的验收不弹真资源管理器：在主进程里把 `shell.openPath` 换成记录参数的桩（`main.js` 用的是同一个 `shell` 对象，改属性对 ESM import 绑定同样生效），点完之后实测收到 `["…\\spike\\topbar-workspace"]`，而文件/不存在/空串三种输入都只拿到拒绝结果、一次都没触达 `openPath`。

**视图历史是真的**：[stores/history.ts](../apps/ui/src/stores/history.ts) 只记 `{sessionId, overlay}` 两个维度，`overlay` 由 `topmostOverlay` 按 `diff < terminal < browser < settings` 取最靠上的那一个——同时开着设置和改动时历史里只有一条，后退不会把用户带进"关掉设置还剩一个抽屉"这种说不清的状态。`record` 在 `applying` 期间静默，否则 back/forward 自己会写回一条新历史形成回环。实测序列：建会话 → 开设置 → 后退（设置页消失）→ 前进（回来）→ 退两次（回到欢迎页，无会话）→ 前进（会话与输入框都回来了，标题正确）。后退/前进按钮的 disabled 状态跟着 `canBack/canForward` 走。

「关闭当前会话」做成了**离开而不是删除**：`store.closeCurrent()` 只清 `currentId` 与消息/改动缓冲，会话数据留在引擎里，侧栏点一下就回来。删除是危险动作，仍然只在侧栏那个带确认的菜单里。

**实测**：`vue-tsc` 零错误；`apps/desktop/scripts/e2e-v09-topbar.mjs`（开发壳）全绿——顶栏序列与拖拽区、四个菜单的真实动作（切换侧栏让主区从 1000px 变 1264px、关于/第三方声明弹出并展开 `WanCode 第三方声明` 文本）、功能舱两项 + lottie 图标在位、编辑菜单焦点保持、视图历史来回、泄漏检查（顶栏文本只剩 `文件 编辑 视图 帮助`，无 http / 127.0.0.1 / baseUrl）、控制台零报错。`e2e-v06-chrome.mjs`、`e2e-m2.mjs`、`e2e-m3-packaged.mjs` 里依赖旧顶栏（`.tb-session`、右侧「改动」按钮）的断言同步改到功能舱入口，改后 v06 回归仍全绿。截图 `docs/v09-01-topbar.png`、`v09-02-hub.png`、`v09-03-menu.png`、`v09-04-light.png`（浅色）。验收会话统一按 `顶栏验收` 前缀清理，本轮删掉 6 条历史遗留。

**两条遗留**：① `release/0.5.0/win-unpacked/resources/app.asar` 的幽灵句柄还在（`EBUSY`，`tasklist` 里没有任何 WanCode.exe 占用），正式包出不了，本轮打包验证改用 `release/v09-check/` 输出目录；② 导航栗上烤死的 `Ctrl+1..3` 只是文案，没有任何 keydown 实现——违反"不留死项"，要么补上快捷键要么把提示摘掉。

#### 已完成之十：右上角按钮排与右侧停靠面板骨架（2026-11-20）

参考图把主区右上角从一颗悬浮胶囊换成**一排独立图标键**，点开后面板自带一条标签头（工作区文件 / 浏览器 / 终端）与 `+ / 全屏 / 分栏 / 侧栏` 四枚控制，空态是四张带键位的启动卡片。三个口径先拍板：本轮做**按钮排 + 面板骨架**（终端与浏览器留到下一轮）；**按能力过滤，没实现的键不渲染**；`DiffDrawer` **收进面板当标签**。

**pane 注册表是唯一来源**：[panes/registry.ts](../apps/ui/src/panes/registry.ts) 里每条 `PaneDef` 带 `title / hint / icon / shortcut / component / available`。`component` 缺失 = 还没实现，`available` 不成立 = 此刻开不了，两者都过不了 `openablePanes()`。右上角功能键、面板标签条、`+` 菜单、空态卡片、视图菜单、快捷键六处全部由这一张表派生，所以"不留死项"不再靠每个入口各自自觉。终端与浏览器两条已经在表里占位（`Ctrl Shift J` / `Ctrl T`），下一轮补 `component` 就自动出现在这六处。[panes/use-panes.ts](../apps/ui/src/panes/use-panes.ts) 把"此刻能开哪些"和开关动作包成一个 composable，可用性判定全工程只有一份。

**[stores/panels.ts](../apps/ui/src/stores/panels.ts) 重写**：从"终端/浏览器两个布尔 + 注册表"换成 `sideOpen / full / tabs / active`，落 `localStorage.wancode.side`。关到最后一个标签等于关掉整块区域；`full` 只是面板的尺寸形态，收起时一并退出。[stores/sessions.ts](../apps/ui/src/stores/sessions.ts) 里的 `diffOpen` 与 `openDiff()` 删掉——抽屉变成标签后，"开不开"归面板、"什么时候拉数据"归 `DiffPane` 自己，store 只留 `diff / diffLoading / reloadDiff`，不再有两处真相。

**[SessionHeader.vue](../apps/ui/src/components/SessionHeader.vue) 取代 ActionHub**：44px 一行，左簇 = 工作区图标 + 会话标题 + `⋯`（复制路径 / 在资源管理器中打开 / 关闭当前会话），右簇 = pane 键组成的分体键 + `⌄`（工作区动作，只在有壳时出现）+ 分栏键 + 整屏键。`ActionHub.vue` 与 `DiffDrawer.vue` 已删除，`z-index: 18` 那套层级权衡随之消失——按钮排回到正常流里，不再和侧栏浮层、设置页遮罩抢层。

**[SidePanel.vue](../apps/ui/src/components/SidePanel.vue)**：标签条（图标 + 标题 + hover 才显的关闭键）、`+` 菜单（只列没开着的可用 pane）、`⤡ 全屏 / ▣ 收起 / ◨ 侧栏`，空态卡片标题固定是"打开{pane.title}"、副标题优先用键位文案。宽度手柄复用 [PanelResizer.vue](../apps/ui/src/components/PanelResizer.vue)：加了 `cssVar / edge / fallback / label` 四个参数，侧栏拖 `--sidebar-w` 贴右缘，面板拖 `--side-w` 贴左缘，弹簧与橡皮筋手感是同一份代码。

**工作区文件页**（[pane/WorkspaceFilesPane.vue](../apps/ui/src/components/pane/WorkspaceFilesPane.vue)）左预览右树，全部走引擎 `/api/fs`。实测三个形状必须记下来，契约里看不出来：`fs/list` 回的是 **Windows 反斜杠路径且目录带尾斜杠**（`"apps\\"`），`fs/find` 回的是 **正斜杠**，同一个函数里 `qualify()` 统一成不带尾斜杠的相对路径才有稳定的展开键；`fs/list?path=apps/ui/src/panes` 回的是**从根算起的全路径**而不是相对查询目录，所以拼接前先判前缀；`fs/read/*` 是 `application/octet-stream`，不是 JSON，取 `.text()` 后按空字节判二进制、按 `content-length` 挡 1MB 以上。筛选实测 `registry` 会先回来 200 条不相干路径（引擎的 find 是模糊匹配），界面按子串收敛一次得 29 条，一条不剩时再退回原始结果。树是懒加载：展开过才缓存，收起不删。

**视图历史的维度换了**：[stores/history.ts](../apps/ui/src/stores/history.ts) 的 `OverlayName` 从 `settings | diff | terminal | browser` 改成 `settings | PaneKey`，`topmostOverlay` 那套优先级换成 `currentOverlay()`——面板同时只有一个 active 标签，标签名本身就是当前覆盖层，不需要再排优先级。面板属于某个会话：没有会话时整块隐藏，也不记进历史；`prune()` 只在 `store.currentId` 非空时摘标签，否则启动那一刻 `availableKeys` 还是空数组，会把上次记住的面板状态直接抹掉（这条是实测出来的：加了 `{ immediate: true }` 之后刷新恢复必失败）。

**快捷键**：`Ctrl+Alt+E` 工作区文件、`Ctrl+Alt+D` 改动文件，键位只在 registry 写一份，[App.vue](../apps/ui/src/App.vue) 的 `onKeydown` 负责命中，设置页开着时不放面板进来。

**实测**（`spike/verify-v10-panel.mjs`，开发态 12 步全绿，控制台与 pageerror 零报错）：功能键序列 `[工作区文件, 改动文件]` + 布局键 `[切换右侧面板, 整屏显示面板]`，`.action-hub` 已不存在；根目录 6 行、展开 `apps` 后 8 行、`aria-expanded` 正确；预览 `.gitignore` 得 15 行带行号；筛选 `registry` 得 29 条；改动标签打开后 `.diff-pane` 显示"还没有产生文件改动"；`Ctrl+Alt+E` 把 active 切回工作区文件；关到 0 个标签面板消失，再按分栏键出两张启动卡片，点卡片真的开出标签；整屏实测 `panelWidth 1280 == mainWidth 1280` 且聊天列 `display: none`；刷新后重新进会话，面板与 `工作区文件` 标签都回来了（`--side-w` 回落 520px）；视图菜单实测三项 `切换侧栏 / 显示工作区文件 Ctrl+Alt+E / 显示改动文件 Ctrl+Alt+D`。截图 `docs/v10-01-header.png`…`v10-08-menu.png` 共 8 张，`apps/ui/dist` 已重新构建。

**三条遗留**：① 终端与浏览器 pane 仍无组件，注册表里占位，界面上任何一处都不出现——下一轮接 `/api/pty`（主进程的 `proxyUpgrade` 已经只放行 `/api/pty/*/connect`）与内置浏览器；② `e2e-v09-topbar.mjs`、`e2e-v06-chrome.mjs`、`e2e-m2.mjs`、`e2e-m3-packaged.mjs` 四个打包态脚本还在断言 `.hub-trigger` 与 `.t-drawer`，本轮没跑打包（`app.asar` 的 `EBUSY` 未解）所以没改，迁移时一起处理；③ 分体键的 `⌄` 依赖壳桥，纯 Vite 开发态只剩 pane 键，与参考图的差异只在打包态才补齐。

#### 已完成之十一：主区 chrome 全部收进顶栏（2026-11-20）

诉求很直接：`文件 / 编辑 / 视图 / 帮助` 折成一颗按钮放进顶栏，右上角那排功能键与各处 `⋯` 也上移到顶栏右簇，把主区顶部的竖向空间还给内容。三个口径拍板：**单按钮 + 悬停子菜单**（不是分组平铺，也不是横向菜单条）、**会话标题留在拖拽区、`⋯` 归右簇最右**、**面板头控制全上移**。

**去重是这一轮的主要工作，不是搬运**。面板头原本有四枚键，上移时只有 `+ 新标签` 是真新增：`收起` 就是分栏键的"关"、`全屏` 就是整屏键、`侧栏` 顶栏左簇那颗本来就在做——三处重复的键直接不搬，同一动作在一个 40px 条里不出现两次。同理，文件页页头那个 `⋯` 里的 复制路径 / 在资源管理器中打开 与会话 `⋯` 完全重合，于是整个页头删掉，只留下一个不属于会话的**刷新目录**。

**[AppMenu.vue](../apps/ui/src/components/AppMenu.vue) 取代 [MenuBar.vue](../apps/ui/src/components/MenuBar.vue)（已删）**：一颗 ☰ 挂在收缩展开侧栏键的**左边**，点开是两列浮层——左列分组标题、右列当前分组的条目，划过即换组，`←/→` 键盘换组，`Escape` 与点外部关闭。动作表原样搬过来，仍然按能力过滤：实测纯 Vite 开发态分组只剩 `[文件, 视图, 帮助]`，编辑组因为 `window.wancodeMenu` 是 undefined 整组不出现。浮层显式 `-webkit-app-region: no-drag`（整条顶栏是 drag 区，漏了这一句 Windows 上就点不动），实测 `titlebar = drag / am-pop = no-drag`。

**[TopActions.vue](../apps/ui/src/components/TopActions.vue) 是新东西**：顶栏右簇在窗口三键左边，序列实测 `[工作区文件, 改动文件, 新建标签, 切换右侧面板, 整屏显示面板, 会话菜单]`；`+` 菜单只列"能开但还没开着"的 pane，会话 `⋯` 里的 刷新目录 只在文件页正看着时出现。没有会话时整簇不渲染，欢迎页右簇实测为空数组。

**44px 会话行整条消失**：`SessionHeader.vue` 删除，[App.vue](../apps/ui/src/App.vue) 的聊天列不再有一行 chrome，实测 `.timeline` 顶部相对 `.main` 的偏移 = **0px**；会话标题改写在 `.titlebar-drag` 里，`pointer-events: none` 保证文字不抢拖拽。[SidePanel.vue](../apps/ui/src/components/SidePanel.vue) 头部只剩标签条并降到 40px，[WorkspaceFilesPane.vue](../apps/ui/src/components/pane/WorkspaceFilesPane.vue) 去掉页头后筛选框直接顶到最上。

**刷新目录改成信号而不是跨组件调用**：缓存与展开状态仍然归文件页自己，[stores/panels.ts](../apps/ui/src/stores/panels.ts) 多加一个按 pane 键计数的 `refreshes` + `requestRefresh(key)`，顶栏发信号、这一页 watch 后重拉当前展开着的每一层。实测一次点击让 `/api/fs/list` 从 2 次变 4 次（根 + `apps`），8 行结果与 `aria-expanded="true"` 都保住了。

**实测**（`spike/verify-v11-chrome.mjs`，开发态 10 步全绿，`errs` 为空）：左簇序列 `[主菜单, 切换侧栏, 后退, 前进]`；`sessionHeadGone: true`；悬停 视图 得 `[切换侧栏, 显示工作区文件 Ctrl+Alt+E, 显示改动文件 Ctrl+Alt+D]`；**点 ☰ 不抢 composer textarea 的焦点**（`focus.kept: true`，`mousedown.prevent` 这条纪律从旧菜单栏继承下来）；面板头 `tools: false`、文件页 `subhead: false`、面板与文件树里的 `icon-btn` 合计 **0** 颗——重复键确实清干净了；`+` 菜单在关掉一个标签后只剩 工作区文件 一项；整屏 `chatVisible: false / panelFull: true / aria-pressed: true`，收回后聊天列回来。截图 `docs/v11-01-welcome.png`…`v11-06-full.png` 共 6 张，`apps/ui/dist` 已重新构建，5 条验收会话按前缀清掉。

**打包态复查（同日补做，`spike/verify-v11-packaged.mjs`）**：上一轮记的 `app.asar` EBUSY **不是构建问题，是上次崩溃残留的 Electron 进程占着 asar 的内存映射句柄**——实测 `fs.openSync(...,'r+')` 已经成功、`tasklist` 里没有任何 WanCode/electron 存活进程，重跑 `electron-builder --win portable nsis --config.directories.output=release/v11-check` 一次过，`release/0.5.0` 的既有产物一个字节都没动（时间戳仍是 16:35）。产物里的 `resources/ui/assets/index-*.js` 实测含 `top-actions / am-group / 会话菜单 / 新建标签 / 整屏显示面板 / 工作区文件` 六个标记，跑起来的打包壳用独立 `--user-data-dir`、不建会话，实测三样开发态验不了的东西全部到位：窗口三键 `[最小化, 最大化窗口, 关闭]`（`wancodeWindow` 桥）、菜单分组 `[文件, 编辑, 视图, 帮助]`（`编辑` 整组来自 `wancodeMenu` 桥，开发态根本不出现）、文件组里的 `打开工作区文件夹`（`wancodeShell` 桥），`errs` 为空。DOM 实测 `.titlebar` top 0 / height 40、☰ 在 x=8 y=5 w=30；截图 `docs/v11-07-packaged.png` 与裁顶栏的 `docs/v11-08-packaged-titlebar.png`。

这里踩到一个截图坑要记下来：**打包壳里不要调 `page.setViewportSize`**，系统 150% 缩放下它只改 web contents、OS 窗口尺寸不变，截图会从页面中间开始；改成直接截窗口并用 `clip` 裁顶栏取证。另外 `paths.mjs` 的 `packagedExe()` 本来就支持 `WANCODE_PACKAGED_EXE` 覆盖，所以指着 `release/v11-check` 跑任何打包态脚本不需要改脚本代码。

**遗留一条**：`e2e-v09-topbar.mjs`（约 15 处）、`e2e-v06-chrome.mjs`（一处 4 行）、`e2e-m2.mjs` 与 `e2e-m3-packaged.mjs`（各 2 行）仍在断言 `.hub-trigger` / `.hub-item` / `.t-drawer` / `.action-hub`，这些选择器已经不存在，脚本跑起来必红。映射关系是固定的：功能舱开改动 → `.titlebar-right button[aria-label="改动文件"]`，`.t-drawer__content-wrapper` → `.diff-pane`，功能舱里的打开工作区文件夹 → 顶栏 `⋯` 的「在资源管理器中打开」（`main.js` 那个只允许目录的守卫与 `__openPathCalls` 桩测试照旧有效，不用重写），泄漏检查的 `.action-hub` → `.top-actions`；只有 `hubHiddenWhileSettings` 断言的是已经消失的行为，要换成"设置页遮罩盖住主区但顶栏仍可点"。m2 测窗口帧与窗口 IPC、m3 测 portable 安装态，这两块 v09 不覆盖，所以是迁移不是归档。

#### 已完成之十二：输入框原生重写，React 彻底出局（2026-11-20，计划第 4 步）

> 时间线说明：这一轮和「已完成之十/十一」是**两个会话在同一棵树上并行写的**，中途出现过 API 错位（我的 `MenuBar/ActionHub` 被他们的 `AppMenu/TopActions` 取代）。第 3 步的成果里活下来的是视图历史接线（`currentOverlay` 版本）、`sessions.closeCurrent()`、主进程的 shell/menu IPC；输入框这一轮是独立完成的，不碰面板那一套。

**结构**：[Composer.vue](../apps/ui/src/components/Composer.vue) 整份换成原生 Vue——卡片里 附件行 / textarea / 工具条 / 四个浮层。textarea 自动增高实测单行 26px、两行 47px（上限 220px），`Enter` 发送带 `isComposing` 保护（中文输入法回车是选词，这条不能省），`Shift+Enter` 换行且实测不触发发送。左簇 = `+`、📎、权限 chip；右簇 = 档位、模型、发送/停止。模型名沿用上一轮的两条规则：重名才带 provider 消歧，截断后仍不撞名才截（`DeepSeek V4.1…`）。档位 chip 只在当前模型 `variants.length > 1` 时出现。

**`+` 是二级面板**（照参考图）：左列分组、右列该组的说明与选项，`component` 换成 lottie 图标——第 1 步那份数据源投资在这里继续生效。三格全部按真实数据过滤：模式取 `!hidden && mode === "primary"`，专家取 `mode === "subagent"`，技能来自 `GET /api/skill?location[directory]=…`（deepObject query）。实测这个工作区只有 `模式 / 专家` 两格，没有技能就不出现那一格。

**四类落点全部实测过，不是界面自说自话**：

| 控件 | 请求/读回 | 实测结果 |
|---|---|---|
| 模式 Plan | `POST /api/session/{id}/agent` | 会话 `agent = "plan"` |
| 专家 general | prompt body `agents:[{name}]` | 请求体里在位，chip 可单独摘掉 |
| 📎 附件 | prompt body `files:[{uri,name}]` | `file:///D:/…/note.txt`，引擎回读消息里 `hasFilePart: true` |
| 权限 完全访问 | `PATCH` + 读回 `session.permissions` | `[{action:"*",resource:"*",effect:"allow"}]`，chip 文案跟着变 |
| 档位 深度 | `POST /model` | `session.model.variant = "max"`（引擎真实 variant id） |

权限三档是我给的映射，不是引擎概念：`请求批准` = 不写规则（跟随 agent 默认），`自动接受编辑` = 放行 `edit` + `read`，`完全访问` = `*/* allow`。引擎侧实测存在的 action 名有 `read / edit / external_directory / subagent`，所以 bash 一类在中间档仍然会问。规则集认不出来时显示 `自定义权限` 且不可点——不留一个假装能切的开关。

**一个 URI 细节**：`encodeURIComponent` 会把盘符冒号写成 `%3A`，`file:///D%3A/WanYe/…` 虽然合法，但和上游自己的写法 `file:///d:/path` 不一致，引擎按 pathname 取路径时要多绕一层。改成逐段编码但保留冒号。

**e2e 手法**（[e2e-v12-composer.mjs](../apps/desktop/scripts/e2e-v12-composer.mjs)）：原生文件选择框没法自动化，就在主进程把 `dialog.showOpenDialog` 换成固定返回（`dialog` 是同一个对象，改属性对 `main.js` 的 ESM 绑定有效），返回一个文件 + 一个目录；prompt 请求体靠渲染层包一层 `fetch` 抓最后一次；发完真的点停止，实测 `outcome: "interrupted"`。

**依赖与包体**：删掉 `components/leibox/deep-agent-composer/` 整岛与 `ModeSwitch.vue`（模式进了 `+`）；卸载 `react`、`react-dom`、`@fortawesome/*`、`@radix-ui/react-slider`、`deep-agent-base-ui`、`deep-agent-lucide`、`react-circular-progressbar`、`clsx`、`tailwind-merge`。**gsap 保留**——导航栗的 fluid-tooltip 还在用它；`react-useanimations` 保留当 Lottie 数据源（`lib/*.mjs` 是零 import 的纯数据），`@types/react` 留作 devDependency 只喂它的类型声明，运行时已经没有 React。dist 主 JS **5916KB → 3187KB（-46%）**，产物里搜不到 `react-dom` / `createRoot`；安装包 208,217,108 → 207,658,673 字节。

**实测**：`vue-tsc` 零错误；开发壳与打包态（`release/v12-check/`）各跑一遍 `e2e-v12-composer.mjs` 全绿，`errors: []`，泄漏检查通过（输入框文本只有 `完全访问 深度 DeepSeek V4.1…`）。截图 [v12-01-composer.png](v12-01-composer.png)、[v12-02-plus.png](v12-02-plus.png)、[v12-03-model.png](v12-03-model.png)，结果 JSON 落在 `spike/v12-composer-result.json`。`e2e-v06-chrome.mjs`、`e2e-v08-mode.mjs`、`e2e-v09-topbar.mjs` 三个脚本加了退役头注，指明现役入口，没有删（这棵树没有 git，删了不可回退）。

**遗留**：① 纯 Vite 开发态 📎 按 `window.wancodeShell` 不渲染，这条是代码级过滤，本轮没在浏览器态单独跑断言；② `release/0.5.0/` 的 `EBUSY` 仍未解，而且现在连 `win-unpacked/WanCode.exe` 都不在了，正式包只能等句柄释放或重启；③ 附件目前只带 `uri + name`，没填引擎的 `mention{start,end,text}`，将来做 `@` 提及要用得上；④ 仍未代码签名。

#### 已完成之十三：终端面板接真 PTY（2026-11-21，计划第 5 步）

终端以 `TerminalPane.vue` 接进 pane 注册表：`key: "terminal"` 补上 `component`，其余六处入口（标签条、右上角功能键、`+` 菜单、空态卡片、视图菜单、`Ctrl Shift J`）自动出现，没有改菜单代码。`available` 以工作区目录为前提，没有会话时不制造一个点不开的入口。

**线路协议以 2.3.2 实测为准，和计划第 0 步的探针记录有一处出入**：`/api/pty/{id}/connect` 是**原始 UTF-8 文本直传**，不是 5 字节帧头。探针里发帧头之所以看起来成功，是 bash 把帧头当控制字符吞掉后仍执行了后半段命令；`spike/probe-pty-input.mjs` 对同一台 2.3.2 引擎对比，原始文本收 5 帧，帧头收 11 帧（多出来的是控制字符回显）。5 字节帧头是 `experimental/persistent-pty` 的 `input_protocol=1`，不要混用。

| 事项 | 实测 |
|---|---|
| 创建 | `POST /api/pty?location[directory]=…` body `{cwd,title}`，默认 shell 由引擎决定（本机 PowerShell） |
| shell 选择 | `GET /api/config/shell` 返回**裸数组**（无 `{data}` 包装）；`create` 里传 `command` + `args` 可覆盖，PowerShell 用 `-NoLogo`、bash 用 `-l` |
| ticket | `POST /api/pty/{id}/connect-token?…` 必须带 `x-opencode-ticket: 1`；代理剥 Origin；ticket 60 秒不缓存 |
| 出站 | 文本帧 = 原始 ANSI；唯一的二进制帧是 `0x00 + {"cursor"}` 控制信息，必须跳过不喂 xterm |
| 输入 | 直接 `ws.send(字符串)`；不用拼帧头 |
| resize | `PUT /api/pty/{id}` body `{size:{rows,cols}}`，由 `ResizeObserver` + `@xterm/addon-fit` 驱动 |
| 清理 | 标签关闭 / 面板卸载 → `DELETE /api/pty/{id}` → 列表归零 |

**切标签不掉线**：`SidePanel` 从「只渲染当前 pane」改成「所有已打开标签 `v-show` 常驻」，终端组件只在标签关闭时卸载。e2e 里切到工作区文件再切回终端，PTY id 不变、输出不丢；关标签后 `/api/pty` 列表为 0。

**开发态也要能连**：`vite.config.ts` 的 `/api` 代理补了 `ws: true`，否则纯 Vite 开发时 WebSocket upgrade 不会转到引擎。打包态继续走主进程 `proxyUpgrade`（第 0 步已落地），终端页面拿到的 WS 地址始终是同源的 `/api/pty/...`，CSP 不用改。

**依赖**：`@xterm/xterm` + `@xterm/addon-fit`，UI 构建产物增加约 300KB 原始量级（xterm 本体），暂不做按需分包。

**验收**：`e2e-v13-terminal.mjs` 开发壳与打包态（`release/v13-check/`）双绿，`errors: []`。断言覆盖：功能键出现终端、shell 列表三项、真命令 `echo WANCODE_TERM_OK` 回显、切标签后同一 PTY 且输出保留、窗口改尺寸后 `AFTER_RESIZE` 正常、关标签后 PTY 删除。截图 [v13-01-terminal.png](v13-01-terminal.png)，结果 JSON 落在 `spike/v13-terminal-result.json`。

**遗留**：① 终端会话只在「标签关闭」时清理，关整个右侧面板也会一并卸载并 kill，和 VS Code 的后台终端不同；要保留得把 PTY 生命周期挪到 store。② shell 偏好按路径存 `localStorage`，换机器/换引擎版本后路径不存在会自动回落到默认。③ 内置浏览器（第 6 步）仍未开始。

#### 第 15 轮：原生 Acrylic、实色聊天卡片与思考档位滑杆（2026-11-21）

**材质按用途分三层，不再用一层模糊覆盖整个应用**。Windows 11 22H2+ 的 [BrowserWindow](../apps/desktop/src/main.js) 开启 `transparent + backgroundColor: #00000000 + backgroundMaterial: acrylic`，旧系统回退为实色窗口。body、主布局保持透明，[顶栏 / 导航栗 / 左侧栏 / 右侧工作面板](../apps/ui/src/styles.css) 只铺轻薄半透明着色，因此桌面内容经过的是 Windows 原生 Acrylic，而不是网页内部截图或 `backdrop-filter` 假装的透明。

聊天列是独立的**不透桌面的圆角卡片**（`--chat-bg`、14px 圆角、实色边框与轻阴影），与右侧玻璃面板由主布局的 12px 间距分隔；面板展开时聊天列自然收窄，不覆盖内容。这里的“不透明”不等于盖掉应用内部背景：`.chat-col::before` 以 `z-index:-2` 提供实色底板，全局字母鱼位于 `-1`，正文保持正常文档流，因此层级是**桌面遮罩底板 → 字母鱼 → 聊天内容**，鱼仍然可见但不会压字。设置弹窗、TDesign 对话框、应用菜单与输入框浮层统一改为实色表面，遮罩只压暗、不再模糊。最大化时根元素同步 `.is-maximized`，去掉窗口壳圆角和边框，避免最大化后仍留窗口描边。

**思考档位借参考交互自行实现，不引入 React 或新依赖**。新增 [ReasoningEffortSlider.vue](../apps/ui/src/components/ReasoningEffortSlider.vue)，三档为「简单 / 中度 / 深度」，包含脑形滑块、渐变填充、吸附与果冻反馈；支持 Pointer Capture 拖动、轨道点击、方向键、Home/End、PageUp/PageDown，暴露标准 ARIA slider，并尊重 `prefers-reduced-motion`。[Composer.vue](../apps/ui/src/components/Composer.vue) 调整后保持弹层打开，连续拖动仍走原有 `session.model.variant` 映射，没有修改引擎 API 或 prompt 契约。

**验收**：

- `e2e-v15-glass.mjs` 在 Windows `10.0.26300` 真实 Electron 窗口通过，`errors: []`、`failures: []`。聊天实色底板 `rgb(17,19,24)` 且不透明，字母鱼画布已挂载且 `chatSharkVisible: true`，body Alpha 为 0，chrome 与右侧面板为半透明；键盘 End 与拖动均到第 3 档，读回 `variant = "max"`，弹层保持打开；右栏展开后聊天宽 567px、面板宽 520px、间距 12px 且无重叠；设置弹窗实色且 `backdrop-filter: none`。
- 系统材质使用 `desktopCapturer` 捕获整桌面验收，不能用透明区域的普通网页截图替代。Electron `getBackgroundColor()` 会把创建时的 `#00000000` 归一化为 `#000000`，该字段只留作诊断，不再作为透明度断言。旧 PNG 被 Windows 预览/索引进程短暂占用时，仅对 `UNKNOWN / EPERM / EBUSY` 做有限落盘重试。
- `e2e-v12-composer.mjs` 完整回归通过：三档选项、换挡读回 `max`、模式 / 专家 / 附件 / 权限 / 发送与停止均保持可用，`errors: []`，验收会话已清理。
- `vue-tsc --noEmit` 零错误，`vite build` 通过；CSS 501.80kB / gzip 61.00kB，主 JS 2957.63kB / gzip 939.90kB。大 chunk 与 lottie-web `eval` 警告仍是既有告警，本轮没有新增阻断。

截图：[普通布局](v15-01-desktop.png)、[思考档位](v15-02-effort-desktop.png)、[展开右侧栏](v15-03-side-panel-desktop.png)、[实色设置弹窗](v15-04-settings-desktop.png)；结果 JSON 为 `spike/v15-glass-result.json` 与 `spike/v12-composer-result.json`。

#### 第 16 轮：分组会话列表、工作区操作与批量管理（2026-11-21）

[AppSidebar.vue](../apps/ui/src/components/AppSidebar.vue) 重做为「全局置顶 / 工作区 / 已归档」三段。全局置顶会话不再在工作区里重复出现；工作区按“工作区置顶优先、最近活动其次”排序，组内会话按“工作区内置顶优先、更新时间其次”排序。会话与工作区都是单行结构，悬停或键盘聚焦时显示三点按钮，菜单 Teleport 到 body 后固定定位，使用实色表面，支持 Escape 与点击外部关闭，不受侧栏滚动容器裁切。

会话菜单包含重命名、批量操作、全局置顶、工作区内置顶、归档与永久删除；归档会话只能取消归档或永久删除，不能直接打开。工作区菜单包含置顶、编辑显示名与归档工作区，悬停预览只展示真实会话数和真实路径，没有虚构未读数或活跃状态。“归档工作区”的实现口径是归档该目录的全部活动会话（包括全局置顶会话），不是虚构项目级归档接口。批量模式支持多选、全选、全局置顶、区内置顶、归档和永久删除；永久删除无论单条还是批量都必须经过 TDesign 确认弹窗。

置顶不是本地假状态：[sessions.ts](../apps/ui/src/stores/sessions.ts) 通过原生 `PATCH /api/session/{id}` 写入 `metadata.wancode.globalPinnedAt / workspacePinnedAt`，保留会话已有元数据，时间戳同时用于置顶排序；归档与恢复使用同一 PATCH 的 `archived` 字段，列表同时读取 `?archived=false` 与 `?archived=true`。工作区显示名和工作区排序属于界面偏好，保存在 `localStorage.wancode.workspacePreferences`。API 类型与请求封装见 [client.ts](../apps/ui/src/api/client.ts) 和 [types.ts](../apps/ui/src/api/types.ts)，视觉样式集中在 [styles.css](../apps/ui/src/styles.css)。LeiBox 实时索引没有同时匹配“分组会话列表 + 三点菜单 + 批量管理”的组件，本轮沿用原生 Vue / TDesign，没有新增依赖。

**验收**：

- 新增 `e2e-v16-sidebar.mjs`，使用两个临时工作区、六个临时会话以及完全隔离的 Electron profile 和引擎数据目录。26 项检查全部通过，`errors: []`、`failures: []`：覆盖悬停三点、完整菜单、工作区预览、重命名、两种会话置顶、工作区置顶与编辑、刷新后的持久化、已有 metadata 保留、单条归档与恢复、批量全局/区内置顶、批量归档、整个工作区归档、删除取消、单条永久删除和批量永久删除。归档查询确认活动列表不含目标、归档列表包含目标且 `time.archived > 0`；所有临时会话与目录均已清理。
- 真实桌面截图已人工查看：分组标题、单行会话、实色菜单、选中复选框和底部批量操作栏均完整可见，无菜单裁切或横向溢出。截图为 [会话菜单](v16-01-session-menu.png)、[分组与置顶](v16-02-grouped-sidebar.png)、[批量选择](v16-03-batch-selection.png)，结果 JSON 为 `spike/v16-sidebar-result.json`。
- `e2e-v15-glass.mjs` 复跑通过：原生 Acrylic、聊天实色底板、字母鱼层级、思考滑杆、右侧玻璃面板和实色设置弹窗均保持 `errors: []`、`failures: []`。`e2e-v12-composer.mjs` 完整回归通过，模式、专家、附件、权限、深度档 `variant=max`、发送和停止均可用，`errors: []`。
- 侧栏新增删除确认对话框后，旧回归中笼统等待 `.t-dialog` 的选择器可能命中隐藏节点；相关新建会话回归统一改为等待特有的 `.dialog-form`。`vue-tsc --noEmit` 零错误，`vite build` 通过；CSS 506.17kB / gzip 61.72kB，主 JS 2973.62kB / gzip 943.84kB，大 chunk 与 lottie-web `eval` 仍是既有告警。

#### 第 17 轮：思考粒子、真实图片 Job 状态与 0.6.0（2026-11-21）

**普通思考与图片生成使用两套互斥状态。** [ChatTimeline.vue](../apps/ui/src/components/ChatTimeline.vue) 在普通执行且尚未出现实时消息时挂载 LeiBox [thinking-particles](https://leibox.pantoria.cn/docs/animations/thinking-particles)，只有当前会话存在真实 `running` 图片 Job 时才挂载 [ai-generating](https://leibox.pantoria.cn/docs/animations/ai-generating) 点阵；图片状态优先，二者不会同时出现。`ThinkingGrid.vue` 保留 20×20 点阵、双李萨如焦点与减少动态效果支持，但不再作为普通思考或执行等待动画。

[ThinkingParticles.vue](../apps/ui/src/components/leibox/thinking-particles/ThinkingParticles.vue) 只包装过程化粒子画布，[ThinkingParticlesRenderer.js](../apps/ui/src/components/leibox/thinking-particles/ThinkingParticlesRenderer.js) 从实时下载的 LeiBox Vue 包提取粒子光栅化与形变算法，保留来源及设计参考署名。原演示里的写死问题、五个步骤、20 秒计时、自动完成和回答打字机均未接入，动画循环不代表真实推理进度。组件跟随 `prefers-reduced-motion`、页面可见性、卸载清理和主题色；`reducedMotion` 缺省值使用 `null` 回退系统媒体查询，避免 Vue Boolean prop 自动转成 `false` 后覆盖系统设置。原包依赖只有 Vue，本轮没有新增第三方依赖。

**图片完成度不根据工具卡猜测。** 上游 `experimental_image_generate` 启动后台 Job 后会先返回，因此工具卡 completed 不等于图片已经生成。[client.ts](../apps/ui/src/api/client.ts) 新增 `GET /api/experimental/job?sessionID=...&descendants=true&kind=image&status=running` 封装，[types.ts](../apps/ui/src/api/types.ts) 记录 `Job.Image` 契约；[sessions.ts](../apps/ui/src/stores/sessions.ts) 只保留当前会话的 running 图片 Job，运行中每秒轮询，结束后停止。请求序号与 sessionID 双重校验丢弃切换会话后的延迟响应；助手本轮结束不会清除仍在运行的后台图片动画。experimental API 不可用或请求失败时 fail-closed，清空图片状态并只写 debug 日志，不把普通执行伪装成图片生成。

**版本**：`apps/ui`、`apps/desktop` 及两份 package-lock 根版本统一为 **0.6.0**；关于页继续通过 `app.getVersion()` 读取桌面包版本，发布目录与产物名由 `scripts/paths.mjs` 和 electron-builder 的 `${version}` 自动生成。

**验收**：

- `vue-tsc --noEmit` 零错误；桌面 `verify` 通过，引擎 2.3.2 对比基线仍为 142 个接口、532 个数据模型，WanCode 依赖的 28 个接口无破坏性漂移，模型目录、编辑落盘、diff、权限审批与中断 5/5 项通过。
- `e2e-v15-glass.mjs` 与 `e2e-v16-sidebar.mjs` 复跑均为 `errors: []`、`failures: []`：原生 Acrylic、聊天卡片与字母鱼层级、思考滑杆、实色弹窗保持有效，会话列表 26 项真实操作全部通过。
- `e2e-v17-status.mjs` 的 16 项状态检查全部通过：普通思考只出现粒子画布且帧内容真实变化，减少动态效果时两帧 hash 与可见像素完全一致，卸载正常；图片 Job 在会话 `running=false` 时仍显示 400 点阵，每秒轮询、结束后隐藏、与普通思考正确切换，API 404 不显示动画，旧会话延迟响应被丢弃。真实未拦截接口实测 HTTP 200、`data` 为数组、隔离环境 running Job 数为 0；运行中、完成和延迟 Job 使用明确标注的网络夹具，**本轮没有调用真实图片模型，不能把该结果写成真实生图成功**。结果见 `spike/v17-status-result.json`。
- 真实 Electron 截图已人工查看：[普通思考粒子](v17-01-thinking-particles.png) 与 [图片生成点阵](v17-02-image-generating.png) 均完整可见，文字、动画区域与输入区无重叠。

**0.6.0 构建与打包态验收**：

- `npm --prefix apps/desktop run dist` 成功，Vite 产出 CSS 506.40kB / gzip 61.77kB、主 JS 2983.88kB / gzip 947.54kB；大 chunk 与 lottie-web 直接 `eval` 仍是既有非阻断警告。electron-builder 26.18.0 在 Windows `10.0.26300` 产出 portable、NSIS 与 blockmap，发布目录为 `apps/desktop/release/0.6.0/`。
- `WANCODE_PACKAGED=1 node apps/desktop/scripts/e2e-v17-status.mjs` 直接启动 `release/0.6.0/win-unpacked/WanCode.exe`，16 项状态检查加版本一致性共 17 项全部通过，`runtimeVersion = "0.6.0"`，`errors: []`、`failures: []`；结果已写回 `spike/v17-status-result.json`。
- portable 冒烟更新为当前 `.nav-rail` 关于入口，并使用独立 userData、独立 `WANCODE_ENGINE_HOME` 与 CDP `Browser.close`。`WanCode-0.6.0-portable.exe` 实测欢迎页与品牌标志可见、导航完整、关于页应用版本为 0.6.0，正常退出后临时数据清理 `cleanupErrors: []`。截图见 [便携版关于页](v17-03-portable-about.png)。

| 产物 | 大小 | SHA-256 |
|---|---:|---|
| `WanCode-0.6.0-portable.exe` | 197.82 MiB（207,427,191 bytes） | `15e2485dfc24c2af6d895ebedceacd8ccf68ee8fd7a4be850109cb100c7ffe81` |
| `WanCode-0.6.0-setup.exe` | 214.02 MiB（224,417,637 bytes） | `81dfc84284e7e12019033bdf8c05371a8e3da34327c0e2dba073b56f1185b201` |

**发布边界**：本轮没有配置代码签名证书，electron-builder 明确记录 signing skipped，首次运行仍可能出现 SmartScreen / 未知发布者提示。NSIS 安装包已生成并通过存在性、大小与 hash 检查，但**未执行安装，安装态不作已验证声明**；真实图片模型生成同样未在本轮调用。

#### 第 18 轮：二级菜单、多实例标签与细节收口（2026-11-21）

这一轮按用户逐条点名收口：**主菜单与输入框都改成真正的级联二级菜单**、**📎 先选类型再选路径**、**分栏/整屏键收进右侧面板右上角并删除空面板的三张启动卡**、**新建标签可重复新建**，另加文件页操作、新建会话选目录、错误文案收敛、菜单键盘与焦点。

**主菜单（[AppMenu.vue](../apps/ui/src/components/AppMenu.vue)）**：☰ 点开是一列 `文件 / 编辑 / 视图 / 帮助`，悬停或聚焦某组时在右侧浮出该组的二级条目，不再是左右固定双栏。二级浮层与一级行之间留一条透明悬停桥，鼠标斜着移过去不会闪断。键盘：↑↓ 在分组或条目内移动、→ 进二级、← 回分组、Esc 逐层退出、Tab 自然离开；打开时记住原焦点，关闭或执行动作前先还回去——`编辑` 组的撤销/复制/全选必须作用在原来的输入框上，实测全选后 `selectionStart/End = 0/6`、焦点仍在 textarea。

**输入框（[Composer.vue](../apps/ui/src/components/Composer.vue)）**：`+` 从双栏面板改为一级 `模式 / 专家 / 技能` + 右侧二级浮层；因为输入框贴着窗口底部，浮层改成**向上展开**，否则条目会折到窗口外。📎 变成二级菜单：先选「添加文件… / 添加文件夹…」，再按类型打开对应的系统选择框（`pickPaths("file" | "directory")`），不再一次混选。五个浮层互斥，Esc 关闭后焦点回到输入框。

**面板与标签（[stores/panels.ts](../apps/ui/src/stores/panels.ts)、[SidePanel.vue](../apps/ui/src/components/SidePanel.vue)、[TopActions.vue](../apps/ui/src/components/TopActions.vue)）**：标签从「类型」升级为「实例」——`{id, key}`，同一种 pane 可以重复新建；旧版 `PaneKey[]` 的 localStorage 会自动迁移，`active` 兼容旧 key。同类型出现多次时标题自动带序号（工作区文件 1 / 2、终端 1 / 2），每个实例有自己的组件状态与 PTY。顶栏 `+` 菜单始终列出全部可用 pane，点一次新建一个实例；顶栏 pane 键改为「聚焦最近实例 / 再次点击收合」，快捷键同语义。分栏、整屏两枚布局键从顶栏右簇移进面板头部右上角（各管一种尺寸形态，不再兼任开关）；空面板的三张启动卡整体删除，没有标签时面板直接不渲染，打开入口只留顶栏。关掉最后一个标签仍然等于关掉整块面板。

**工作区文件页（[WorkspaceFilesPane.vue](../apps/ui/src/components/pane/WorkspaceFilesPane.vue)）**：右侧文件列新增工具条——新建、刷新；目录行悬停出现 `+`，可指定在该目录里创建。新建是二级流程：先选「新建文件… / 新建文件夹…」，再填名称（Enter 创建 / Esc 取消），冲突或非法名称在本页内显示人话错误。预览头新增「复制路径」，复制的是工作区相对路径。创建不走引擎的 `experimental/fs/write`（它只能写文件、不能建目录），改为主进程 `wancode:fs:create`：目标必须落在给定工作区内、拒绝 `..` 穿越与已存在项、`writeFile` 用 `wx`、目录用非递归 `mkdir`。

**新建会话（[NewSessionDialog.vue](../apps/ui/src/components/NewSessionDialog.vue)）**：目录输入框旁加「选择…」，复用 `pickPaths("directory")`；提交前用主进程 `wancode:fs:probe` 做只读 stat 预检。这条不是多余的——实测引擎会**接受**不存在目录的 `POST /api/session`，随后 permission/form/skill 才 404，留下一个永远用不了的半截会话；预检把它挡在创建之前。

**错误收敛（[api/errors.ts](../apps/ui/src/api/errors.ts)）**：新增 `friendlyError`，引擎原文（URL、HTTP 状态、JSON tag）只进 debug 日志，界面按 400/401/403/404/409/5xx/网络错误显示一句人话；新建会话、会话列表/发送、文件页都改走它。同时把 `selectSession` 的权限/表单/图片 Job 拉取改成 `Promise.allSettled`：消息是时间线的真相，附属状态单个 404 不能让整次会话选中失败。实测一个已删除会话触发的 `session.deleted` 刷新不再产生控制台 404。

**验收**：

- `vue-tsc --noEmit` 零错误；`vite build` 通过，CSS 510.34kB / gzip 62.22kB，主 JS 2997.61kB / gzip 951.05kB（较上一轮 +约 14KB 原始量）。
- 新增 `e2e-v18-details.mjs`，24 项断言全绿，`errors: []`、`badResponses: []`、`failures: []`：菜单级联与悬停换组、菜单键盘与焦点回归、编辑全选作用在输入框、`+` 二级浮层与专家切换、权限浮层贴着左侧 chip、面板布局键位置与启动卡移除、`+` 菜单重复新建（两个文件页 + 两个终端，PTY 数 = 2）、整屏/分栏切换、关终端标签后 PTY 归零、新建文件夹/目录内新建文件并自动展开预览、同名冲突人话提示、刷新真实发请求、复制相对路径进剪贴板、新建会话目录选择与错误文案收敛。
- 复跑 [e2e-v12-composer.mjs](../apps/desktop/scripts/e2e-v12-composer.mjs)（已按新选择器更新）通过、`errors: []`；`e2e-v13-terminal.mjs` 通过、`errors: []`；`e2e-v15-glass.mjs` 通过、`errors: []`、`failures: []`；`e2e-v16-sidebar.mjs` 28 项通过、`errors: []`。
- 桌面 `npm run verify`：契约 142 接口 / 532 模型无破坏性漂移，关键路径 5/5。
- 截图：[级联主菜单](v18-01-menu.png)、[输入框二级浮层](v18-02-plus.png)、[多实例标签与面板布局键](v18-03-tabs.png)、[新建文件夹确认](v18-04-files-create.png)、[权限浮层左对齐](v18-05-permission.png)。结果 JSON 为 `spike/v18-details-result.json`。

**已知限制**：标签还不支持拖拽排序；同类型实例的标题只按序号区分，不能单独改名；文件页的多个实例各自拉取与缓存，暂不共享展开状态；目录预检是 stat 语义，权限不足的目录仍可能在引擎侧失败；纯 Vite 开发态没有壳桥，新建/选择目录退回 `fs/list` 判定；仍未做代码签名。

#### 第 19 轮：思考档位跟随厂商与模型（2026-11-21）

**问题**：滑杆写死「简单 / 中度 / 深度」三档，[Composer.vue](../apps/ui/src/components/Composer.vue) 再把三档硬映射到当前模型 variants 的首 / 中 / 末。引擎真实目录里同一批模型就有 2～6 档，三档 UI 既丢信息，也把不同服务商的语义压扁成同一套标签。

**改动**：

- 新增 [effort.ts](../apps/ui/src/composables/effort.ts)：`buildEffortOptions()` 直接从 `ModelVariant[]` 生成档位；已知 id（none / minimal / low / medium / high / xhigh / max / thinking）翻成中文，未知 id 原样保留；`settings.thinking.budgetTokens` 判定为预算型（Anthropic 一类），high / max 的描述改为思考预算。`nearestEffortIndex / nearestEffortId` 按 `none < minimal < low < medium < high < xhigh < max` 的语义距离把偏好迁移到新模型，等距时偏向更高一档；旧 `localStorage.wancode.thinking` 在首次读取时迁成 `wancode.effort`。
- [ReasoningEffortSlider.vue](../apps/ui/src/components/ReasoningEffortSlider.vue) 不再内置标签，改收 `options`；刻度、停靠标签、`aria-valuemax`、End 键与吸附上限全部跟随档数，色调只按相对位置分低 / 中 / 高三段。
- [Composer.vue](../apps/ui/src/components/Composer.vue) 的 chip 直接显示当前 variant 的真实标签；换模型时按语义就近选档，不再取首 / 中 / 末。没有修改引擎 API 或 prompt 契约。

**实测目录**（本机 11 个模型，6 个带 variants）：DeepSeek V4.1 Flash 3 档 `low/high/max`；Flint 40B、Beam 5 档 `low…max`；Tidepool Alpha 6 档 `minimal…max`；Nemotron 3.5 Super 6 档 `none…xhigh`；Hy4 Flash 2 档 `none/high`。上游协议还会产出 7 档（`none/minimal/low/medium/high/xhigh/max`）与预算型 `high/max`，UI 均按模型实际数组渲染。

**验收**：

- `vue-tsc --noEmit` 零错误；`vite build` 通过，CSS 516.72kB / gzip 63.28kB，主 JS 3016.83kB / gzip 957.46kB。
- `e2e-v15-glass.mjs` 通过，`errors: []`、`failures: []`：DeepSeek 3 档时 End 与拖动都到 `aria-valuenow=2`，stops 与 `/api/model` 返回的 variants 完全一致，读回 `variant=max`；切到 6 档模型后 `aria-valuemax=5`，标签为「极简 / 低 / 中 / 高 / 超高 / 最高」，End 读回 `variant=max`。截图 [3 档](v15-02-effort-desktop.png)、[6 档](v15-05-effort-six-stop.png)。
- `e2e-v12-composer.mjs` 复跑通过，`errors: []`：档位选项为「低 / 高 / 最高」，chip 从「高」换到「最高」，会话读回 `variant=max`。

#### 第 20 轮：思考区重做，去掉编出来的阶段（2026-11-21）

**问题**：第 17～19 轮把思考区做成了一张卡片：标题「正在思考 / 已思考 Ns」+「点击收起」副标题 + 右上角 `5/5` 计数 + 底部进度条，正文是「理解需求 / 推演思路 / 调用工具 / 执行验证 / 组织回答」五个阶段。这五个名字是前端拼出来的，跟引擎事件没有一一对应关系——同一轮里「执行验证」可能永远不发生，却照样占一格；`5/5` 也只是把五个格子点亮到满，与真实进度无关。整张卡片比助手回答本身还抢眼。

**参考**：DeepSeek 的「深度思考」只做一件事——把模型真实的推理链原文放进一个可折叠区；Claude 的「Thought for 8s」收起时就是一行小字，展开才是思考摘要；Codex 的「Worked for 12s」同样是一行。三家的共同点是**收起时不占版面、展开时只有真实内容**。

**改动**：

- [ThinkingProcess.vue](../apps/ui/src/components/ThinkingProcess.vue) 整个重写：收起态是一行 `[图标] 思考中 / 已思考 [耗时] [折叠箭头]`，无卡片、无描边、无渐变、无 `5/5`、无进度条；运行中是 accent 色的旋转弧，完成后换成对勾。展开用 `grid-template-rows: 0fr → 1fr` 过渡，收起后正文高度归零并加 `inert`，既不占位也不可聚焦。
- 正文只放**模型真实的推理原文**（走 [MarkdownView.vue](../apps/ui/src/components/MarkdownView.vue) 渲染），左侧一条竖线与标题图标对齐，文字与「思考中」左边缘对齐——这条对齐由 e2e 实测像素断言守住。工具调用不再进面板：时间线里本来就有信息更全的工具卡片，重复列一遍只是噪音。
- 还没有推理时，正文给一行真实状态：优先显示最近一次真实动作（`执行命令 · npm --prefix apps/ui run typecheck`），没有动作才显示「等待模型响应…」。任何情况下都不再出现编出来的阶段名。
- [ChatTimeline.vue](../apps/ui/src/components/ChatTimeline.vue) 删掉 `thinkingSteps` 这套五阶段模型及其 `lastReasoningLine` / `toolDetail` 推导，面板改为直接吃真实推理块与工具块。**本轮没有任何推理时面板整体消失**，不留一行空壳——模型直接回答的场景不该凭空多一个「已思考 0s」。
- 新增 [tools.ts](../apps/ui/src/components/tools.ts)：工具中文名与「这一行动作的目标」（路径 / 命令 / 搜索模式）的提取口径收到一处，[ToolCallCard.vue](../apps/ui/src/components/ToolCallCard.vue) 与思考区共用，不再各抄一份 `TOOL_LABELS`。`thinking.ts` 的类型也从「阶段」改成「活动」。
- 没有修改引擎 API、事件契约与 `session.*` 流事件。

**验收**：

- `vue-tsc --noEmit` 只剩 `leibox/galaxy-effort-slider` 两处**本轮之前就存在**的既有报错（第三方组件的 `MotionController` 导出与 `stage` 可空），本轮新增代码零错误；`vite build` 通过，CSS 514.13kB / gzip 62.70kB，主 JS 3002.85kB / gzip 952.45kB（较上一轮略小）。
- 新增 `e2e-v20-thinking.mjs`，21 项断言全绿，`errors: []`、`failures: []`：面板出现、标题与耗时、等待文案真实、五阶段与 `5/5` 与进度条全部为 0 命中、推理原文透出、正文与标题左对齐（实测 469px = 469px）、手动收起高度归零、完成后自动收起且标题变「已思考」、完成后可再展开回看、浅色主题可读、无推理时面板不出现、旧类名零残留。
- 旧的 `e2e-v19-thinking.mjs` 断言的是五阶段与粒子画布，早已与实现脱节，本轮随重做一并删除，由 v20 取代。
- 截图：[等待响应](v20-01-thinking-waiting.png)、[运行中](v20-02-thinking-running.png)、[收起](v20-03-thinking-collapsed.png)、[完成](v20-04-thinking-done.png)、[重新展开](v20-05-thinking-reopened.png)、[浅色主题](v20-06-thinking-light.png)。结果 JSON 为 `spike/v20-thinking-result.json`。

---

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| v2 实验性接口漂移 | 只用非 experimental 的 `/api/*`；adapter 层隔离；升级前跑 openapi diff |
| CLI 体积与分发 | 用 `@opencode/cli-windows-x64` 平台包固定 2.3.2；安装包内置，不做运行时下载 |
| Windows SmartScreen/杀软误报 | 有证书再签名；文档标注；不做可疑的自动下载 |
| 生产环境 CORS/`file://` | dev 用 Vite proxy；生产按 §4 的两种方案之一（M2 定） |
| 托管依赖（模型目录/官方认证服务） | 默认 BYO Key + 本地 Ollama；离线路径在 M0 实测并写入文档 |
| PTY/终端 Windows 兼容性 | 二期做，先用 v1 的 bash 工具卡片满足日常 |
| 品牌合规 | MIT 声明 + 不用上游 logo；"WanCode" 名称已查 npm（`wancode`、`wancode-cli` 均未占用），域名/商标仍需自查 |

---

## 10. 待拍板

| # | 事项 | 选项 | 我的建议 |
|---|---|---|---|
| 1 | 桌面壳 | Electron / Tauri 2 / 先纯 Web | **Electron**（全 JS、官方同款、打包成熟） |
| 2 | M0 是否先纯 Web 验证 | 是 / 否 | **是**，省掉壳的干扰，1 天出结论 |
| 3 | 首发是否带 PTY 终端 | 带 / 二期 | **二期** |
| 4 | 默认 provider 引导 | Ollama 置顶 / 云模型置顶 / 不预置 | **Ollama 置顶**（贴合本地优先） |

### M3 追加决策（2026-11-19 已拍板）

| # | 事项 | 结论 |
|---|---|---|
| 5 | 图标风格 | 代码符号组合（提示符尖角 + W + 光标），48px 以下自动切简化版 |
| 6 | 会话数据 | 隔离到 `%LOCALAPPDATA%\WanCode\engine`，保留一行开关回到共用 |
| 7 | 自动更新 | 本里程碑不做；`electron-updater` 待有发布源时再接（届时需切 nsis 更新通道） |

---

## 11. 参考

- 上游快照：`research/opencode/`（`anomalyco/opencode@d33b578`）
- 契约：`research/opencode/packages/protocol/openapi.json`
- 内嵌 host：`research/opencode/packages/sdk/src/internal/host.ts`
- 客户端说明：`research/opencode/packages/client/README.md`
- serve 实现：`research/opencode/packages/cli/src/commands/handlers/serve.ts`
- 官方桌面打包参考：`research/opencode/packages/desktop/README.md`
- 事件流设计：`research/opencode/specs/v2/event-stream-architecture.md`
- 官方文档：https://opencode.ai/docs/sdk/ 、https://opencode.ai/docs/server/
