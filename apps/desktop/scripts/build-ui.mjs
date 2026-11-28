import { execFileSync } from "node:child_process"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(scriptDir, "..")
const uiDir = resolve(appDir, "../ui")

execFileSync(process.execPath, [join(scriptDir, "sync-assets.mjs")], { stdio: "inherit", cwd: appDir })
execFileSync(process.execPath, [resolve(uiDir, "node_modules/vite/bin/vite.js"), "build"], {
  cwd: uiDir,
  stdio: "inherit",
})
