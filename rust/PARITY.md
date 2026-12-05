# Rust 版与 Electron 版功能对照

对照基准：

| | Electron 版 | Rust 版 |
| --- | --- | --- |
| 代码 | `apps/desktop`（主进程）+ `apps/ui`（渲染层） | `rust/`（Tauri 2 + Vue 3） |
| 版本 | 0.6.1 | 0.7.0 |
| 界面 | `apps/ui/src` | `rust/ui/src` |

表格里的路径都相对于各自代码根。状态一栏：**齐** = 功能等价，**半** = 有但不如 Electron 完整，
**缺** = 没有对应实现。

## 一句话结论

- **后端接口 100% 覆盖**：Electron `api/client.ts` 用到的每一个 `/api/*` 端点，Rust 侧都有对应实现，
  而且全部走 Rust 进程内的 HTTP 客户端（Tauri WebView 有 CORS 限制，页面自己发不了请求）。
- **界面主体已齐**：会话、时间线、输入框、权限弹窗、表单、文件面板、改动文件面板、终端、设置、集成、更新，
  都能用。
- **剩下的差距集中在「细节」**：主菜单「帮助」组少一项「第三方声明」，文件面板少「折叠全部」和根级新建，
  工具调用卡片只有原始工具名和输出；「开发者工具」在 Tauri 上做不成开关（Windows 不支持关闭）。
  按用户影响排序的清单见文末。

## 架构差异

这一条决定了后面所有差异的形状，先看这个。

| 事项 | Electron | Rust |
| --- | --- | --- |
| 通信 | 渲染层 `window.api` → IPC → 主进程 | 渲染层 `invoke('命令名')` → Tauri command |
| 引擎调用 | 主进程里用 Node `fetch` 打引擎 | Rust 里用 `reqwest` 打引擎（`wancode-opencode`） |
| 剪贴板 / 文件夹 / 外部链接 | 主进程 `ipcMain.handle` | Tauri command（`write_clipboard_text` 等） |
| 设置存储 | `localStorage` | Rust 侧 JSON 设置文件（`get_settings` / `save_settings`） |
| 事件推送 | 主进程 `webContents.send` | Rust 里 SSE（`wancode-opencode/src/sse.rs`）→ `emit` |

Rust 侧所有引擎 HTTP 都发生在 Rust 进程里，WebView 只负责画界面。

## 后端接口对照（全部覆盖）

| Electron 端点（`apps/ui/src/api/client.ts`） | Rust 实现 |
| --- | --- |
| `GET /api/info` | `server_info` |
| `GET /api/model` / `GET /api/model/default` | `list_models` / `default_model` |
| `GET /api/agent` | `list_agents` |
| `GET /api/skill` | `list_skills` |
| `GET /api/integration` | `list_integrations` |
| `POST /api/integration/{id}/connect/key` | `connect_integration_key` |
| `POST /api/location/reload` | `reload_location` |
| `GET/POST /api/session` | `list_sessions` / `new_session` |
| `GET/PATCH/DELETE /api/session/{id}` | `get_session` / `update_session` / `delete_session` |
| `GET /api/session/{id}/message` | `get_messages` |
| `POST /api/session/{id}/prompt` | `send_prompt` |
| `POST /api/session/{id}/interrupt` | `interrupt_session` |
| `POST /api/session/{id}/model` / `/agent` | `set_session_model` / `set_session_agent` |
| `PATCH /api/session/{id}/permission` | `set_session_permissions` |
| `POST /api/session/{id}/permission/{rid}/reply` | `reply_permission` |
| `GET /api/session/{id}/form` | `list_forms` |
| `POST /api/session/{id}/form/{fid}/reply` / `DELETE .../{fid}` | `reply_form` / `cancel_form` |
| `GET /api/session/{id}/diff` | `get_diffs` |
| `GET /api/experimental/job` | `list_jobs` |
| `GET /api/config/shell` | `list_shells` |
| `GET/POST /api/pty…` | `pty_list` / `pty_create` / `pty_open` / `pty_write` / `pty_resize` / `pty_close` |
| `GET /api/fs/list` / `find` / `read/{path}` | `list_files` / `find_files` / `read_file` |
| `GET /api/event`（SSE） | Rust 内部 SSE 订阅，前端靠 `emit` 收事件 |

