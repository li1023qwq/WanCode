// 已退役（2026-11-20）：本脚本断言的顶栏与输入框形态已被取代——
// 菜单/功能键/右侧面板看 spike/verify-v11-chrome.mjs，输入框（+ / 附件 / 权限 / 档位 / 发送）看 scripts/e2e-v12-composer.mjs。
// 直接跑这里会失败：.menu-title、.hub-trigger、.mode-switch-host、.composer-host 这些选择器都不存在了。保留只为对照历史断言。
// 第 3 步验收：顶栏菜单 / 视图历史 / 功能舱。
// 默认跑开发壳（apps/desktop + 已构建的 ui/dist）；WANCODE_PACKAGED=1 跑打包产物。
// 用户可能正开着打包版 WanCode，所以一律用独立 --user-data-dir，绝不去动他的进程。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir, packagedExe } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/topbar-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-topbar-profile")
// 会话标题带时间戳，免得多次运行的同名会话让定位歧义；结尾统一清理本轮系列遗留的验收会话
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

const errs = []
page.on("console", (m) => m.type() === "error" && errs.push(m.text()))
page.on("pageerror", (e) => errs.push(String(e)))

const out = {}

// 中断时也要看到已经跑出来的断言结果，不然每次都要从头再来一遍
process.on("uncaughtException", (error) => {
  console.log(JSON.stringify(out, null, 1))
writeFileSync(resolve(rootDir, "spike/v09-e2e-result.json"), JSON.stringify(out, null, 1))
  console.error("E2E 中断:", String(error).split("\n")[0])
  app.close().catch(() => {})
  process.exit(1)
})

/** 点导航栗里的某一项（图标在 shadow DOM 里，只能钻进去点；按钮上带 data-item） */
async function clickRail(id) {
  await page.evaluate((item) => {
    const root = document.querySelector(".nav-rail-stage")?.firstElementChild?.shadowRoot
    if (!root) throw new Error("导航栗未挂载")
    const btn = root.querySelector(`.ft-trigger[data-item="${item}"]`)
    if (!btn) throw new Error(`导航栗里找不到「${item}」`)
    btn.click()
  }, id)
}

/**
 * 顶栏菜单：按菜单标题 + 条目文字点一项。
 * 用 dispatchEvent 而不是真点击：DOM 菜单栏会因鼠标划过别的标题而切换当前菜单
 * （原生菜单栏就是这么设计的），真鼠标在两次点击之间的移动路径会把状态带跑。
 */
async function clickMenuItem(menuTitle, itemLabel) {
  const cell = page.locator(".menu-cell").filter({ has: page.locator(`.menu-title:text-is("${menuTitle}")`) })
  await cell.locator(".menu-title").dispatchEvent("click")
  await cell.locator(".menu-pop").waitFor({ timeout: 15000 })
  await cell.locator(".menu-pop .menu-item", { hasText: itemLabel }).dispatchEvent("click")
  await page.waitForTimeout(700)
}

/** 只打开某个菜单、不点条目，返回它的条目文本 */
async function openMenu(menuTitle) {
  const cell = page.locator(".menu-cell").filter({ has: page.locator(`.menu-title:text-is("${menuTitle}")`) })
  await cell.locator(".menu-title").dispatchEvent("click")
  await cell.locator(".menu-pop").waitFor({ timeout: 15000 })
  return cell
}

/**
 * 截图落盘。docs/ 下同名文件覆盖时偶发 UNKNOWN（杀软/索引器正在扫那张图），
 * 重试两次就过，不值得为它让整个验收中断。
 */
async function shot(page, name) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.screenshot({ path: resolve(docsDir, name) })
      return
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((resume) => setTimeout(resume, 1500))
    }
  }
}

