import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(scriptDir, "..")
const rootDir = resolve(appDir, "../..")
const uiPublicLegal = resolve(rootDir, "apps/ui/public/legal")
const legalDir = resolve(rootDir, "legal")

// 图标产物（build/icon.*、ui/public/brand）由构建脚本生成，许可证文本从 legal/ 同步进
// 前端 public/，两者都不入库；打包时 electron-builder 再各取一份到 resources/。
execFileSync(process.execPath, [join(scriptDir, "build-icons.mjs")], { stdio: "inherit" })

mkdirSync(uiPublicLegal, { recursive: true })
for (const file of readdirSync(legalDir)) {
  copyFileSync(join(legalDir, file), join(uiPublicLegal, file))
}

console.log(`assets: icons + legal/ -> apps/ui/public/{brand,legal}`)