## Tauri 命令清单（64 个）

| 分组 | 命令 |
| --- | --- |
| 引擎生命周期 | `engine_start` `engine_stop` `engine_status` `server_info` |
| 会话 | `new_session` `list_sessions` `get_session` `update_session` `set_session_permissions` `delete_session` `get_messages` `send_prompt` `interrupt_session` |
| 模型 / agent | `list_models` `default_model` `set_session_model` `list_agents` `set_session_agent` |
| 权限 / 表单 | `list_permissions` `reply_permission` `list_forms` `reply_form` `cancel_form` |
| 技能 / 集成 | `list_skills` `list_integrations` `connect_integration_key` |
| 工作区配置 | `reload_location` `list_jobs` |
| 文件 | `pick_paths` `list_files` `find_files` `read_file` `stat_entries` `create_entry` `reveal_entry` `get_diffs` |
| 终端 | `list_shells` `pty_list` `pty_create` `pty_open` `pty_write` `pty_resize` `pty_close` |
| 设置 / 工作区 | `get_settings` `save_settings` `read_engine_config` `write_engine_config` `pick_workspace` `list_workspaces` `add_workspace` `remove_workspace` `rename_workspace` `set_workspace_pinned` `default_workspace` `set_default_workspace` |
| 系统 | `open_folder` `open_external` `read_clipboard_text` `write_clipboard_text` `app_paths` `legal_text` `set_window_transparency` |
| 更新 | `list_releases` `probe_update_endpoints` |

## 功能对照表

### 主界面

