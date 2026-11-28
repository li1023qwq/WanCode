<div align="center">

# WanCode

**Windows 桌面端 AI 编程工作台**

[![Release](https://img.shields.io/github/v/release/li1023qwq/WanCode?include_prereleases&label=release&color=6e8cff)](https://github.com/li1023qwq/WanCode/releases)
[![Website](https://img.shields.io/badge/website-li1023qwq.github.io%2FWanCode-6e8cff)](https://li1023qwq.github.io/WanCode/)
[![CI](https://github.com/li1023qwq/WanCode/actions/workflows/ci.yml/badge.svg)](https://github.com/li1023qwq/WanCode/actions/workflows/ci.yml)
[![Build](https://github.com/li1023qwq/WanCode/actions/workflows/release.yml/badge.svg)](https://github.com/li1023qwq/WanCode/actions/workflows/release.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078d4)](https://github.com/li1023qwq/WanCode/releases)
[![Discussions](https://img.shields.io/github/discussions/li1023qwq/WanCode?label=discussions&color=8a63d2)](https://github.com/li1023qwq/WanCode/discussions)

</div>

Windows 桌面端 AI 编程工作台。界面由 Vue 3 构建，Electron 承载桌面窗口；本地启动 [OpenCode](https://github.com/anomalyco/opencode) CLI，以 HTTP + SSE 连接会话与工具调用。

> WanCode 是独立项目，并非 OpenCode 官方客户端。当前为开发中的预览版。

官网：[li1023qwq.github.io/WanCode](https://li1023qwq.github.io/WanCode/)

<div align="center">

![WanCode 桌面界面](assets/screenshots/welcome.png)

</div>

## 下载

Windows x64 安装版与便携版由 GitHub Actions 在 Windows 运行器上构建，发布到 [Releases](https://github.com/li1023qwq/WanCode/releases)。

| 文件 | 用途 |
| --- | --- |
| `WanCode-<版本>-setup.exe` | 安装版，可选安装目录 |
| `WanCode-<版本>-portable.exe` | 便携版，无需安装 |

请从 Releases 下载安装包，不要把 GitHub 自动生成的源码压缩包当作安装包。现有版本尚未代码签名，Windows SmartScreen 可能提示风险；请自行确认下载来源。GitHub 的 Packages 页面是包注册表，不会自动收录桌面安装包：此项目的桌面分发使用 Releases。

## 功能

- 会话、消息流、工具调用及思考内容展示
- 工作区文件、差异视图和终端面板
- 模型与提供商设置、深浅色主题
- Windows 安装包和便携版构建脚本

## 环境要求

- Windows 10/11（当前桌面打包目标为 Windows x64）
- Node.js 24 与 npm
- OpenCode CLI Windows x64 **2.3.2**：本仓库不包含 CLI 可执行文件
- 使用模型时，需自行配置对应提供商凭据或本地模型

## 本地开发

在仓库根目录运行：

```powershell
npm.cmd --prefix apps/ui ci
npm.cmd --prefix apps/desktop ci
npm.cmd install --prefix spike --no-save --no-package-lock @opencode/cli@2.3.2
```

运行桌面版：

```powershell
npm.cmd --prefix apps/desktop run dev
```

第三条命令在被忽略的 `spike/` 内准备 Windows x64 引擎；安装完成后应检查 `spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe` 是否存在。桌面版通过脚本生成图标、同步第三方声明、构建 UI，然后启动 Electron。若只想开发网页界面，可直接使用上述引擎，或指定其他本地 OpenCode CLI 路径：

```powershell
$env:OPENCODE_BIN = 'C:\path\to\opencode.exe'
npm.cmd --prefix apps/ui run dev
```

`apps/ui run dev` 会启动本地引擎，并把连接信息写入被忽略的 `apps/ui/.wancode-dev.json`。请勿分享该文件。默认情况下，脚本从未入库的 `spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe` 查找引擎；可用 `OPENCODE_BIN` 覆盖。**桌面开发模式不读取 `OPENCODE_BIN`，也要求该默认路径存在。**

## 检查与打包

```powershell
npm.cmd --prefix apps/ui run build
npm.cmd --prefix apps/ui run typecheck
npm.cmd --prefix apps/desktop run verify
```

本地打包：`npm.cmd --prefix apps/desktop run dist`。**打包配置硬编码引用未入库的 `spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe`**；请先按上述步骤准备匹配版本的 Windows x64 CLI。生成的图标与安装包均不入库。

云端打包由 [`.github/workflows/release.yml`](.github/workflows/release.yml) 完成：Actions 页面手动运行会构建并保留 `wancode-windows-x64` 工件；推送 `v*` 标签时还会创建预发布 Release 并上传安装包和便携版。Windows x64 用户可直接使用发布附件，无需自行打包。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `apps/desktop/` | Electron 主进程、构建与验证脚本 |
| `apps/ui/` | Vue 3 前端 |
| `docs/wancode-design.md` | 设计与迭代记录 |
| `docs/contract/` | 引擎 API 契约快照 |
| `legal/` | 第三方许可与声明 |

`research/`、`spike/`、日志、本地配置、依赖和编译产物均不纳入仓库。`assets/screenshots/` 仅保留 README 与社交预览所需的界面截图。

## 许可与致谢

本项目采用 [WanCode Proprietary License](LICENSE)：源码可查看与评估，但**未经作者书面许可，不得使用、复制、修改或再分发**。这不是开源许可证。

OpenCode 的 MIT 许可证及第三方说明见 [`legal/`](legal/)；本项目不是 OpenCode 的官方产品。

## 社区

- [行为准则](CODE_OF_CONDUCT.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [更新记录](CHANGELOG.md)
- [Wiki](https://github.com/li1023qwq/WanCode/wiki) 收录安装配置与常见问题
- 使用问题与想法请到 [Discussions](https://github.com/li1023qwq/WanCode/discussions)；缺陷与功能建议请使用 Issue 模板

## 官网

项目主页 <https://li1023qwq.github.io/WanCode/> 由 GitHub Pages 托管，源码在 [`assets/site/`](assets/site/)，推送到 `main` 后经由 [`.github/workflows/pages.yml`](.github/workflows/pages.yml) 自动部署。
