import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { _electron as electron } from "playwright-core"

const require = createRequire(import.meta.url)
const electronExe = require("electron")

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const rootDir = resolve(appDir, "../..")
const docsDir = resolve(rootDir, "docs")
const workspace = resolve(rootDir, "spike/m2-workspace")

rmSync(workspace, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(resolve(workspace, "app.js"), 'function greet() {\n  return "Hello"\n}\n\nconsole.log(greet())\n')
execFileSync("git", ["init", "-q"], { cwd: workspace })
execFileSync("git", ["add", "app.js"], { cwd: workspace })
execFileSync(
  "git",
  ["-c", "user.email=e2e@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"],
  { cwd: workspace },
)

const uiDir = resolve(appDir, "../ui")
execFileSync(process.execPath, [resolve(uiDir, "node_modules/vite/bin/vite.js"), "build"], {
  cwd: uiDir,
  stdio: "inherit",
})

const stamp = Date.now().toString().slice(-5)
const title = `M2 冒烟 ${stamp}`

const app = await electron.launch({
  executablePath: electronExe,
  args: [appDir],
  cwd: appDir,
})

app.process().stdout?.on("data", (chunk) => process.stdout.write(`[app] ${chunk}`))
app.process().stderr?.on("data", (chunk) => process.stderr.write(`[app:err] ${chunk}`))

const errors = []

try {
  const page = await app.firstWindow({ timeout: 60000 })
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text())
  })
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("response", (response) => {
    if (response.url().includes("/api/") && response.status() >= 400) {
      console.log("[http]", response.status(), response.request().method(), response.url())
    }
  })

  await page.waitForSelector(".welcome", { timeout: 60000 })
  await page.screenshot({ path: resolve(docsDir, "m2-01-window.png") })

  await page.locator(".welcome button").filter({ hasText: "新建会话" }).click()
  await page.waitForSelector(".dialog-form", { timeout: 15000 })
  const inputs = page.locator(".dialog-form input")
  await inputs.nth(0).fill(workspace)
  await inputs.nth(1).fill(title)
  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".composer textarea", { timeout: 20000 })

  const composer = page.locator(".composer textarea")
  await composer.fill("In app.js, change the returned string from Hello to Hello WanCode. Use the edit tool.")
  await composer.press("Enter")
  await page.waitForTimeout(2000)
  if ((await composer.inputValue()).trim()) {
    console.log("send did not start; error:", await page.locator(".composer-error").textContent().catch(() => ""))
    await composer.press("Enter")
    await page.waitForTimeout(2000)
  }

  const deadline = Date.now() + 240000
  let edited = false
  while (Date.now() < deadline) {
    edited = existsSync(resolve(workspace, "app.js")) && readFileSync(resolve(workspace, "app.js"), "utf8").includes("Hello WanCode")
    if (edited) break
    await page.waitForTimeout(1500)
  }
  await page
    .waitForFunction(() => !document.body.innerText.includes("正在执行…"), null, { timeout: 60000 })
    .catch(() => {})
  await page.waitForTimeout(1200)
  await page.screenshot({ path: resolve(docsDir, "m2-02-timeline.png") })

  // 0.5 起「改动」不在顶栏，收在主区右上角的功能舱里
  await page.locator(".hub-trigger").click()
  await page.getByRole("menuitem", { name: "显示改动文件" }).click()
  await page.waitForSelector(".diff-file", { timeout: 20000 })
  await page.waitForTimeout(800)
  await page.screenshot({ path: resolve(docsDir, "m2-03-diff.png") })

  const diffFiles = await page.locator(".diff-file").count()
  console.log("edit applied:", edited)
  console.log("diff files:", diffFiles)
  console.log("console errors:", errors.length ? errors : "none")
} finally {
  await app.close()
}