| 功能 | Electron | Rust | 状态 |
| --- | --- | --- | --- |
| 主菜单（文件/编辑/查看/窗口/帮助） | `components/AppMenu.vue:62` | `components/AppMenu.vue:152` | **齐**（Rust 多一个「窗口」组、缩放、剪贴板兜底） |
| 帮助：第三方声明、OpenCode 许可 | `components/AppMenu.vue:101`、`components/AboutDialog.vue:80` | `components/LegalViewer.vue:1`、`components/SettingsPage.vue:726` | **半**（两个查看器都在设置页「关于」分区里，主菜单「帮助」组还没挂这两个入口） |
| 关于：引擎版本、运行时、数据目录 | `components/AboutDialog.vue:72` | `components/SettingsPage.vue:684`、`src-tauri/src/lib.rs:1350` | **齐**（Rust 在设置页「关于」分区里列出：应用版本、引擎版本、桌面运行时、会话数据目录、设置目录，路径可一键复制。读不到后端数据时显示「读取失败」并给「重新读取」，不会拿「共用引擎模式」这种猜测糊弄用户） |
| 快捷键 Ctrl+1/2/3、面板聚焦 | `App.vue:118`、`panes/registry.ts:42` | `App.vue:140`、`composables/panels.ts:317` | **齐**（Rust 另有 Ctrl+Alt+E / Ctrl+Shift+J 两个面板快捷键） |
| 视图历史（后退/前进） | `stores/history.ts:16`、`components/TitleBar.vue:78` | `composables/history.ts:1`、`components/TitleBar.vue:104`、`App.vue:111` | **齐**（历史栈 + Alt+← / Alt+→ 快捷键 + 标题栏上一后退/前进两个按钮，按钮随栈空自动禁用） |
| 侧边栏折叠状态记忆 | `App.vue:38` | `App.vue:20` | **齐**（Rust 记在 localStorage，重启后保持；只作用在工作区页，设置页侧栏固定展开） |
| 启动画面与启动失败提示 | `App.vue:144`、`App.vue:206` | `components/BootScreen.vue:1`、`App.vue:44` | **齐**（Rust 把 Electron 的两段都补上了：引擎在起来的路上先给一块 splash「正在准备本地服务…」，引擎彻底起不来时整块内容区换成「暂时连不上本地服务」，带「重试」和「打开引擎设置」两个按钮；设置页永远不被挡住 —— 引擎起不来的时候那里正是要改的地方） |
| 标题栏显示会话标题 + 会话菜单 | `components/TitleBar.vue:109`、`components/SessionMenu.vue:21` | `components/TitleBar.vue:163` | **齐**（Rust 的 ⋯ 菜单贴在会话标题右边，菜单项是「复制工作区路径 / 在资源管理器中打开 / 刷新目录 / 关闭当前会话」；「刷新目录」走 `composables/panels.ts` 的 `requestRefresh('files')`，文件树那边接了刷新逻辑，展开状态保留） |
| 侧边栏工作区分组 + 全局/分组两级置顶 | `components/AppSidebar.vue:105`、`stores/sessions.ts:272` | `composables/sessions.ts:34`、`components/SideBar.vue:353` | **齐**（Rust 同样按会话目录分组，两级置顶写进同一套 metadata，与 Electron 的会话互通） |
| 批量置顶 | `components/AppSidebar.vue:577` | `components/SideBar.vue:219` | **齐**（全局置顶 / 区内置顶 / 归档 / 删除） |
| 工作区分组悬停预览 | `components/AppSidebar.vue:421` | `components/SideBar.vue:159` | **齐**（停在分组标题上 420ms 弹卡片：名字、会话数、目录路径；菜单打开时不弹，滚动即收） |
| 删除前确认 | `components/AppSidebar.vue:640` | `components/ConfirmDialog.vue:1`、`components/SideBar.vue:367` | **齐**（Rust 打开时焦点落在「取消」，比 Electron 更保守一点） |
| 新建会话弹窗（目录/标题/模型） | `components/NewSessionDialog.vue:17` | `components/NewSessionDialog.vue:1` | **齐**（Rust 同样是目录 + 标题 + 模型三选，提交前先探一次目录，不存在的目录不会建成半截会话） |
| 会话重命名/归档/恢复/关闭 | `components/AppSidebar.vue:311` | `components/SideBar.vue:94` | **齐** |
| 首页按文件夹分组显示最近项目 | `components/ProjectFolders.vue:32` | `components/HomePage.vue:94` | **齐**（Rust 是原生卡片列表，Electron 是玻璃拟态文件夹；分组逻辑一样：一个目录一张卡，卡里是该目录最近的会话） |
| 本地模型指南（Ollama / LM Studio / vLLM） | `components/LocalModelGuide.vue:1` | `components/LocalModelGuide.vue:1` | **齐**（Rust 写在首页底部：接了几个本地模型、默认用哪个；没接上就给三个本地服务的启动指引，并提示还有内置免费模型可用。默认模型的选择也跟着本地优先：引擎默认 → 本地 provider → 内置网关 → 目录首个可用项，见 `composables/models.ts:120`） |

### 设置

| 功能 | Electron | Rust | 状态 |
| --- | --- | --- | --- |
| 默认模型 | `components/SettingsView.vue:15` | `components/GlobalSettings.vue:1` | **齐**（Rust 写引擎自己的 `opencode.json`，引擎监听文件，改完即时生效） |
| 全局权限预设（跟随/命令/写入） | `components/SettingsView.vue:83` | `components/GlobalSettings.vue:1` | **齐**（同样落 `opencode.json`；会话级规则仍然优先） |
| 回答语言 | `components/SettingsView.vue:91` | `components/GlobalSettings.vue:1` | **齐**（写进引擎的全局指令 `AGENTS.md`，只动 WanCode 托管块，用户自己写的段落保留） |
| 服务商 API Key | `components/SettingsView.vue:100` | `components/IntegrationsDialog.vue:20` | **齐** |
| 引擎状态 / CLI 路径 / 重启 | — | `components/SettingsPage.vue:468` | **齐**（Rust 独有） |
| 应用内更新（更新日志 / 镜像源 / 下载重启） | — | `composables/update.ts:109` | **齐**（Rust 独有） |

