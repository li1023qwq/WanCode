# 版本更新到 1.0.0 正式版 - 更新记录

已将 WanCode 项目从 0.7.0 更新为 1.0.0 正式版。以下是更新的文件：

## 核心版本文件

1. **Cargo.toml** - `version = "0.7.0"` → `version = "1.0.0"`
2. **ui/src-tauri/Cargo.toml** - `version = "0.7.0"` → `version = "1.0.0"`
3. **ui/package.json** - `"version": "0.0.0"` → `"version": "1.0.0"`
4. **ui/src-tauri/tauri.conf.json** - `"version": "0.7.0"` → `"version": "1.0.0"`

## 文档文件

5. **CHANGELOG.md** - 新增 1.0.0 版本记录，包含正式版发布说明
6. **README.md** - 更新项目描述：`开发中的预览版` → `1.0.0 为正式版本`
7. **PARITY.md** - 版本对照表：`0.7.0` → `1.0.0`
8. **ACCESSIBILITY.md** - 更新说明：`0.6.1 预览版` → `1.0.0 正式版`
9. **assets/site/index.html** - 网站版本标识：`v0.6.1 预览版` → `v1.0.0 正式版`

## 配置文件

10. **.github/ISSUE_TEMPLATE/bug_report.yml** - Issue 模板版本占位符：`0.7.0` → `1.0.0`

## 代码文件

11. **ui/src/components/SettingsPage.vue** - 关于页面默认版本：`0.7.0` → `1.0.0`

## Workspace 依赖

12. **crates/wancode-core/Cargo.toml** - 使用 workspace 版本，自动继承 1.0.0
13. **crates/wancode-opencode/Cargo.toml** - 使用 workspace 版本，自动继承 1.0.0

## 更新说明

- 所有文件中的版本号已更新为 1.0.0
- 移除了"预览版"、"开发中"等描述
- 新增了完整的 1.0.0 发行说明
- 保持了与之前版本的兼容性和历史记录
- 工作流程文件 `.github/workflows/rust-release.yml` 使用 `rust-v*` 标签通配符，无需修改

## 验证

1. Rust workspace 编译检查通过
2. 所有关键版本引用已正确更新
3. 历史版本信息在 CHANGELOG.md 中得到保留

## 下一步

1. 创建 git 标签：`rust-v1.0.0`
2. 推送标签以触发自动构建和发布
3. 测试打包产物是否正常工作

---

更新完成时间：2026-12-05