import { execSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const rootDir = resolve(appDir, "../..")
const docsDir = resolve(rootDir, "docs")
const engine = JSON.parse(readFileSync(resolve(appDir, ".wancode-dev.json"), "utf8"))

const auth = "Basic " + Buffer.from(`opencode:${engine.password}`).toString("base64")
const apiHeaders = { authorization: auth, "content-type": "application/json" }

async function api(path, init = {}) {
  const res = await fetch(engine.baseUrl + path, { ...init, headers: apiHeaders })
  if (!res.ok) throw new Error(`${path} -> ${res.status}`)
  if (res.status === 204) return undefined
  return res.json()
}

const gitWorkspace = "D:\\WanYe\\WanCode\\spike\\e2e-workspace"
rmSync(gitWorkspace, { recursive: true, force: true })
mkdirSync(gitWorkspace, { recursive: true })
writeFileSync(resolve(gitWorkspace, "app.js"), 'function greet() {\n  return "Hello"\n}\n\nconsole.log(greet())\n')
execSync('git init -q && git add app.js && git -c user.email=e2e@wancode.local -c user.name=WanCode commit -q -m init', {
  cwd: gitWorkspace,
})

const models = (await api("/api/model")).data
const freeModel = models.find((model) => model.providerID === "opencode")

const stamp = Date.now().toString().slice(-5)
const editTitle = `M1 冒烟 ${stamp}`
const permissionTitle = `M1 权限冒烟 ${stamp}`

const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

const errors = []
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text())
})
page.on("pageerror", (error) => errors.push(String(error)))
page.on("requestfailed", (request) => {
  if (request.url().includes("/api/")) errors.push(`request failed: ${request.url()} ${request.failure()?.errorText ?? ""}`)
})

try {
  await page.goto("http://localhost:5173", { waitUntil: "domcontentloaded" })
  await page.waitForSelector(".welcome", { timeout: 20000 })
  await page.screenshot({ path: resolve(docsDir, "m1-01-welcome.png") })

  // ---- scenario 1: edit file in a git repo, then review diff ----
  await page.locator(".welcome button").filter({ hasText: "新建会话" }).click()
  await page.waitForSelector(".dialog-form", { timeout: 10000 })
  const inputs = page.locator(".dialog-form input")
  await inputs.nth(0).fill(gitWorkspace)
  await inputs.nth(1).fill(editTitle)
  await page.screenshot({ path: resolve(docsDir, "m1-02-new-session.png") })
  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".composer textarea", { timeout: 20000 })

  const composer = page.locator(".composer textarea")
  await composer.fill("In app.js, change the returned string from Hello to Hello WanCode. Use the edit tool.")
  await page.screenshot({ path: resolve(docsDir, "m1-03-composer.png") })
  await composer.press("Enter")

  const editDeadline = Date.now() + 240000
  let edited = false
  while (Date.now() < editDeadline) {
    edited = existsSync(resolve(gitWorkspace, "app.js")) && readFileSync(resolve(gitWorkspace, "app.js"), "utf8").includes("Hello WanCode")
    if (edited) break
    if ((await page.locator(".status-line.error").count()) > 0) break
    await page.waitForTimeout(1500)
  }
  await page
    .waitForFunction(() => !document.body.innerText.includes("正在执行…"), null, { timeout: 60000 })
    .catch(() => {})
  await page.waitForTimeout(1200)
  await page.screenshot({ path: resolve(docsDir, "m1-04-timeline.png") })

  await page.getByRole("button", { name: "改动", exact: true }).click()
  await page.waitForSelector(".diff-file", { timeout: 20000 })
  await page.waitForTimeout(800)
  await page.screenshot({ path: resolve(docsDir, "m1-05-diff.png") })
  const diffFiles = await page.locator(".diff-file").count()

  // ---- scenario 2: permission approval with a session-level ask ruleset ----
  await api("/api/session", {
    method: "POST",
    body: JSON.stringify({
      location: { directory: gitWorkspace },
      model: { id: freeModel.id, providerID: freeModel.providerID },
      title: permissionTitle,
      permissions: [{ action: "shell", resource: "*", effect: "ask" }],
    }),
  })

  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForSelector(".session-item", { timeout: 20000 })
  await page.locator(".session-item").filter({ hasText: permissionTitle }).first().click()
  await page.waitForSelector(".composer textarea", { timeout: 20000 })
  const composer2 = page.locator(".composer textarea")
  await composer2.fill("Use the shell tool to run exactly: echo permission-test")
  await composer2.press("Enter")

  await page.waitForSelector(".permission-body", { timeout: 180000 })
  await page.screenshot({ path: resolve(docsDir, "m1-06-permission.png") })
  await page.getByRole("button", { name: "允许一次" }).click()
  await page.waitForSelector(".permission-body", { state: "detached", timeout: 20000 })
  await page
    .waitForFunction(() => !document.body.innerText.includes("正在执行…"), null, { timeout: 180000 })
    .catch(() => {})
  await page.waitForTimeout(1200)
  await page.screenshot({ path: resolve(docsDir, "m1-07-permission-done.png") })

  const sessions = (await api("/api/session")).data
  const permissionSession = sessions.find((session) => session.title === permissionTitle)
  let permissionOutcome = "unknown"
  if (permissionSession) {
    const messages = (await api(`/api/session/${permissionSession.id}/message`)).data
    permissionOutcome = messages[0]?.type === "idle" ? messages[0].outcome : "running"
  }

  console.log("edit applied:", edited)
  console.log("diff files:", diffFiles)
  console.log("permission outcome:", permissionOutcome)
  console.log("console errors:", errors.length ? errors : "none")
} finally {
  await browser.close()
}