### 会话界面

| 功能 | Electron | Rust | 状态 |
| --- | --- | --- | --- |
| 输入框：模型 / 变体 / agent / 技能 / 附件 | `components/Composer.vue:78` | `components/Composer.vue:128` | **齐** |
| 输入框：思考强度（推理档位） | `components/ReasoningEffortSlider.vue:1`、`composables/effort.ts:69` | `components/EffortSlider.vue:1`、`composables/effort.ts:171` | **齐**（两边都按当前模型的真实档位表生成选项；Rust 把它收敛成「简单 / 中度 / 深度」三档，每一档落到模型自己的 variant 上，只有一档的模型就只显示一档） |
| 输入框：任务模式（build / plan） | `components/Composer.vue:578` | `components/Composer.vue:229` | **齐**（Rust 的「执行模式」胶囊就是 agent 切换） |
| 输入框：会话级权限预设 | `components/Composer.vue:283` | `components/Composer.vue:349` | **齐**（Rust 还能在建会话前先选，创建时带上） |
| 输入框：弹层方向键选择 | `components/Composer.vue:254` | `components/Composer.vue:160` | **齐**（Rust 的附件 / 权限 / 执行模式 / 模型浮层都能用上下键走，Esc 收起后焦点回到输入框） |
| 输入框：上下文占用百分比与费用 | `components/Composer.vue:394` | `components/Composer.vue:362` | **齐**（Rust 多了百分比和格式化费用） |
| 输入框随内容长高 | `components/Composer.vue:376` | `components/Composer.vue:114` | **齐**（两边的输入框都会跟着内容长高：先把高度归零再量 `scrollHeight`，所以删字也会缩回去，不会只涨不落；Rust 封顶 180px，与自己的 `.input` max-height 对齐，再长就在框里自己滚，不把整张输入卡顶开） |
| 还没建会话就能发送 | `components/Composer.vue:349` | `composables/engine.ts:391` | **齐**（Rust 自动建会话） |
| 权限确认 | `components/PermissionDialog.vue:23` | `components/PermissionPrompt.vue:21` | **齐**（Electron 是模态框，Rust 是内联卡片） |
| 参数表单 | `components/FormDialog.vue:13` | `components/FormDialog.vue:21` | **齐**（Rust 多了条件显示、下拉选项、长度/数字校验、取消） |
| 工具调用卡片 | `components/ToolCallCard.vue:52` | `components/ToolCallCard.vue:20` | **半**（Rust 的卡片目前只给原始工具名和输出，还缺 Electron 那样的中文标签与「入参」JSON 展开；数据已经通到位 —— `composables/engine.ts` 的消息对象带 `toolInput`（SSE 的 `session.tool.input.ended` 与历史回放都填），中文标签工具在 `composables/tool-labels.ts:1`，就等卡片那边把 `toolInput` 声明成 prop 并接上。**注意**：prop 不声明就往上传，Vue 会把对象当未知属性落到根元素上，页面上直接显示 `[object Object]`） |
| 思考过程（折叠 / 时长 / 实时状态） | `components/ThinkingProcess.vue:26` | `components/CardMessage.vue:28`、`components/Timeline.vue:28` | **齐**（Rust 默认折叠并给两行预览；时长取引擎给的分段时间，历史回放也算得准；还在思考时时长一秒一秒地长，实时状态行报这一轮最近的动作，动作名是中文的、后面跟这一行具体干了什么，例如「读取文件 · D:\WanYe\WanCode\rust\PARITY.md」，标签表在 `composables/tool-labels.ts:1`） |
| 本轮失败 / 已中断提示 | `components/ChatTimeline.vue:19` | `composables/engine.ts:220`、`components/Timeline.vue:57` | **齐**（Rust 实时推送与历史回放都给，失败时还带上引擎给的原因） |
| 图片生成任务状态 | `components/ChatTimeline.vue:485` | `components/Timeline.vue:63` | **齐** |
| 自动滚动 / 中文输入法回车 | `components/ChatTimeline.vue:282` | `components/Timeline.vue:14` | **齐** |

