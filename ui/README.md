# WanCode 前端与桌面壳

`ui/` 是 WanCode 1.0.0 的活动实现目录：

- `src/`：Vue 3 + TypeScript 前端
- `src-tauri/`：Tauri 2 + Rust 桌面壳与原生命令
- `scripts/`：构建前同步许可证文本的辅助脚本
- `dist/`：前端构建产物，不提交

## 环境

需要 Windows 10/11 x64、Node.js 24、npm 与 Rust stable。仓库根目录还需要固定的 OpenCode CLI 2.3.2：

```powershell
npm.cmd ci --prefix ui
New-Item -ItemType Directory -Force spike | Out-Null
npm.cmd install --prefix spike --no-save --no-package-lock @opencode/cli@2.3.2
```

## 开发与检查

```powershell
npm.cmd --prefix ui run dev
npm.cmd --prefix ui run typecheck
npm.cmd --prefix ui run build
npm.cmd --prefix ui run tauri -- dev
npm.cmd --prefix ui run tauri -- build --bundles nsis
```

完整仓库结构、引擎模式和发布说明见根目录 [`README.md`](../README.md) 与 [`UPDATES.md`](../UPDATES.md)。私钥绝不放入此目录或提交到仓库。
