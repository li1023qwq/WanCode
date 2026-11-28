// 已退役（2026-11-20）：本脚本断言的顶栏与输入框形态已被取代——
// 菜单/功能键/右侧面板看 spike/verify-v11-chrome.mjs，输入框（+ / 附件 / 权限 / 档位 / 发送）看 scripts/e2e-v12-composer.mjs。
// 直接跑这里会失败：.menu-title、.hub-trigger、.mode-switch-host、.composer-host 这些选择器都不存在了。保留只为对照历史断言。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir, packagedExe } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/chrome-workspace")
const devElectron = resolve(appDir, "node_modules/electron/dist/electron.exe")
// 用户可能正开着打包版 WanCode；单实例锁按 userData 目录判定，这里用独立目录，绝不去动他那个进程
const userData = resolve(tmpdir(), "wancode-e2e-chrome-profile")

rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello\n")
execFileSync("git", ["init", "-q"], { cwd: workspace })
execFileSync("git", ["add", "note.txt"], { cwd: workspace })
execFileSync("git", ["-c", "user.email=e2e@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"], { cwd: workspace })

// 默认跑开发壳；WANCODE_PACKAGED_EXE 给了就跑打包产物（不给则用 release/<版本>/win-unpacked）
const usePackaged = process.env.WANCODE_PACKAGED !== undefined && process.env.WANCODE_PACKAGED !== "0"
const app = usePackaged
  ? await electron.launch({ executablePath: packagedExe(), args: [`--user-data-dir=${userData}`] })
  : await electron.launch({ executablePath: devElectron, args: [".", `--user-data-dir=${userData}`], cwd: appDir })
const page = await app.firstWindow({ timeout: 120000 })
await page.setViewportSize({ width: 1320, height: 860 })

const errors = []
page.on("console", (m) => m.type() === "error" && errors.push(m.text()))
page.on("pageerror", (e) => errors.push(String(e)))

const out = { window: {}, chrome: {}, sidebar: {}, composer: {}, leaks: [] }

// —— 无边框：主进程窗口状态 ——
out.window.frameless = await app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0]
  return { frame: win.frame, autoHideMenuBar: win.autoHideMenuBar, resizable: win.isResizable() }
})

// —— 外框元素 ——
await page.waitForSelector(".titlebar", { timeout: 60000 })
out.chrome = await page.evaluate(() => {
  const bar = document.querySelector(".titlebar")
  const cs = getComputedStyle(bar)
  return {
    region: cs.webkitAppRegion || cs.getPropertyValue("-webkit-app-region"),
    buttons: [...bar.querySelectorAll(".tb-btn")].map((b) => (b.getAttribute("title") || b.textContent || b.getAttribute("aria-label") || "").trim()),
    winControls: bar.querySelectorAll(".tb-win").length,
    noDragRegions: [...bar.querySelectorAll("*")].filter((el) => getComputedStyle(el).webkitAppRegion === "no-drag" || getComputedStyle(el).getPropertyValue("-webkit-app-region") === "no-drag").length,
    topBarGone: !document.querySelector(".topbar"),
    height: Math.round(bar.getBoundingClientRect().height),
  }
})

// —— 窗口按钮真的走 IPC：点 UI 上的最大化，主进程状态应跟着变 ——
const maximizeBtn = page.locator('.tb-win[aria-label="最大化窗口"]')
await maximizeBtn.click()
await page.waitForTimeout(900)
const afterMaximize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())
const labelAfterMaximize = await page.evaluate(() => document.querySelector(".tb-win:nth-of-type(2)")?.getAttribute("aria-label") ?? null)
// 再点还原
await page.locator('.tb-win[aria-label="还原窗口"]').click()
await page.waitForTimeout(900)
const afterRestore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())
out.chrome.maximize = { afterMaximize, labelAfterMaximize, afterRestore }