### 错误处理

| 功能 | Electron | Rust | 状态 |
| --- | --- | --- | --- |
| 报错文案收敛成一句人话 | `api/errors.ts:12` | `composables/errors.ts:1` | **齐**（状态码与连不上服务这两档和 Electron 一一对应：400 / 401 / 403 / 404 / 409 / 5xx 各一句，认得出网络错误的说「连接本地服务失败，请确认 WanCode 正在运行」，其余收敛成兜底的「操作未完成，请重试」；原始细节只留在控制台的 debug 输出里，界面上不留开发者痕迹。Rust 侧 28 处错误提示全部走了这一层，用户看不到 `HTTP status client error (404 Not Found) for url (http://127.0.0.1:4096/api/session/x)` 这种带 URL 和端口号的英文堆栈。**Rust 多一条**：后端自己写的中文原样保留 —— Rust 后端有一批刻意写给人看的中文错误（「当前是共用引擎模式，配置由你自己的 opencode 管理，WanCode 不改写它」「无法打开剪贴板」等），没有这条就会被兜底文案吃掉） |
| 新建文件失败的原因分类 | `api/errors.ts:29`（`CREATE_REASON_TEXT`） | `composables/files.ts:291`（`REASON_TEXT`） | **齐**（名字非法 / 类型不认识 / 目录没了 / 同名 / 越界 / 权限不够，各给一句人话，不是一句「创建失败」了事。Rust 把 Electron 分开的「名字为空」和「名字带分隔符」并成了一句，少一个分支但意思不缺） |

### 侧边面板