// —— 1. 顶栏结构 ——
await page.waitForSelector(".titlebar", { timeout: 90000 })
await page.waitForSelector(".welcome", { timeout: 90000 })
out.titlebar = await page.evaluate(() => {
  const bar = document.querySelector(".titlebar")
  const seq = [...bar.querySelectorAll(".tb-btn, .menu-title")]
    .map((el) => (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim())
    .filter(Boolean)
  return {
    seq,
    menuTitles: [...bar.querySelectorAll(".menu-title")].map((b) => b.textContent.trim()),
    winControls: bar.querySelectorAll(".tb-win").length,
    sessionTitleGone: !bar.querySelector(".tb-session") && !bar.querySelector(".titlebar-title"),
    brandGone: !bar.querySelector(".tb-brand") && !bar.querySelector(".tb-icon svg + span"),
    dragArea: Boolean(bar.querySelector(".titlebar-drag")),
    barRegion: getComputedStyle(bar).webkitAppRegion,
    leftRegion: getComputedStyle(bar.querySelector(".titlebar-left")).webkitAppRegion,
  }
})

// —— 2. 建一个会话，功能舱与菜单条目应随之可用 ——
await page.locator(".welcome-actions button").click()
await page.waitForSelector(".dialog-form")
await page.locator(".dialog-form .t-input input").first().fill(workspace)
await page.locator(".dialog-form .t-input input").nth(1).fill(sessionTitle)
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".hub-trigger", { timeout: 40000 })
await page.waitForTimeout(1500)

await page.locator(".hub-trigger").click()
await page.waitForTimeout(500)
out.hub = await page.evaluate(() => ({
  items: [...document.querySelectorAll(".hub-item")].map((b) => b.textContent.trim()),
  hasTerminalItem: [...document.querySelectorAll(".hub-item")].some((b) => /终端/.test(b.textContent)),
  lottieIcons: [...document.querySelectorAll(".hub-item .lottie-icon svg")].length,
  trigger: (() => {
    const el = document.querySelector(".hub-trigger")
    const r = el.getBoundingClientRect()
    const main = document.querySelector(".main").getBoundingClientRect()
    return { w: Math.round(r.width), rightGap: Math.round(main.right - r.right), topGap: Math.round(r.top - main.top) }
  })(),
}))

// 「打开工作区文件夹」要有真凭据，但不能真的弹一堆资源管理器窗口：
// 在主进程里换掉 shell.openPath，只记录参数并返回成功（main.js 用的是同一个 shell 对象）。
await app.evaluate(({ shell }) => {
  globalThis.__openPathCalls = []
  shell.openPath = async (p) => {
    globalThis.__openPathCalls.push(p)
    return ""
  }
})

await page.locator(".hub-item", { hasText: "打开工作区文件夹" }).click()
await page.waitForTimeout(800)
out.hub.openCalled = await app.evaluate(() => globalThis.__openPathCalls)
out.hub.panelClosedAfterRun = await page.evaluate(() => document.querySelectorAll(".hub-panel").length === 0)

// 目录白名单与失败分支：文件、不存在、空串都不能被打开
out.hub.guards = await page.evaluate(async (paths) => {
  const shell = window.wancodeShell
  return {
    file: await shell.openDirectory(paths.file),
    missing: await shell.openDirectory(paths.missing),
    empty: await shell.openDirectory("   "),
  }
}, { file: join(workspace, "note.txt"), missing: join(workspace, "nope-nope") })
out.hub.openCalledAfterGuards = await app.evaluate(() => globalThis.__openPathCalls)

// —— 3. 菜单：打开 / 划过切换 / Esc 关闭 / 内容真实 ——
await openMenu("文件")
await page.waitForTimeout(300)
out.menus = await page.evaluate(() => ({
  fileItems: [...document.querySelectorAll(".menu-pop .menu-item")].map((b) => ({
    label: b.textContent.replace(/\s+/g, " ").trim(),
    disabled: b.disabled,
  })),
  popRegion: (() => {
    const pop = document.querySelector(".menu-pop")
    let el = pop
    while (el) {
      if (getComputedStyle(el).webkitAppRegion === "no-drag") return "no-drag"
      el = el.parentElement
    }
    return "drag"
  })(),
}))
await page.locator('.menu-title:has-text("视图")').dispatchEvent("mouseenter")
await page.waitForTimeout(300)
out.menus.hoverSwitch = await page.evaluate(() => ({
  openTitle: document.querySelector(".menu-title.is-open")?.textContent.trim(),
  viewItems: [...document.querySelectorAll(".menu-pop .menu-item")].map((b) => b.textContent.replace(/\s+/g, " ").trim()),
}))
await page.keyboard.press("Escape")
await page.waitForTimeout(250)
out.menus.escCloses = await page.evaluate(() => document.querySelectorAll(".menu-pop").length === 0)

