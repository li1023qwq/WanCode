# Rust 版自动更新

WanCode 1.0.0 使用 Tauri 2 内置更新器通过 GitHub Releases 分发 Windows NSIS 安装包。应用启动后会检查更新清单，下载后校验签名，再启动安装程序覆盖并重新打开应用。

## 更新源

配置位于 [`ui/src-tauri/tauri.conf.json`](ui/src-tauri/tauri.conf.json)：

```json
"endpoints": [
  "https://github.com/li1023qwq/WanCode/releases/latest/download/latest.json",
  "https://gh-proxy.com/https://github.com/li1023qwq/WanCode/releases/latest/download/latest.json"
]
```

1. 应用启动约 1.5 秒后检查官方清单地址。
2. 官方地址失败时依次尝试镜像地址。
3. 清单中的签名与应用公钥一致后才允许下载并安装。
4. 更新入口位于左侧工具栏及「设置 → 更新」。

只有正式发布、不为草稿或预览版的 Rust 发布会进入 `/releases/latest`。历史 Electron 发布使用 `v*` 标签，不属于 Rust 更新通道。

## 预览版更新

应用默认只更新到正式版。用户可在「设置 → 更新」打开「接收预览版更新」开关：

1. 打开后，检查更新时会在 GitHub Releases 列表里挑选版本号最高的 `rust-v*` 发布，包含预览版（预发布版）；
2. 更新日志里也会显示预览版条目；
3. 仍需用户自己点「下载并安装」才会升级到预览版，不会在后台自动安装；
4. 开关只保存在本机（`localStorage` 的 `wancode.allowPrerelease`），默认关闭。

发布预览版时使用带预发布后缀的标签，例如 `rust-v1.2.0-beta.1`。`rust-release.yml` 会识别该后缀并把 GitHub Release 标记为预览版（prerelease），只有打开上述开关的用户能检查到它；正式版用户仍然只会收到不高于该预览版的下一个正式发布。

## 签名密钥

Tauri 更新器要求签名。私钥只能保存在维护者本机或 GitHub Actions Secret，不能提交到仓库、不要写进源码或文档。

维护者可以在本机使用：

- 私钥：`C:\Users\20292\.tauri\wancode-updater.key`
- 环境变量：`TAURI_SIGNING_PRIVATE_KEY`
- 可选密码：`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

将私钥导入当前构建进程时，只为该进程设置环境变量：

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw "$env:USERPROFILE\.tauri\wancode-updater.key"
npm.cmd --prefix ui run tauri -- build --bundles nsis
```

GitHub Actions 使用仓库 Secrets：

- `TAURI_SIGNING_PRIVATE_KEY`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（私钥带密码时必须提供）

当前 `ui/src-tauri/tauri.conf.json` 中的 `pubkey` 仍是待处理占位符。只有从维护者授权的真实密钥对取得公钥后才能替换；不要填写示例、公测密钥或猜测值。

## 发布流程

发版前将以下版本保持一致：

- 根目录 `Cargo.toml` 的 `[workspace.package].version`
- `ui/src-tauri/Cargo.toml` 的 `[package].version`
- `ui/src-tauri/tauri.conf.json` 的 `version`
- `ui/package.json` 的 `version`

本地验证：

```powershell
npm.cmd ci --prefix ui
npm.cmd --prefix ui run typecheck
npm.cmd --prefix ui run build
cargo check --workspace
cargo test --workspace
npm.cmd --prefix ui run tauri -- build --bundles nsis
```

签名构建产物位于根目录 `target/release/bundle/nsis/`，包括：

- `WanCode_<版本>_x64-setup.exe`
- `WanCode_<版本>_x64-setup.exe.sig`

确认产物与公开密钥无误后，推送 `rust-v*` 标签，例如：

```powershell
git tag rust-v1.0.0
git push origin rust-v1.0.0
```

`.github/workflows/rust-release.yml` 会构建、签名、生成 `latest.json` 并上传发布；标签带预发布后缀（如 `rust-v1.2.0-beta.1`）时自动标记为预览版。只有维护者获得单独授权后才能执行标签推送或发布操作。

## 常见状态

「设置 → 更新」会逐个探测更新源，并显示：

- `ok`：发现比当前版本高的新版本。
- `up_to_date`：清单可用，当前已是最新。
- `no_manifest`：地址可达但尚未发布更新清单。
- `unreachable`：网络或目标地址不可达。
- `signature`：清单签名或私钥对应关系校验失败。
- `target`：清单中没有当前 Windows x64 NSIS 包。

签名校验发生在下载并启动安装前；检查阶段主要确认清单、版本和目标平台。

## 分发边界

- Windows x64 当前只发布 NSIS 安装包，不维护便携版更新通道。
- 打包资源固定使用 `spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe` 中的固定版 OpenCode CLI 2.3.2。
- 本地构建必须先准备该文件，云端构建由 `rust-release.yml` 安装同一固定版本。
- 根目录 `target/`、`ui/dist/`、`ui/node_modules/`、`spike/` 和生成的许可副本均属于本地构建或依赖内容，不提交私钥与签名产物之外的个人配置。