| 功能 | Electron | Rust | 状态 |
| --- | --- | --- | --- |
| 面板多开、编号标签、分屏、全屏 | `components/SidePanel.vue:22`、`stores/panels.ts:99` | `components/SidePanel.vue:1`、`composables/panels.ts:1` | **齐**（Rust 的标签是实例：终端 1 / 终端 2，重复时标题自动带序号） |
| 标题栏面板按钮 / 新建面板菜单 | `components/TopActions.vue:48` | `components/TitleBar.vue:253` | **齐**（Rust 在标题栏右簇排了面板功能键：图标 + 快捷键提示，点一下聚焦/收合，高亮跟着当前面板走；旁边一个「+」弹新建面板菜单，每次点击都新开一个实例） |
| 改动文件面板（Ctrl Alt D） | `components/pane/DiffPane.vue:25`、`panes/registry.ts:53` | `components/DiffPane.vue:1`、`composables/panels.ts:71` | **齐**（Rust 把「改动文件」做成了独立面板：面板清单里多一种类型，标题栏自动多一个功能键，Ctrl Alt D 也能开；面板里按新增/删除/修改分色列出改动文件与增删行，选中文件下方展开逐行着色的补丁） |
| 文件面板：树 / 搜索 / 预览 / 改动 | `components/pane/WorkspaceFilesPane.vue:276`、`components/pane/DiffPane.vue:24` | `components/FilesPane.vue:86` | **齐**（Rust 的树行尾还多一列大小与修改时间，见下一行） |
| 文件面板：新建文件/目录、复制相对路径、在资源管理器中显示、右键菜单、行尾「＋」 | `components/pane/WorkspaceFilesPane.vue:398`、`components/pane/WorkspaceFilesPane.vue:816` | `components/FileTreeNode.vue:1`、`composables/files.ts:156`、`src-tauri/src/lib.rs:594` | **齐**（Rust 把右键菜单做在文件树的每一行上：目录节点给「新建文件… / 新建文件夹…」，所有条目给「复制相对路径 / 在资源管理器中显示」；目录行悬停还会露出一个「＋」按钮，点它弹同一个新建菜单；后端 `create_entry` 拒绝越界路径、绝不覆盖同名文件，`reveal_entry` 用 Explorer 的 `/select` 定位并选中） |
| 文件树行尾：大小 / 修改时间 | `components/pane/WorkspaceFilesPane.vue:144` | `components/FileTreeNode.vue:15`、`composables/files.ts:61`、`src-tauri/src/lib.rs:555` | **齐**（引擎的 `/api/fs/list` 只回路径和类型，没有大小与时间，所以 Rust 侧补了一条 `stat_entries` 批量 stat：一次最多 500 条，越界与已删除的条目跳过；目录只显示时间，文件显示「大小 · 时间」，悬停提示给完整路径与完整时间） |
| 文件树键盘导航（上下左右 / Home / End / 回车 / 右键菜单） | `components/pane/WorkspaceFilesPane.vue:398` | `components/FileTreeNode.vue:1`、`composables/files.ts:1` | **齐**（Rust 的树是一个真 roving tabindex 的列表：↑/↓ 走可见行，Home/End 跳首尾，→ 展开目录或走进第一个子节点，← 收起目录或回到父目录，Enter/空格打开预览，ContextMenu 或 Shift+F10 弹同一个右键菜单，菜单开了就把焦点放进第一项；焦点用 `focusedPath` 这个响应式状态记，不由 DOM 反查，所以折叠、刷新、换目录之后焦点都还在原来的那条路径上） |
| 终端（PTY、选 shell、重启、状态） | `components/pane/TerminalPane.vue:137` | `components/TerminalPane.vue:86` | **齐** |
| 右侧信息面板（会话详情） | — | `components/InspectorPanel.vue:1` | **齐**（Rust 侧多出来的一栏：引擎状态、消息数、会话 ID，当前会话的模型/Agent/权限/上下文占用与花费，工作目录路径可复制可打开；没开会话时给空态提示） |
| 侧边栏宽度可拖动 | `components/PanelResizer.vue`（弹簧动画） | `components/PanelResizer.vue` | **齐**（Rust 版是拖拽 + 夹取 + 记忆，没有弹簧动画） |

### 不是差距

- `apps/ui/src/components/ExecutionLog.vue` 在两边都没有任何地方引用，是死代码，不算缺失功能。
- Electron 的面板清单里有第四种「内置浏览器」（`panes/registry.ts:71`，快捷键 Ctrl+T），但它**没有组件**：
  `openablePanes` 会把没有 `component` 的条目滤掉，所以这个快捷键在 Electron 里按了也没反应。
  Rust 侧的面板清单只有「工作区文件 / 改动文件 / 终端」三种，可打开条件（文件与终端要工作区目录、
  改动文件要会话）与 Electron 逐条一致，不是缺口。
- `rust/ui/src/components/HelloWorld.vue`（Vite 脚手架自带的示例页）和它引用的
  `src/assets/` 三个素材同样是死代码，已经删掉。
- pinned OpenCode CLI 放在仓库根的 `spike/node_modules/`（不入库）；`rust/spike/` 下的探针脚本
  用完即删，契约已经并进 `wancode-opencode`。

## 差距清单（按用户影响排序）

1. **主菜单「帮助」组的「第三方声明」**：查看器已经做好（`components/LegalViewer.vue:1`），
   设置页「关于」分区里能看，但主菜单里没有直达入口。
