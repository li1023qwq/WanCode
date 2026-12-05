<div align="center">

# WanCode

**Windows 桌面端 AI 编程工作台**

[![Release](https://img.shields.io/github/v/release/li1023qwq/WanCode?include_prereleases&label=release&color=6e8cff)](https://github.com/li1023qwq/WanCode/releases)
[![Website](https://img.shields.io/badge/website-li1023qwq.github.io%2FWanCode-6e8cff)](https://li1023qwq.github.io/WanCode/)
[![CI](https://github.com/li1023qwq/WanCode/actions/workflows/ci.yml/badge.svg)](https://github.com/li1023qwq/WanCode/actions/workflows/ci.yml)
[![Rust Release](https://github.com/li1023qwq/WanCode/actions/workflows/rust-release.yml/badge.svg)](https://github.com/li1023qwq/WanCode/actions/workflows/rust-release.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078d4)](https://github.com/li1023qwq/WanCode/releases)
[![Discussions](https://img.shields.io/github/discussions/li1023qwq/WanCode?label=discussions&color=8a63d2)](https://github.com/li1023qwq/WanCode/discussions)

</div>

WanCode 是面向 Windows 的 AI 编程桌面工作台。当前实现使用 **Rust + Tauri 2** 提供桌面壳与原生能力，使用 **Vue 3 + TypeScript** 构建界面，并在本地启动固定版本的 [OpenCode](https://github.com/anomalyco/opencode) CLI，通过 HTTP + SSE 处理会话与工具调用。

> WanCode 是独立项目，并非 OpenCode 官方客户端。1.0.0 为正式版本。

官网：[li1023qwq.github.io/WanCode](https://li1023qwq.github.io/WanCode/)

<div align="center">

![WanCode 桌面界面](assets/screenshots/welcome.png)

</div>

## 下载

Windows x64 安装包由 GitHub Actions 通过 Tauri 构建并发布到 [Releases](https://github.com/li1023qwq/WanCode/releases)。

请从 Releases 下载 `.exe` 安装包，不要把 GitHub 自动生成的源码压缩包当作桌面安装包。当前版本可能尚未代码签名，Windows SmartScreen 可能提示风险；请自行确认下载来源。

## 功能

- 会话、消息流、工具调用及思考内容展示
- 工作区文件、差异视图和终端面板
- 模型与服务商设置、深浅色主题
- 应用内更新检查、下载与签名校验
- Windows x64 NSIS 安装包与随包 OpenCode CLI

## 环境要求

- Windows 10/11（x64）
- Node.js 24 与 npm
- Rust stable；当前工作区使用 Rust 2021/2024 edition
- OpenCode CLI Windows x64 **2.3.2**：仓库不包含可执行文件
- 使用云端模型时需自行配置对应服务商凭据；本地模型需自行启动对应服务

## 本地开发

在仓库根目录运行：

```powershell
npm.cmd ci --prefix ui
New-Item -ItemType Directory -Force spike | Out-Null
npm.cmd install --prefix spike --no-save --no-package-lock @opencode/cli@2.3.2
```

启动 Tauri 桌面应用：

```powershell
npm.cmd --prefix ui run tauri -- dev
```

被忽略的 `spike/` 内安装完成后，应存在：

```text
spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe
```

开发模式优先使用仓库内固定版本的 CLI，也可以用 `OPENCODE_CLI_PATH` 指向另一份可执行文件：

```powershell
$env:OPENCODE_CLI_PATH = 'C:\path\to\opencode.exe'
npm.cmd --prefix ui run tauri -- dev
```

若只开发前端页面，可运行：

```powershell
npm.cmd --prefix ui run dev
```

前端构建会先同步根目录的 `legal/` 文本到 `ui/public/legal/`；该同步目录不纳入版本控制。

## 检查与打包

```powershell
npm.cmd --prefix ui run typecheck
npm.cmd --prefix ui run build
cargo check --workspace
cargo test --workspace
npm.cmd --prefix ui run tauri -- build --bundles nsis
```

`ui/src-tauri/tauri.conf.json` 会把固定的 OpenCode CLI 作为 Tauri 资源随安装包分发；打包前必须先准备 `spike/` 下的 CLI。

云端构建由 [`.github/workflows/rust-release.yml`](.github/workflows/rust-release.yml) 完成。推送 `rust-v*` 标签或在 Actions 页面手动触发时，工作流会构建、签名并发布 NSIS 安装包与更新清单。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `crates/wancode-core/` | 核心配置与数据模型 |
| `crates/wancode-opencode/` | OpenCode CLI、HTTP、SSE 与 PTY 适配 |
| `ui/src-tauri/` | Tauri 2 桌面壳、原生命令与打包配置 |
| `ui/src/` | Vue 3 + TypeScript 前端 |
| `ui/scripts/` | 前端构建辅助脚本 |
| `docs/` | 设计与契约文档 |
| `legal/` | 第三方许可与声明 |

`spike/`、`target/`、`node_modules/`、构建产物、日志和本地配置均不纳入仓库。

## 许可与致谢

本项目采用 [WanCode Proprietary License](LICENSE)：源码可查看与评估，但**未经作者书面许可，不得使用、复制、修改或再分发**。这不是开源许可证。

OpenCode 的 MIT 许可证及第三方说明见 [`legal/`](legal/)；本项目不是 OpenCode 的官方产品。

## 社区

- [行为准则](CODE_OF_CONDUCT.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [更新记录](CHANGELOG.md)
- [Wiki](https://github.com/li1023qwq/WanCode/wiki) 收录安装配置与常见问题
- 使用问题与想法请到 [Discussions](https://github.com/li1023qwq/WanCode/discussions)；缺陷与功能建议请使用 Issue 模板

## 官网

项目主页 <https://li1023qwq.github.io/WanCode/> 由 GitHub Pages 托管，源码在 [`assets/site/`](assets/site/)，推送到 `main` 后经由 [`.github/workflows/pages.yml`](.github/workflows/pages.yml) 自动部署。