// 视图 > 切换侧栏 是真动作：主区宽度应变宽
const widthBefore = await page.evaluate(() => Math.round(document.querySelector(".main").getBoundingClientRect().width))
await clickMenuItem("视图", "切换侧栏")
const widthAfter = await page.evaluate(() => Math.round(document.querySelector(".main").getBoundingClientRect().width))
out.menus.toggleSidebarWorks = { widthBefore, widthAfter }
await clickMenuItem("视图", "切换侧栏")

// 帮助 > 关于 WanCode
await clickMenuItem("帮助", "关于 WanCode")
out.menus.aboutOpens = await page.evaluate(() => {
  const dialog = [...document.querySelectorAll(".t-dialog__header")].find((h) => /关于 WanCode/.test(h.textContent))
  return Boolean(dialog)
})
await page.keyboard.press("Escape")
await page.waitForTimeout(700)
out.menus.aboutClosed = await page.evaluate(() => {
  const headers = [...document.querySelectorAll(".t-dialog__header")].filter((h) => /关于 WanCode/.test(h.textContent))
  return headers.every((h) => !h.offsetParent)
})

// 帮助 > 第三方声明：直接展开那份文本
await clickMenuItem("帮助", "第三方声明")
out.menus.noticeOpens = await page.evaluate(() => {
  const doc = document.querySelector(".about-doc")
  return { shown: Boolean(doc), head: (doc?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40) }
})
await page.keyboard.press("Escape")
await page.waitForTimeout(700)

// —— 4. 编辑菜单：动作要落在真正聚焦的那个输入区上 ——
// composer 的 textarea 在 open shadow DOM 里；这里直接钻进去 focus()，再用键盘输入，
// 比让 Playwright 去点一个影子里的元素稳。只测 全选 / 撤销：不动系统剪贴板，不给用户机器留副作用。
const taInfo = await page.evaluate(() => {
  const host = document.querySelector(".composer-host")
  const root = host?.firstElementChild?.shadowRoot
  const ta = root?.querySelector("textarea")
  if (!ta) return { found: false, host: Boolean(host), shadow: Boolean(root) }
  ta.focus()
  return { found: true, cls: ta.className, value: ta.value }
})
await page.keyboard.type("全选验收 abcdef")
const beforeEdit = await page.evaluate(() => {
  const ta = document.querySelector(".composer-host")?.firstElementChild?.shadowRoot?.querySelector("textarea")
  return ta ? { start: ta.selectionStart, end: ta.selectionEnd, len: ta.value.length } : null
})
await clickMenuItem("编辑", "全选")
const afterSelectAll = await page.evaluate(() => {
  const ta = document.querySelector(".composer-host")?.firstElementChild?.shadowRoot?.querySelector("textarea")
  const active = document.activeElement
  return ta
    ? { start: ta.selectionStart, end: ta.selectionEnd, len: ta.value.length, focused: active === ta || active?.shadowRoot?.activeElement === ta }
    : null
})
await clickMenuItem("编辑", "撤销")
const afterUndo = await page.evaluate(() => {
  const ta = document.querySelector(".composer-host")?.firstElementChild?.shadowRoot?.querySelector("textarea")
  return ta?.value ?? null
})
out.edit = { taInfo, beforeEdit, afterSelectAll, afterUndo }
await page.evaluate(() => {
  const ta = document.querySelector(".composer-host")?.firstElementChild?.shadowRoot?.querySelector("textarea")
  if (!ta) return
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set
  setter.call(ta, "")
  ta.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
})
await page.waitForTimeout(400)