2. **文件面板少两个高频交互**：Electron 那边有「折叠全部」按钮和根级新建入口，Rust 侧还没有。
   （键盘上下左右走文件树这条已经补上了，见上表。）
3. **工具调用卡片只有原始工具名和输出**：Electron 会把工具名翻成中文标签，并把工具入参
   展开成 JSON 一起显示；Rust 侧卡片上还只有原始工具名和输出，入参看不到。
   （思考卡片的实时状态行已经是中文了 ——「读取文件 · D:\…\PARITY.md」这样，
   缺的只是卡片本身。）
4. **「开发者工具」做不成开关**：Electron 的「查看」菜单里能开能关；Tauri 的 `close_devtools`
   在 Windows 上不支持（tauri 2.13 `src/webview/mod.rs:2420`），所以 Rust 侧不做这个开关
   —— 要开只能在 debug 构建里用。

## Rust 版已经更强的地方

这些不是差距，是要保住的优势：

- 本轮失败会把引擎给的原因带出来（`composables/engine.ts:220`），Electron 只给一句固定文案。
- 会话按工作区分组，两级置顶写进与 Electron 同一套 metadata（`composables/sessions.ts:34`），
  两个应用的置顶状态互相认。
- 打开别的目录的会话时会把工作区一起切过去（`composables/sessions.ts:182`），文件面板跟着会话走，
  不会聊着 A 项目、看着 B 项目的文件。
- 删会话前有确认框，打开时焦点落在「取消」（`components/ConfirmDialog.vue:1`）。
- 应用内自动更新：更新日志、镜像源探测、下载与重启（`composables/update.ts:109`）。
- 输入框里显示上下文占用百分比与费用（`components/Composer.vue:362`）。
- 会话列表按 100 条分页拉取（`composables/engine.ts:306`），首页不至于一次拉爆。
- 首次发送自动建会话，并把建会话前选的模型与权限带上（`composables/engine.ts:391`）。
- 参数表单更完整：条件显示、选项下拉、长度/数字/正则校验、可取消（`components/FormDialog.vue:21`）。
- 新建会话前先探目录（`components/NewSessionDialog.vue:78`）：引擎对不存在的目录照样返回 200 建出会话，
  事后权限、表单、技能才一个个 404；Rust 提交前先 `fs/list` 探一次，直接把这种情况挡在门外。
- 引擎生命周期可见：状态、CLI 路径、重启（`components/SettingsPage.vue:468`）。
- 「关于」分区把会话数据目录、设置目录直接摆在明面上，点一下就复制到剪贴板
  （`components/SettingsPage.vue:684`）；Electron 的对话框只给会话数据目录，没有设置目录，也没有复制按钮。
- 读不到后端就说读不到：「关于」分区里 `app_paths` 失败时显示「读取失败」并给「重新读取」，
  不会顺嘴断言用户处在「共用引擎模式」（`components/SettingsPage.vue:315`）——
  读失败和「用户环境是哪种」是两件事，不能混为一谈。
- 右侧常驻一栏会话详情：引擎状态、消息数、会话 ID、模型/Agent/权限/上下文占用/花费、
  工作目录（可复制、可在资源管理器里打开），不用点进哪个面板才看得到
  （`components/InspectorPanel.vue:1`）；Electron 版没有这一栏。
- 工作区列表、名称、置顶记在 Rust 侧的设置文件里，不是 localStorage（`composables/workspaces.ts:16`）。
- 全局配置写坏了不覆盖：引擎的 `opencode.json` 解析不了时，Rust 只提示文件路径让用户自己修，
  不会把文件冲掉 —— 用户的密钥和 MCP 配置都在那里面（`crates/wancode-core/src/engine_config.rs:301`）。
- 全局设置写在哪一目了然：设置页直接给出配置文件目录（`components/GlobalSettings.vue:1`）。
- 共用引擎模式（`WANCODE_ENGINE_SHARED`）下 Rust 明确不改写用户的 opencode 配置，只读不写。
