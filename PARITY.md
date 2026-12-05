# Electron 到 Rust/Tauri 的迁移记录

> 本文是迁移历史，不是当前版本对照清单。WanCode 1.0.0 的唯一活动桌面实现是仓库根目录的 Rust/Tauri 工作区；历史 Electron 源码不再参与构建或发布。

## 基线

| 项目 | Electron 历史版 | Rust/Tauri 当前版 |
| --- | --- | --- |
| 版本线 | 0.6.1 | 1.0.0 |
| 桌面壳 | Electron 主进程与 preload | Tauri 2.13 + Rust 原生命令 |
| 前端 | Vue 3 渲染进程 | 仓库根 `ui/src/` |
| 桌面实现 | 历史 `apps/desktop/` | 仓库根 `ui/src-tauri/` |
| 核心 Rust 包 | 无活动实现 | `crates/wancode-core/`、`crates/wancode-opencode/` |
| 引擎 | Electron sidecar 生命周期 | Rust sidecar 生命周期与 HTTP/SSE |
| 分发 | 历史安装包与便携版 | Windows x64 NSIS 安装包 |
| 发布标签 | 历史 `v*` | Rust 标签 `rust-v*` |

## 架构迁移

迁移完成后，通信关系已经统一为：

- Vue 前端调用 `invoke(...)` 执行 Tauri 命令。
- Rust 后端负责 OpenCode HTTP、SSE、文件与系统原生操作。
- 前端不再直接承担引擎 HTTP 与桌面 IPC。
- 引擎固定为随包分发的 OpenCode CLI 2.3.2。
- 应用只绑定本地引擎；界面通过 Rust 命令访问剪贴板、文件和系统功能。

## 已完成的迁移项

- 会话、消息流、工具调用、权限、表单、模型和集成接口。
- 工作区、文件树、文件搜索、预览、改动和终端面板。
- 根目录新建文件 / 文件夹以及目录内新建文件 / 文件夹的正式对话框。
- 文件树折叠全部、展开状态保留和键盘导航。
- 复制相对路径、在资源管理器中显示和原生选择目录。
- 引擎生命周期、状态监控、重启和应用内更新入口。
- 设置、会话详情、工作区置顶、主题与中文界面。
- 工具调用卡片的中文标签、摘要、输入参数和输出展示。
- 历史 Electron 发布工作流移除，活动发布只保留 `rust-release.yml`。

## 明确保留的历史差异

- Electron 的主菜单和组件位置不再作为 Rust 版源码基准。
- Electron 的便携版分发通道已经停止；Rust 版只维护 NSIS。
- Electron 的开发者工具菜单项不能原样迁移；Tauri 2 在 Windows 上不提供关闭开发者工具的完整等价操作，调试应使用 debug 构建或现有 WebView 调试入口。
- 历史文件中的旧接口和组件名称只用于解释迁移来源，不表示当前代码中仍存在这些入口。

## 当前目录

```text
Cargo.toml
crates/wancode-core/
crates/wancode-opencode/
ui/src/
ui/src-tauri/
ui/scripts/
```

根目录的 `rust/` 目录已移除；根目录的 `UPDATES.md`、`CHANGELOG.md` 和本文件描述的是迁移后或迁移期间的状态，不应再以旧的 `rust/`、`rust/ui/`、`apps/desktop/`、`apps/ui/` 路径为准。

## 历史发布与支持

- 0.6.1 是 2026-11-28 的历史 Electron 预览线。
- 1.0.0 是 2026-12-05 起的 Rust/Tauri 正式线。
- 更新日志只保留两个版本线的必要历史，旧版问题修复不再回移到 Electron 代码。
