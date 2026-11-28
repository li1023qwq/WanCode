// 已退役（2026-11-20）：本脚本断言的顶栏与输入框形态已被取代——
// 菜单/功能键/右侧面板看 spike/verify-v11-chrome.mjs，输入框（+ / 附件 / 权限 / 档位 / 发送）看 scripts/e2e-v12-composer.mjs。
// 直接跑这里会失败：.menu-title、.hub-trigger、.mode-switch-host、.composer-host 这些选择器都不存在了。保留只为对照历史断言。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir, packagedExe } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/mode-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-mode-profile")
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello\n")
execFileSync("git", ["init", "-q"], { cwd: workspace })
execFileSync("git", ["add", "note.txt"], { cwd: workspace })
execFileSync("git", ["-c", "user.email=e2e@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"], { cwd: workspace })

const app = await electron.launch({ executablePath: packagedExe(), args: [`--user-data-dir=${userData}`] })
const page = await app.firstWindow({ timeout: 120000 })
await page.setViewportSize({ width: 1360, height: 880 })
const errs = []
page.on("console", (m) => m.type() === "error" && errs.push(m.text()))
page.on("pageerror", (e) => errs.push(String(e)))

const out = {}
await page.waitForSelector(".welcome", { timeout: 90000 })
await page.locator(".welcome-actions button").click()
await page.waitForSelector(".dialog-form")
await page.locator(".dialog-form .t-input input").first().fill(workspace)
await page.locator(".dialog-form .t-input input").nth(1).fill("打包态模式验收")
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".mode-switch-host", { timeout: 30000 })
await page.waitForTimeout(3000)

out.packaged = await page.evaluate(() => {
  const items = [...document.querySelectorAll(".mode-item")]
  return {
    count: items.length,
    names: items.map((x) => x.querySelector(".mode-name")?.textContent),
    lottiePaths: items.map((x) => x.querySelectorAll("svg path").length),
    strokes: items.map((x) => getComputedStyle(x.querySelector("path")).stroke),
    trayAligned: Math.round(document.querySelector(".composer-tray").getBoundingClientRect().left) ===
      Math.round(document.querySelector(".composer-host").firstElementChild.shadowRoot.querySelector(".original-deep-agent-stage").getBoundingClientRect().left),
    noTDesignSelectInTray: !document.querySelector(".composer-meta"),
  }
})
await page.screenshot({ path: resolve(docsDir, "v08-02-packaged-mode.png") })
out.errors = errs
console.log(JSON.stringify(out, null, 1))
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
