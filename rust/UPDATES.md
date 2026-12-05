# Rust 版自动更新

Rust 重构版通过 **GitHub Releases** 分发更新，应用内检查、下载、安装全部由
`tauri-plugin-updater` 完成；更新日志直接读取 GitHub Releases，不再维护单独的日志文件。

## 工作方式

1. 应用启动 1.5 秒后静默请求
   `https://github.com/li1023qwq/WanCode/releases/latest/download/latest.json`。
2. `latest.json` 由 `.github/workflows/rust-release.yml` 里的
   `tauri-apps/tauri-action` 根据 NSIS 安装包自动生成并上传。
3. 发现更高版本后，左侧工具栏出现「更新」按钮；「设置 → 更新」里可以查看版本状态、
   下载进度与新版本说明，并下载安装。
4. 安装完成后重启应用即完成升级。

更新源地址与公钥写在 `rust/ui/src-tauri/tauri.conf.json` 的 `plugins.updater` 中。

## 两个更新源（官方 + 镜像）

`plugins.updater.endpoints` 里按顺序写了两条地址：

```json
"endpoints": [
  "https://github.com/li1023qwq/WanCode/releases/latest/download/latest.json",
  "https://gh-proxy.com/https://github.com/li1023qwq/WanCode/releases/latest/download/latest.json"
]
```

`tauri-plugin-updater` 会**依次**尝试：第一条失败（连不上 / 超时 / 解析不出清单）才用第二条，
所以直连 GitHub 不通时会自动走镜像，不需要用户做任何设置。两条都不通才会报错。

## 更新源诊断

检查更新失败时，前端会调用 Rust 侧的 `probe_update_endpoints` 命令，
**逐个**单独探测每个更新源，并把结果翻译成中文。
探测结果直接显示在顶部状态卡内部（失败时才展开），不再单独占一节：

| 状态 | 含义 |
| --- | --- |
| `ok` | 源可用，且上面的版本比当前版本新 |
| `up_to_date` | 源可用，但当前已经是最新 |
| `no_manifest` | 地址能访问，但上面没有 `latest.json`（还没发布过更新包） |
| `unreachable` | 连不上（网络不通 / 超时） |
| `signature` | 签名校验失败（更新包和发布密钥对不上） |
| `target` | 清单里没有当前系统的安装包 |

探测结果显示在「设置 → 更新」顶部的状态卡里，每行一个源，
写清楚是网络问题还是 GitHub 上还没发布更新包，而不是抛一串英文报错。

> 注意：签名是**安装包**的签名，只有下载完之后才会校验，所以 `signature`
> 一般出现在下载阶段（提示「下载完成但签名校验失败」），
> 检查阶段最多只能发现「清单里没有当前系统的安装包」。

## Windows 上的安装表现

`tauri-plugin-updater` 在 Windows 上是「**下载完就退出**」的模型：

1. 下载完 → 校验安装包签名 → 把安装包写到 `%TEMP%\WanCode-<版本>-updater-*\`；
2. 用 `ShellExecuteW` 启动这个安装包（NSIS 参数 `/P /UPDATE`）；
3. **当前进程直接 `process::exit(0)`**，由安装包负责覆盖安装并重新拉起应用。

所以界面上的「更新已就绪 / 重启并更新」在 Windows 上基本看不到，
真正显示的是「正在安装更新 · 安装包已下载，正在启动安装程序，应用即将退出…」，
这是预期行为，不是卡住。macOS / Linux 上没有这个退出动作，才需要用户手动重启。

## 本地自测：不用真发版也能跑通整条链路

用一个本机 HTTPS 服务器冒充 GitHub Releases，就能在本地把
「发现新版本 → 下载 → 校验签名 → 启动安装器 → 应用退出」整条链路跑一遍：

```bash
# 1. 自签证书（CN=localhost）
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem \
  -days 2 -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"

# 2. 用真实私钥给一个假安装包签名（Windows 上只要是 MZ 头的 exe 就能被识别成安装器）
tauri signer sign --private-key-path "$USERPROFILE/.tauri/wancode-updater.key" \
  --app-version 9.9.9 app-9.9.9.exe

# 3. latest.json（把 .sig 文件内容放进 signature 字段）
#    platforms 里的 key 依次尝试 windows-x86_64-nsis、windows-x86_64
{
  "version": "9.9.9",
  "notes": "本地假更新",
  "pub_date": "2026-12-05T12:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<第 2 步 .sig 文件的内容>",
      "url": "https://localhost:8443/app-9.9.9.exe"
    }
  }
}

