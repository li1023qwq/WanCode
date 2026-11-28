// 工作区行 hover 显形：⋯ 菜单 + 加号；加号直接在该工作区开新会话。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, rootDir } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/workspace-add")
const userData = resolve(tmpdir(), "wancode-e2e-workspace-add")
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "workspace add\n")

const app = await electron.launch({
  executablePath: resolve(appDir, "node_modules/electron/dist/electron.exe"),
  args: [".", `--user-data-dir=${userData}`],
  cwd: appDir,
})
const page = await app.firstWindow({ timeout: 120000 })
const out = {}
const errors = []
page.on("console", (message) => message.type() === "error" && errors.push(message.text().slice(0, 300)))
page.on("pageerror", (error) => errors.push(String(error).slice(0, 300)))

await page.waitForSelector(".welcome", { timeout: 90000 })
await page.locator(".welcome-actions button").click()
await page.waitForSelector(".dialog-form")
await page.locator(".dialog-form .t-input input").first().fill(workspace)
await page.locator(".dialog-form .t-input input").nth(1).fill("工作区加号验收")
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".composer-box textarea", { timeout: 40000 })
await page.waitForTimeout(1200)

const workspaceRow = page.locator(".workspace-item").first()
await workspaceRow.hover()
await page.waitForTimeout(400)

out.hover = await page.evaluate(() => {
  const row = document.querySelector(".workspace-item")
  const buttons = [...row.querySelectorAll(".session-actions button")]
  return {
    count: buttons.length,
    labels: buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent.trim()),
    visible: buttons.map((button) => getComputedStyle(button).visibility),
  }
})

// 点加号：不弹对话框，直接在该工作区建一个新会话
const before = await page.evaluate(async (dir) => {
  const list = await (await fetch("/api/session")).json()
  return (list.data ?? []).filter((item) => item.location?.directory === dir).length
}, workspace)

await workspaceRow.locator(".session-add").click()
await page.waitForTimeout(1800)

out.after = await page.evaluate(async (dir) => {
  const list = await (await fetch("/api/session")).json()
  const mine = (list.data ?? []).filter((item) => item.location?.directory === dir)
  return {
    count: mine.length,
    // TDesign 的弹窗节点常驻 DOM，只认真正可见的那个
    visibleDialogs: [...document.querySelectorAll(".t-dialog")].filter((node) => {
      const style = getComputedStyle(node)
      return style.display !== "none" && style.visibility !== "hidden" && node.offsetParent !== null
    }).length,
    current: document.querySelector(".session-item.active .session-title")?.textContent?.trim() ?? null,
  }
}, workspace)
out.before = before

await page.screenshot({ path: resolve(rootDir, "docs/sidebar-workspace-add.png") })

out.errors = errors
out.failures = []
if (out.hover.count !== 2) out.failures.push("workspace hover should show two buttons")
if (!out.hover.labels.some((label) => label.includes("新建会话"))) out.failures.push("add button missing")
if (out.hover.visible.some((value) => value === "hidden")) out.failures.push("buttons not visible on hover")
if (out.after.count !== before + 1) out.failures.push("session not created")
if (out.after.visibleDialogs) out.failures.push("new session dialog should not open")

console.log(JSON.stringify(out, null, 1))
await page.evaluate(async (prefix) => {
  const list = await (await fetch("/api/session")).json()
  for (const item of (list.data ?? []).filter((entry) => (entry.title || "").startsWith(prefix))) {
    await fetch(`/api/session/${encodeURIComponent(item.id)}`, { method: "DELETE" })
  }
}, "工作区加号验收")
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
if (out.failures.length) process.exitCode = 1