// —— 侧栏收起 / 浮层 ——
out.sidebar.pinnedWidth = await page.evaluate(() => Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0))
await page.locator('.tb-icon[aria-label="切换侧栏"]').click()
await page.waitForTimeout(700)
out.sidebar.afterCollapse = await page.evaluate(() => ({
  collapsedClass: document.querySelector(".app-shell")?.classList.contains("sidebar-collapsed"),
  visible: Boolean(document.querySelector(".sidebar")?.offsetParent),
  mainWidth: Math.round(document.querySelector(".main")?.getBoundingClientRect().width ?? 0),
}))
await page.locator('.tb-icon[aria-label="切换侧栏"]').click()
await page.waitForTimeout(700)
out.sidebar.peek = await page.evaluate(() => {
  const el = document.querySelector(".sidebar")
  const cs = getComputedStyle(el)
  return {
    peek: el.classList.contains("is-peek"),
    position: cs.position,
    zIndex: cs.zIndex,
    visible: Boolean(el.offsetParent),
    scrim: !!document.querySelector(".peek-scrim"),
  }
})
await page.screenshot({ path: resolve(docsDir, "v06-01-peek.png") })
// 点遮罩收回
await page.locator(".peek-scrim").click({ position: { x: 700, y: 400 } })
await page.waitForTimeout(600)
out.sidebar.afterScrimClick = await page.evaluate(() => !document.querySelector(".peek-scrim"))
// 从浮层钉回去
await page.locator('.tb-icon[aria-label="切换侧栏"]').click()
await page.waitForTimeout(700)
await page.locator('.brand-pin').click()
await page.waitForTimeout(700)
out.sidebar.repin = await page.evaluate(() => ({
  stored: localStorage.getItem("wancode.sidebarPinned"),
  collapsed: document.querySelector(".app-shell")?.classList.contains("sidebar-collapsed"),
  position: getComputedStyle(document.querySelector(".sidebar")).position,
  width: Math.round(document.querySelector(".sidebar").getBoundingClientRect().width),
}))

// —— 顶栏内容去向 ——
await page.locator(".session-item").first().click()
await page.waitForTimeout(1200)
out.composer = await page.evaluate(() => ({
  metaRow: !!document.querySelector(".composer-meta"),
  agentSelect: document.querySelector(".composer-agent input")?.value ?? document.querySelector(".composer-agent")?.textContent?.trim() ?? null,
  usage: document.querySelector(".composer-usage")?.textContent ?? null,
  composerModel: (() => {
    const root = document.querySelector(".composer-host")?.firstElementChild?.shadowRoot
    const btn = root && [...root.querySelectorAll("button")].find((x) => /简单|中度|深度/.test(x.textContent || ""))
    return btn ? btn.textContent.trim().slice(0, 60) : null
  })(),
  // 0.5：会话标题与「改动」都离开顶栏，这里改成反向断言
  titlebarSessionGone: !document.querySelector(".tb-session"),
  menuTitles: [...document.querySelectorAll(".menu-title")].map((b) => b.textContent.trim()),
}))
await page.screenshot({ path: resolve(docsDir, "v06-02-chrome.png") })

// 改动从主区右上角的功能舱开
out.composer.diffOpens = await (async () => {
  await page.locator(".hub-trigger").click()
  await page.waitForTimeout(400)
  await page.locator('.hub-item:has-text("显示改动文件")').click()
  await page.waitForTimeout(1500)
  return page.evaluate(() => Boolean(document.querySelector(".t-drawer .t-drawer__content-wrapper")))
})()

// —— 泄漏检查：外框里不该出现开发者痕迹 ——
out.leaks = await page.evaluate(() => {
  const text = document.querySelector(".titlebar")?.innerText ?? ""
  return { titlebarText: text.replace(/\s+/g, " ").trim(), hasHttp: /https?:\/\//.test(text), hasBaseUrl: /baseUrl|127\.0\.0\.1/.test(text) }
})

out.errors = errors
console.log(JSON.stringify(out, null, 2))
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
