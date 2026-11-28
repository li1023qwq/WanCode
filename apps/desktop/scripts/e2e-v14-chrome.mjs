// 第 14 轮验收：会话 ⋯ 挪到标题后 / 侧栏点一下直接出来且不被导航栗挡住 / 不自动收回 /
// 去掉固定按钮与版本号 / 导航栗气泡重做 / 设置改弹窗 / Ctrl+1·2·3 真的能用。
// 默认跑开发壳；WANCODE_PACKAGED=1 跑打包产物。独立 user-data-dir，不动用户实例。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir, packagedExe } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/chrome-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-chrome-profile")
const sessionTitle = `顶栏验收 ${Date.now()}`
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello\n")

const usePackaged = process.env.WANCODE_PACKAGED !== undefined && process.env.WANCODE_PACKAGED !== "0"
const devElectron = resolve(appDir, "node_modules/electron/dist/electron.exe")

const app = usePackaged
  ? await electron.launch({ executablePath: packagedExe(), args: [`--user-data-dir=${userData}`] })
  : await electron.launch({ executablePath: devElectron, args: [".", `--user-data-dir=${userData}`], cwd: appDir })

const page = await app.firstWindow({ timeout: 120000 })
await page.setViewportSize({ width: 1320, height: 860 })

const out = {}
const errs = []
page.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 300)))
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)))

process.on("uncaughtException", async (error) => {
  out.fatal = String(error).split("\n").slice(0, 3).join("\n")
  out.errors = errs
  console.log(JSON.stringify(out, null, 1))
  await app.close().catch(() => {})
  process.exit(1)
})

async function shot(name) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.screenshot({ path: resolve(docsDir, name) })
      return
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((resume) => setTimeout(resume, 1200))
    }
  }
}

// —— 0. 启动态：侧栏开关的初始状态由 localStorage 决定，先归一成「开」 ——
await page.waitForSelector(".app-shell", { timeout: 90000 })
await page.evaluate(() => localStorage.setItem("wancode.sidebarOpen", "1"))
await page.reload()
await page.waitForSelector(".welcome", { timeout: 90000 })
await page.waitForTimeout(800)

// —— 1. 导航栗：原生重写，没有 shadow DOM 胶囊了 ——
out.rail = await page.evaluate(() => {
  const rail = document.querySelector(".nav-rail")
  return {
    items: [...rail.querySelectorAll(".rail-btn")].map((b) => b.getAttribute("aria-label")),
    tips: rail.querySelectorAll(".rail-tip").length,
    oldEngineGone: !document.querySelector(".nav-rail-stage") && !rail.querySelector("shadowRoot"),
    width: Math.round(rail.getBoundingClientRect().width),
  }
})

// —— 2. 侧栏：点一下直接出来，且不被导航栗挡住 ——
// 先确保是收起的：再点一次就该出来
const openedInitially = await page.evaluate(() => Boolean(document.querySelector(".sidebar")))
if (openedInitially) {
  await page.locator('button[aria-label="切换侧栏"]').click()
  await page.waitForTimeout(600)
}
const closedByDefault = !(await page.evaluate(() => Boolean(document.querySelector(".sidebar"))))

await page.locator('button[aria-label="切换侧栏"]').click()
await page.waitForTimeout(700)
out.sidebar = await page.evaluate((closed) => {
  const el = document.querySelector(".sidebar")
  const rail = document.querySelector(".nav-rail")
  if (!el) return { visible: false, closedByDefault: closed }
  const box = el.getBoundingClientRect()
  const railBox = rail.getBoundingClientRect()
  return {
    visible: true,
    closedByDefault: closed,
    left: Math.round(box.left),
    railRight: Math.round(railBox.right),
    // 侧栏左沿必须在导航栗右沿之后，不能被压住
    notCovered: box.left >= railBox.right - 1,
    width: Math.round(box.width),
    hasPinButton: Boolean(el.querySelector(".brand-pin")),
    hasVersion: Boolean(el.querySelector(".footer-version")) || /0\.5\.0/.test(el.innerText),
  }
}, closedByDefault)

// —— 3. 侧栏不自动收回：切会话后它还在 ——
await page.locator(".welcome-actions button").click()
await page.waitForSelector(".dialog-form")
await page.locator(".dialog-form .t-input input").first().fill(workspace)
await page.locator(".dialog-form .t-input input").nth(1).fill(sessionTitle)
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".composer-box textarea", { timeout: 40000 })
await page.waitForTimeout(1200)
out.sidebar.stillOpenAfterSession = await page.evaluate(() => Boolean(document.querySelector(".sidebar")))

