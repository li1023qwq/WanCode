# 参与贡献

感谢你帮助改进 WanCode。提交代码前，请先阅读本指南与[行为准则](CODE_OF_CONDUCT.md)。

## 开始之前

- 先搜索现有 Issue 与 Pull Request，避免重复工作。
- 较大的功能或行为变更请先开 Issue 说明目标与方案，再开始实现。
- 安全问题请按[安全策略](SECURITY.md)私下报告，不要开公开 Issue。

## 开发环境

需要 Windows 10/11、Node.js 24 与 npm，以及 OpenCode CLI Windows x64 2.3.2。完整步骤见 [README](README.md#本地开发)。

```powershell
npm.cmd ci --prefix apps/ui
npm.cmd ci --prefix apps/desktop
npm.cmd install --prefix spike --no-save --no-package-lock @opencode/cli@2.3.2
```

## 提交改动

1. 从 `main` 创建描述性分支，例如 `fix/session-restore`。
2. 保持改动聚焦，避免无关重构或格式化噪音。
3. 提交前运行：

```powershell
npm.cmd --prefix apps/ui run typecheck
npm.cmd --prefix apps/ui run build
npm.cmd --prefix apps/desktop run verify
```

4. 在 Pull Request 中说明问题、方案、验证方式与界面变化（如有）。

## 代码约定

- 界面使用 Vue 3 + TypeScript；桌面主进程使用 Node.js ESM。
- 不要提交 `node_modules/`、`dist/`、`release/`、日志、截图或个人配置。
- 不要修改 `docs/contract/` 中的契约快照；升级引擎时单独提交并说明差异。
- 新增或修改用户可见文案时使用简体中文。

## 许可证

提交贡献即表示你同意以本仓库的 [LICENSE](LICENSE) 条款提供该贡献，并确认你有权这样做。