// —— 5. 视图历史：会话 × 覆盖层 ——
const hist = {}
hist.afterCreate = await page.evaluate(() => ({ canBack: !document.querySelector('.tb-nav[aria-label="后退"]').disabled, canForward: !document.querySelector('.tb-nav[aria-label="前进"]').disabled }))
await clickRail("settings")
await page.waitForTimeout(900)
hist.settingsOpen = await page.evaluate(() => ({
  overlay: Boolean(document.querySelector(".main-overlay")),
  hubHiddenWhileSettings: !document.querySelector(".hub-trigger"),
}))
await page.locator('.tb-nav[aria-label="后退"]').click()
await page.waitForTimeout(1200)
hist.afterBack = await page.evaluate(() => ({ overlay: Boolean(document.querySelector(".main-overlay")) }))
await page.locator('.tb-nav[aria-label="前进"]').click()
await page.waitForTimeout(1200)
hist.afterForward = await page.evaluate(() => ({ overlay: Boolean(document.querySelector(".main-overlay")) }))
// 退回两次：先离开设置覆盖层，再回到欢迎页（没有会话）
await page.locator('.tb-nav[aria-label="后退"]').click()
await page.waitForTimeout(1000)
await page.locator('.tb-nav[aria-label="后退"]').click()
await page.waitForTimeout(1200)
hist.backToWelcome = await page.evaluate(() => ({
  welcome: Boolean(document.querySelector(".welcome")),
  overlay: Boolean(document.querySelector(".main-overlay")),
  session: Boolean(document.querySelector(".composer-host")),
}))
await page.locator('.tb-nav[aria-label="前进"]').click()
await page.waitForTimeout(1500)
hist.forwardToSession = await page.evaluate(() => ({
  welcome: Boolean(document.querySelector(".welcome")),
  session: Boolean(document.querySelector(".composer-host")),
  title: document.querySelector(".session-item.active .session-title")?.textContent?.trim(),
}))
out.history = hist

// —— 6. 功能舱 > 显示改动文件 ——
await page.locator(".hub-trigger").click()
await page.waitForTimeout(400)
await page.locator(".hub-item", { hasText: "显示改动文件" }).click()
await page.waitForTimeout(1800)
out.hub.diffDrawer = await page.evaluate(() => Boolean(document.querySelector(".t-drawer__content-wrapper")))
await page.keyboard.press("Escape")
await page.waitForTimeout(800)

// —— 7. 泄漏检查：顶栏与功能舱文本 ——
out.leaks = await page.evaluate(() => {
  const text = `${document.querySelector(".titlebar")?.innerText ?? ""} ${document.querySelector(".action-hub")?.innerText ?? ""}`
  return {
    text: text.replace(/\s+/g, " ").trim(),
    hasHttp: /https?:\/\//.test(text),
    hasLocal: /baseUrl|127\.0\.0\.1|localhost/.test(text),
  }
})

await shot(page, "v09-01-topbar.png")
await page.locator(".hub-trigger").click()
await page.waitForTimeout(400)
await shot(page, "v09-02-hub.png")
await openMenu("视图")
await page.waitForTimeout(300)
await shot(page, "v09-03-menu.png")
await page.keyboard.press("Escape")
await page.waitForTimeout(300)

// 浅色截图：栗上主题项是第一颗，dark → system → light 点两次
async function clickTheme() {
  await page.evaluate(() => {
    const root = document.querySelector(".nav-rail-stage")?.firstElementChild?.shadowRoot
    root?.querySelector('.ft-trigger[data-item="theme"]')?.click()
  })
  await page.waitForTimeout(900)
}
await clickTheme()
await clickTheme()
out.theme = await page.evaluate(() => ({
  mode: document.documentElement.dataset.theme,
  tdesign: document.documentElement.getAttribute("theme-mode"),
  scheme: document.documentElement.style.colorScheme,
}))
await shot(page, "v09-04-light.png")
await clickTheme()
out.themeBackToDark = await page.evaluate(() => document.documentElement.dataset.theme)

out.errors = errs

// 清理：删掉本系列验收留下的会话，不给用户的侧栏留垃圾
out.cleanup = await page.evaluate(async (prefix) => {
  const res = await fetch("/api/session").then((r) => r.json())
  const targets = (res.data ?? []).filter((s) => (s.title || "").startsWith(prefix))
  const deleted = []
  for (const s of targets) {
    const r = await fetch(`/api/session/${encodeURIComponent(s.id)}`, { method: "DELETE" })
    deleted.push({ id: s.id, status: r.status })
  }
  return { count: targets.length, deleted }
}, "顶栏验收")

console.log(JSON.stringify(out, null, 1))
writeFileSync(resolve(rootDir, "spike/v09-e2e-result.json"), JSON.stringify(out, null, 1))
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
