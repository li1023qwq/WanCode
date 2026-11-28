// 打包产物冒烟：确认 win-unpacked 里跑起来的是这一版，且新 UI（思考强度滑杆、工作区加号）在包里生效。
import { rmSync } from "node:fs"
import { resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, releasePath, rootDir } from "./paths.mjs"

const exe = resolve(releasePath("win-unpacked", "WanCode.exe"))
rmSync(resolve(tmpdir(), "wancode-e2e-packaged-smoke"), { recursive: true, force: true })

// 打包版要走它自己的启动参数，传额外的 --user-data-dir 会让进程直接退出
const app = await electron.launch({ executablePath: exe })
const errors = []
const result = {}

try {
  const page = await app.firstWindow({ timeout: 120000 })
  page.on("console", (message) => message.type() === "error" && errors.push(message.text().slice(0, 300)))
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 300)))

  await page.waitForSelector(".welcome", { timeout: 120000 })
  result.version = await page.evaluate(async () => {
    const res = await fetch("/wancode/meta")
    return (await res.json()).version
  })

  // 关于页要显示同一个版本号
  await page.locator(".nav-rail [aria-label='关于']").click()
  await page.waitForSelector(".about", { timeout: 15000 })
  result.aboutText = (await page.locator(".about-meta").innerText()).replace(/\s+/g, " ").slice(0, 120)
  await page.screenshot({ path: resolve(docsDir, "effort-brain-packaged-about.png") })
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)

  // 思考强度滑杆：包里的 UI 必须带新版控件
  const chip = page.locator(".bar-right .bar-chip:not(.is-model)")
  result.hasThinkingChip = Boolean(await chip.count())
  if (result.hasThinkingChip) {
    await chip.click()
    await page.waitForSelector(".effort-pop [role=slider]", { timeout: 15000 })
    result.slider = await page.evaluate(() => {
      const control = document.querySelector(".effort-control")
      return {
        max: control?.getAttribute("aria-valuemax"),
        valuetext: control?.getAttribute("aria-valuetext"),
        brain: Boolean(document.querySelector(".effort-brain .brain-shell")),
        stopWords: document.querySelectorAll(".effort-stops span").length,
      }
    })
    await page.screenshot({ path: resolve(docsDir, "effort-brain-packaged-slider.png") })
    await page.keyboard.press("Escape")
  }

  // 工作区行 hover 出的加号
  const workspaceRow = page.locator(".workspace-item").first()
  if (await workspaceRow.count()) {
    await workspaceRow.hover()
    await page.waitForTimeout(400)
    result.workspaceActions = await page.evaluate(() => {
      const row = document.querySelector(".workspace-item")
      return [...row.querySelectorAll(".session-actions button")].map((button) => button.getAttribute("aria-label"))
    })
  }
} finally {
  await app.close()
}

result.errors = errors
result.failures = []
if (result.version !== "0.6.1") result.failures.push("packaged version mismatch")
if (!result.aboutText?.includes("0.6.1")) result.failures.push("about dialog version missing")
if (result.hasThinkingChip && !result.slider?.brain) result.failures.push("brain slider missing in package")
if (result.hasThinkingChip && result.slider?.stopWords) result.failures.push("stop words still present")
if (result.workspaceActions && result.workspaceActions.length !== 2) result.failures.push("workspace actions not two")

console.log(JSON.stringify(result, null, 1))
if (result.failures.length) process.exitCode = 1
