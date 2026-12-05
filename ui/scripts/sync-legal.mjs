// 许可证文本从仓库根的 legal/ 同步进前端 public/legal/。
// 文本只保留一份活动副本，产物不入库。
import { copyFileSync, mkdirSync, readdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const uiDir = resolve(scriptDir, "..")
const rootDir = resolve(uiDir, "..")
const legalDir = resolve(rootDir, "legal")
const uiPublicLegal = resolve(uiDir, "public/legal")

mkdirSync(uiPublicLegal, { recursive: true })
for (const file of readdirSync(legalDir)) {
  copyFileSync(join(legalDir, file), join(uiPublicLegal, file))
}

console.log("legal/ -> ui/public/legal")