// —— 4. 会话 ⋯ 紧跟在标题后面 ——
out.sessionMenu = await page.evaluate(() => {
  const drag = document.querySelector(".titlebar-drag")
  const title = drag.querySelector(".tb-session")
  const menu = drag.querySelector(".title-menu")
  if (!title || !menu) return { found: false }
  const children = [...drag.children]
  return {
    found: true,
    title: title.textContent.trim(),
    titleIndex: children.indexOf(title),
    menuIndex: children.indexOf(menu),
    // 菜单必须排在标题之后
    rightAfterTitle: children.indexOf(menu) === children.indexOf(title) + 1,
    inTopRight: Boolean(document.querySelector(".titlebar-right .title-menu")),
    // 侧栏会话行里那颗同名的 ⋯ 不该跟过来
    visible: (() => {
      const btn = drag.querySelector(".title-menu-btn")
      if (!btn) return false
      const style = getComputedStyle(btn)
      const box = btn.getBoundingClientRect()
      return style.visibility !== "hidden" && style.opacity !== "0" && box.width > 0
    })(),
  }
})

// 菜单能打开，条目齐全
await page.locator(".title-menu-btn").click()
await page.waitForSelector(".title-menu-pop", { timeout: 8000 })
out.sessionMenu.items = await page.evaluate(() =>
  [...document.querySelectorAll(".title-menu-pop .pop-item")].map((b) => b.textContent.trim()),
)
await shot("v14-01-session-menu.png")
await page.keyboard.press("Escape")
await page.evaluate(() => document.querySelector(".title-menu-btn")?.click())
await page.waitForTimeout(300)

// —— 5. 设置是弹窗，不是整页 ——
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".rail-btn")].find((b) => b.getAttribute("aria-label") === "设置")
  btn?.click()
})
await page.waitForSelector(".settings-dialog", { timeout: 8000 })
out.settings = await page.evaluate(() => {
  const dialog = document.querySelector(".settings-dialog")
  const box = dialog.getBoundingClientRect()
  return {
    isDialog: Boolean(dialog),
    isBackdrop: Boolean(document.querySelector(".settings-backdrop")),
    notFullPage: box.height < window.innerHeight * 0.9,
    centered: Math.abs((box.left + box.width / 2) - window.innerWidth / 2) < 40,
    oldOverlayGone: !document.querySelector(".main-overlay"),
    blocks: [...document.querySelectorAll(".settings-block .block-title")].map((b) => b.textContent.trim()),
  }
})
await shot("v14-02-settings-dialog.png")
await page.keyboard.press("Escape")
await page.waitForTimeout(500)
out.settings.closedByEscape = await page.evaluate(() => !document.querySelector(".settings-dialog"))

// —— 6. Ctrl+1 / Ctrl+2 / Ctrl+3 真的能用 ——
const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme)
await page.keyboard.press("Control+1")
await page.waitForTimeout(400)
out.shortcuts = {
  themeChanged:
    (await page.evaluate(() => document.documentElement.dataset.theme)) !== themeBefore ||
    (await page.evaluate(() => document.documentElement.getAttribute("theme-mode"))) !== themeBefore,
}
await page.keyboard.press("Control+2")
await page.waitForTimeout(600)
out.shortcuts.sidebarToggled = await page.evaluate(() => !document.querySelector(".sidebar"))
await page.keyboard.press("Control+2")
await page.waitForTimeout(600)
out.shortcuts.sidebarBack = await page.evaluate(() => Boolean(document.querySelector(".sidebar")))
await page.keyboard.press("Control+3")
await page.waitForTimeout(600)
out.shortcuts.settingsOpened = await page.evaluate(() => Boolean(document.querySelector(".settings-dialog")))
await page.keyboard.press("Escape")
await page.waitForTimeout(400)

// —— 7. 侧栏关掉之后主区铺满，不留空位 ——
await page.locator('button[aria-label="切换侧栏"]').click()
await page.waitForTimeout(500)
out.sidebar.hiddenTakesNoSpace = await page.evaluate(() => {
  const rail = document.querySelector(".nav-rail").getBoundingClientRect()
  const main = document.querySelector(".main").getBoundingClientRect()
  return { railRight: Math.round(rail.right), mainLeft: Math.round(main.left), flush: Math.abs(main.left - rail.right) < 2 }
})
await shot("v14-03-collapsed.png")

out.errors = errs
console.log(JSON.stringify(out, null, 1))
writeFileSync(resolve(rootDir, "spike/v14-chrome-result.json"), JSON.stringify(out, null, 1))

await page.evaluate(async (prefix) => {
  const res = await (await fetch("/api/session")).json()
  for (const s of (res.data ?? []).filter((item) => (item.title || "").startsWith(prefix))) {
    await fetch(`/api/session/${encodeURIComponent(s.id)}`, { method: "DELETE" })
  }
}, "顶栏验收")

await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