# 4. 用 node 起一个 https 服务（8443 端口）把 latest.json 和 exe 发出去
```

然后把应用指向这个本地源（**只影响这次构建，不要提交**）：

```bash
cd rust
CARGO_TARGET_DIR=target-verify TAURI_CONFIG='{
  "bundle": {"resources": null},
  "plugins": {"updater": {
    "endpoints": ["https://localhost:8443/latest.json"],
    "dangerousAcceptInvalidCerts": true
  }}
}' cargo build -p app --offline
```

跑起来后「设置 → 更新」里点「检查更新」，应当看到「发现新版本 v9.9.9」，
点「下载并安装」可以看到百分比进度，最后应用自动退出（安装器被启动）。

调试时注意两点：

- **别和正在运行的实例抢文件**。构建脚本会把 `opencode.exe` 复制到
  `target/debug/cli/`，跑着的应用占着这个文件会报
  `另一个程序正在使用此文件 (os error 32)`。
  用上面这种独立 `CARGO_TARGET_DIR`，或加 `"bundle": {"resources": null}` 跳过复制。
- **WebView2 第二个实例**要用独立的用户数据目录，否则报
  `HRESULT(0x8007139F)`：
  `WEBVIEW2_USER_DATA_FOLDER=<单独目录>` +
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<端口>`。

## 一次性准备：签名密钥

Tauri 要求更新包必须签名，防止安装包被替换。密钥已经生成在本机：

- 私钥：`C:\Users\20292\.tauri\wancode-updater.key`（**绝不提交到仓库**）
- 公钥：已写入 `tauri.conf.json` 的 `pubkey` 字段

把私钥保存为仓库的 Actions Secret：

```powershell
Get-Content -Raw "$env:USERPROFILE\.tauri\wancode-updater.key" |
  gh secret set TAURI_SIGNING_PRIVATE_KEY --repo li1023qwq/WanCode
```

密钥没有设置密码，因此不需要 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。
如果之后更换了密钥，必须同时更新 `tauri.conf.json` 里的 `pubkey`，否则旧版本无法验证新包。

## 发布新版本

1. 修改版本号，三处保持一致：
   - `rust/ui/src-tauri/tauri.conf.json` 的 `version`
   - `rust/ui/src-tauri/Cargo.toml` 的 `[package] version`
   - `rust/Cargo.toml` 的 `[workspace.package] version`
2. 在 `rust/` 下执行 `cargo check`，在 `rust/ui/` 下执行 `npm run build`，提交改动。
3. 打标签并推送：

   ```powershell
   git tag rust-v0.7.1
   git push origin rust-v0.7.1
   ```

4. `Rust Release` 工作流会构建 NSIS 安装包、签名、生成 `latest.json`，并创建
   **正式发布**（非草稿、非预览）。也可以在 Actions 页面手动触发。

标签使用 `rust-v*` 前缀，与旧 Electron 版的 `v*` 发布区分开，互不触发对方的工作流。

## 注意事项

- **发布必须是正式版本**：`/releases/latest` 只会解析最新的非草稿、非预览发布。
  如果新版本标记为 prerelease，自动更新会继续指向旧版本。
- **Windows 只支持 NSIS**：Tauri 更新器不支持 MSI，因此 `bundle.targets` 固定为
  `["nsis"]`，并开启 `createUpdaterArtifacts`。
- **安装包依赖 OpenCode CLI**：`tauri.conf.json` 的 `bundle.resources` 引用了
  `spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe`，工作流会先安装
  `@opencode/cli` 再打包，本地构建同样需要准备该文件。
- **GitHub API 限额**：应用通过未认证的 GitHub API 读取 Releases 列表，每个 IP
  每小时 60 次。更新日志只在进入「设置 → 更新」时加载，并可手动刷新
  （`list_releases` 命令，最多 30 条）。**只显示 `rust-v*` 标签的发布**，
  旧 Electron 版的 `v*` 发布不会出现在 Rust 版的更新日志里。
- **本地验证签名**：在 `rust/ui` 下设置环境变量后再构建：

  ```powershell
  $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw "$env:USERPROFILE\.tauri\wancode-updater.key"
  npm.cmd run tauri build
  ```

  构建产物与 `.sig` 文件位于 `rust/target/release/bundle/nsis/`。