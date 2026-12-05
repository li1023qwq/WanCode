# 更新记录

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.0.0] - 2026-12-05

### 正式版发布

WanCode 1.0.0 正式切换到 Rust + Tauri 2 桌面实现，Electron 主进程和便携版分发不再作为活动实现。

### 新增与迁移

- 完成桌面壳迁移：Rust/Tauri 2、Vue 3、TypeScript 和 Microsoft WebView2
- 固定随包分发 OpenCode CLI 2.3.2
- 完成引擎生命周期、启动状态、重启与本地 HTTP/SSE 适配
- 完成会话、文件、改动、终端、设置、权限、表单、模型和集成界面迁移
- 新增正式的新建文件 / 新建文件夹对话框与根目录创建入口
- 新增文件树折叠全部、键盘导航、右键菜单、预览和展开状态记忆
- 新增工具调用入参展示、中文工具标签与实时状态摘要
- 新增应用内更新检查、下载、签名校验与镜像源探测
- 发布通道统一为 Windows x64 NSIS 安装包；不再维护便携版
- 仓库结构迁移到根目录 `Cargo.toml`、`crates/` 与 `ui/`

### 获取方式

从 GitHub Releases 下载当前的 `.exe` NSIS 安装包。不要把源码压缩包或历史 Electron 产物当作当前桌面安装包。

## [0.6.1] - 2026-11-28

### 历史 Electron 预览版

- 首个公开预览版，提供 Windows x64 安装版与便携版
- 会话、消息流、工具调用与思考过程展示
- 工作区文件、差异视图与终端面板
- 模型与服务商设置、深浅色主题
- GitHub Actions 自动构建与 Release 发布流程

### 历史说明

- 安装包未统一代码签名，Windows SmartScreen 可能提示风险
- 首次使用需自行配置模型服务商或本地模型
- 后续仓库完善包括 GitHub Pages 官网、社区规范和 Issue 模板
- 此版本线已经停止维护，只保留为迁移与发布历史记录

[0.6.1]: https://github.com/li1023qwq/WanCode/releases/tag/v0.6.1
