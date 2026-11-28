// 第 18 轮细节验收：级联主菜单 / 输入框二级菜单 / 多实例标签与面板布局键内收 /
// 文件页新建与复制 / 新建会话目录选择 / 错误文案收敛 / 菜单键盘与焦点。
// Electron、profile 与引擎数据全部隔离，只创建带固定前缀的临时会话，结束后清理。
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { setTimeout as delay } from "node:timers/promises"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir } from "./paths.mjs"

const stamp = Date.now()
const prefix = `细节验收 ${stamp}`
const workspace = resolve(rootDir, "spike/details-workspace")
const userData = resolve(tmpdir(), `wancode-e2e-details-profile-${stamp}`)
const engineHome = resolve(tmpdir(), `wancode-e2e-details-engine-${stamp}`)

for (const path of [workspace, userData, engineHome]) rmSync(path, { recursive: true, force: true })
mkdirSync(join(workspace, "src"), { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello details\n")
writeFileSync(join(workspace, "src", "app.ts"), "export const x = 1\n")

const app = await electron.launch({
  executablePath: resolve(appDir, "node_modules/electron/dist/electron.exe"),
  args: [".", `--user-data-dir=${userData}`],
  cwd: appDir,
  env: { ...process.env, WANCODE_ENGINE_HOME: engineHome },
})
const page = await app.firstWindow({ timeout: 120000 })
await page.setViewportSize({ width: 1320, height: 880 })

const t0 = Date.now()
const out = { checks: {}, failures: [], timeline: {} }
const errors = []
const badResponses = []
let fatal = ""

function mark(name) {
  out.timeline[name] = Date.now() - t0
}

page.on("console", (message) => message.type() === "error" && errors.push(`${Date.now() - t0} ${message.text().slice(0, 400)}`))
page.on("pageerror", (error) => errors.push(`${Date.now() - t0} ${String(error).slice(0, 400)}`))
page.on("response", (response) => {
  if (response.status() >= 400) badResponses.push(`${Date.now() - t0} ${response.status()} ${new URL(response.url()).pathname}`)
})

function check(name, value, detail) {
  out.checks[name] = Boolean(value)
  if (detail !== undefined) out[name] = detail
  if (!value && !out.failures.includes(name)) out.failures.push(name)
}

async function shot(name) {
  await page.screenshot({ path: resolve(docsDir, name) })
}

async function tabLabels() {
  return page.locator(".panel-tab").evaluateAll((buttons) => buttons.map((b) => b.textContent.trim()))
}

async function ptyCount() {
  return page.evaluate(async (directory) => {
    const res = await fetch(`/api/pty?location[directory]=${encodeURIComponent(directory)}`)
    const body = await res.json()
    return (body.data ?? []).length
  }, workspace)
}

// 原生选择框：按 properties 区分文件 / 目录，并记录每次调用
await app.evaluate(
  ({ dialog }, paths) => {
    globalThis.__pickModes = []
    dialog.showOpenDialog = async (_parent, options) => {
      const properties = options?.properties ?? []
      globalThis.__pickModes.push({ properties, title: options?.title ?? "" })
      const dirOnly = properties.includes("openDirectory") && !properties.includes("openFile")
      return { canceled: false, filePaths: [dirOnly ? paths.dir : paths.file] }
    }
  },
  { dir: workspace, file: join(workspace, "note.txt") },
)

try {
  // —— 1. 新建会话：错误文案收敛 + 目录选择 ——
  await page.waitForSelector(".welcome", { timeout: 90000 })
  await page.locator(".welcome-actions button").click()
  await page.waitForSelector(".dialog-form")

  const dirInput = page.locator(".dialog-form .t-input input").first()
  await dirInput.fill("D:\\wancode-not-exists\\nope")
  await page.locator(".dialog-form .t-input input").nth(1).fill(prefix)
  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".t-message", { timeout: 20000 })
  const errorText = await page.locator(".t-message").first().innerText()
  check("errorIsHuman", !/HTTP|\/api\/|LocationNotFound|json/i.test(errorText), { errorText })

  await page.locator(".dir-pick").click()
  await delay(400)
  const picked = await dirInput.inputValue()
  const pickModes = await app.evaluate(() => globalThis.__pickModes)
  check("dirPickerFilled", picked === workspace, { picked, pickModes })

  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".composer-box textarea", { timeout: 60000 })
  await delay(1200)
  mark("sessionCreated")
  check("sessionCreated", Boolean(await page.locator(".composer-box textarea").count()))

  // —— 2. 主菜单：一级分组 + 右侧二级浮层 + 键盘与焦点 ——
  await page.locator(".composer-box textarea").click()
  await page.keyboard.type("菜单焦点验收")
  await delay(200)

  await page.locator('.titlebar button[aria-label="主菜单"]').click()
  await page.waitForSelector(".am-pop")
  const menuShape = await page.evaluate(() => {
    const pop = document.querySelector(".am-pop")
    const groups = [...pop.querySelectorAll(".am-group")]
    const sub = pop.querySelector(".am-sub")
    const first = groups[0]?.getBoundingClientRect()
    const rect = sub?.getBoundingClientRect()
    return {
      groups: groups.map((b) => b.textContent.trim()),
      subVisible: Boolean(sub),
      subRightOfRail: Boolean(first && rect && rect.left >= first.right - 1),
      subText: sub?.innerText.replace(/\s+/g, " ").trim().slice(0, 80) ?? "",
      popWidth: Math.round(pop.getBoundingClientRect().width),
      subWidth: Math.round(rect?.width ?? 0),
    }
  })
  check("menuCascades", menuShape.subVisible && menuShape.subRightOfRail, menuShape)

  await page.locator(".am-group", { hasText: "视图" }).hover()
  await delay(200)
  const viewSub = await page.locator(".am-sub").innerText()
  check("menuHoverSwitches", viewSub.includes("切换侧栏"), { viewSub: viewSub.replace(/\s+/g, " ").slice(0, 160) })

  await page.locator(".am-group").first().focus()
  await page.keyboard.press("ArrowRight")
  const focusInSub = await page.evaluate(() => Boolean(document.activeElement?.closest?.(".am-items")))
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Escape")
  const focusBackOnGroup = await page.evaluate(() => Boolean(document.activeElement?.closest?.(".am-group")))
  await page.keyboard.press("Escape")
  await delay(200)
  const menuClosed = (await page.locator(".am-pop").count()) === 0
  const focusRestored = await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA")
  check("menuKeyboard", focusInSub && focusBackOnGroup && menuClosed && focusRestored, {
    focusInSub,
    focusBackOnGroup,
    menuClosed,
    focusRestored,
  })

  // 编辑 → 全选：动作必须打在原来的输入框上
  await page.locator('.titlebar button[aria-label="主菜单"]').click()
  await page.locator(".am-group", { hasText: "编辑" }).click()
  await page.waitForTimeout(200)
  await page.locator(".am-item", { hasText: "全选" }).click()
  await delay(200)
  const selectAll = await page.evaluate(() => {
    const ta = document.querySelector(".composer-box textarea")
    return {
      focused: document.activeElement === ta,
      start: ta.selectionStart,
      end: ta.selectionEnd,
      length: ta.value.length,
    }
  })
  check("editMenuKeepsFocus", selectAll.focused && selectAll.start === 0 && selectAll.end === selectAll.length, selectAll)
  await page.keyboard.press("Backspace")
  await delay(200)

  // —— 3. 输入框 +：一级列表 + 右侧二级浮层 ——
  await page.locator('.bar-btn[aria-label="添加"]').click()
  await page.waitForSelector(".plus-pop")
  const plusShape = await page.evaluate(() => {
    const pop = document.querySelector(".plus-pop")
    const row = pop.querySelector(".plus-row")
    const sub = pop.querySelector(".plus-sub")
    const rr = row?.getBoundingClientRect()
    const sr = sub?.getBoundingClientRect()
    return {
      rows: [...pop.querySelectorAll(".plus-row")].map((b) => b.textContent.trim()),
      subRightOfRow: Boolean(rr && sr && sr.left >= rr.right - 1),
      options: [...(sub?.querySelectorAll(".opt-row .opt-name") ?? [])].map((e) => e.textContent.trim()),
    }
  })
  check("composerCascades", plusShape.subRightOfRow && plusShape.options.length > 0, plusShape)

  await page.locator(".plus-row", { hasText: "专家" }).hover()
  await delay(200)
  const expertOptions = await page.locator(".plus-sub .opt-name").evaluateAll((nodes) => nodes.map((n) => n.textContent.trim()))
  check("composerHoverSwitches", expertOptions.length > 0, { expertOptions })
  await shot("v18-02-plus.png")

  await page.keyboard.press("Escape")
  await delay(200)
  const plusClosed = (await page.locator(".plus-pop").count()) === 0
  const composerFocus = await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA")
  check("composerEscFocus", plusClosed && composerFocus, { plusClosed, composerFocus })

  // 权限 chip 在左簇：二级浮层必须贴着它左对齐，不能跟模型菜单一起右对齐
  await page.locator(".bar-left .bar-chip", { hasText: "请求批准" }).click()
  await page.waitForSelector(".permission-pop")
  const permissionPos = await page.evaluate(() => {
    const chip = document.querySelector(".bar-left .bar-chip")
    const pop = document.querySelector(".permission-pop")
    const chipRect = chip.getBoundingClientRect()
    const popRect = pop.getBoundingClientRect()
    return {
      chipLeft: Math.round(chipRect.left),
      popLeft: Math.round(popRect.left),
      delta: Math.round(popRect.left - chipRect.left),
      popAboveChip: popRect.bottom <= chipRect.top,
    }
  })
  check("permissionPopoverLeft", Math.abs(permissionPos.delta) <= 12 && permissionPos.popAboveChip, permissionPos)
  await shot("v18-05-permission.png")
  await page.keyboard.press("Escape")
  await delay(200)
  mark("composerDone")

  // —— 4. 面板：布局键内收、无启动卡、+ 可重复新建 ——
  await page.locator('.top-actions button[aria-label="工作区文件"]').click()
  await page.waitForSelector(".side-panel")
  await delay(500)
  const layoutShape = await page.evaluate(() => {
    const head = document.querySelector(".panel-head")
    const panelLabels = [...head.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))
    const titlebarLabels = [...document.querySelectorAll(".titlebar-right button")].map((b) => b.getAttribute("aria-label"))
    return {
      panelLabels,
      titlebarLabels,
      launchCards: document.querySelectorAll(".panel-launch, .launch-card").length,
      tabs: [...document.querySelectorAll(".panel-tab")].map((b) => b.textContent.trim()),
    }
  })
  check(
    "layoutButtonsInPanel",
    layoutShape.panelLabels.includes("分栏显示面板") &&
      layoutShape.panelLabels.includes("整屏显示面板") &&
      !layoutShape.titlebarLabels.includes("分栏显示面板") &&
      !layoutShape.titlebarLabels.includes("整屏显示面板"),
    layoutShape,
  )
  check("noLaunchCards", layoutShape.launchCards === 0, layoutShape)

  await page.locator('.top-actions button[aria-label="新建标签"]').click()
  const addMenu = await page.locator(".top-add .pop-item").allInnerTexts()
  check("addMenuListsAll", addMenu.some((text) => text.includes("工作区文件")) && addMenu.some((text) => text.includes("终端")), { addMenu })
  await page.locator(".top-add .pop-item", { hasText: "工作区文件" }).click()
  await delay(500)
  const twoFiles = await tabLabels()
  check("duplicateFilesTab", twoFiles.length === 2 && twoFiles[1].includes("工作区文件 2"), { twoFiles })

  for (let index = 0; index < 2; index++) {
    await page.locator('.top-actions button[aria-label="新建标签"]').click()
    await page.locator(".top-add .pop-item", { hasText: "终端" }).click()
    await delay(1500)
  }
  const fourTabs = await tabLabels()
  const ptys = await ptyCount()
  check("duplicateTerminalTabs", fourTabs.length === 4 && ptys === 2, { fourTabs, ptys })

  await page.locator('.side-panel button[aria-label="整屏显示面板"]').click()
  await delay(400)
  const full = await page.evaluate(() => ({
    isFull: document.querySelector(".side-panel")?.classList.contains("is-full") ?? false,
    chatVisible: getComputedStyle(document.querySelector(".chat-col")).display !== "none",
  }))
  check("fullPanel", full.isFull && !full.chatVisible, full)
  await page.locator('.side-panel button[aria-label="分栏显示面板"]').click()
  await delay(400)
  const split = await page.evaluate(() => !document.querySelector(".side-panel")?.classList.contains("is-full"))
  check("splitPanel", split)

  mark("tabsDone")
  await shot("v18-03-tabs.png")

  const terminalTabs = page.locator(".panel-tab-wrap").filter({ hasText: "终端" })
  while ((await terminalTabs.count()) > 0) {
    const first = terminalTabs.first()
    await first.hover()
    await first.locator(".panel-tab-close").click()
    await delay(500)
  }
  const ptysAfterClose = await ptyCount()
  check("ptyCleanup", ptysAfterClose === 0, { ptysAfterClose })

  // —— 5. 文件页：新建文件 / 新建文件夹 / 刷新 / 复制路径 ——
  await page.locator(".panel-tab-wrap", { hasText: "工作区文件" }).first().click()
  await delay(600)
  const pane = page.locator(".panel-pane:visible")

  await pane.locator('.files-tool[aria-label="新建文件或文件夹"]').click()
  await page.waitForSelector(".files-new-pop")
  const newMenu = await page.locator(".files-new-item").allInnerTexts()
  await page.getByRole("menuitem", { name: "新建文件夹…", exact: true }).click()
  await page.waitForSelector(".files-create")
  await shot("v18-04-files-create.png")
  await pane.locator(".files-create-row input").fill("newdir")
  await pane.locator(".files-create-row input").press("Enter")
  await delay(900)
  check("folderCreated", existsSync(join(workspace, "newdir")), { newMenu, exists: existsSync(join(workspace, "newdir")) })

  // 同名冲突：界面上是人话，不带 HTTP / JSON
  await pane.locator('.files-tool[aria-label="新建文件或文件夹"]').click()
  await page.getByRole("menuitem", { name: "新建文件…", exact: true }).click()
  await page.waitForSelector(".files-create")
  await pane.locator(".files-create-row input").fill("note.txt")
  await pane.locator(".files-create-row input").press("Enter")
  await delay(700)
  const createError = await pane.locator(".files-create-error").innerText()
  check("createErrorHuman", createError.includes("同名") && !/HTTP|json/i.test(createError), { createError })
  await page.keyboard.press("Escape")
  await delay(200)

  // 目录行悬停「+」：在 src 里新建文件，创建后自动展开并预览
  const srcRow = pane
    .locator(".files-row")
    .filter({ has: pane.locator(".files-row-name", { hasText: /^src$/ }) })
  await srcRow.hover()
  await srcRow.locator(".files-row-new").click()
  await page.waitForSelector(".files-new-pop")
  await page.getByRole("menuitem", { name: "新建文件…", exact: true }).click()
  await pane.locator(".files-create-row input").fill("hello.ts")
  await pane.locator(".files-create-row input").press("Enter")
  await delay(1200)
  const previewPath = await pane.locator(".files-preview-path").innerText().catch(() => "")
  const expanded = await srcRow.getAttribute("aria-expanded")
  check("fileCreatedInDir", existsSync(join(workspace, "src", "hello.ts")) && previewPath === "src/hello.ts", {
    exists: existsSync(join(workspace, "src", "hello.ts")),
    previewPath,
    expanded,
  })

  // 刷新信号：点击后必须再走一次 fs/list
  await page.evaluate(() => {
    window.__fsList = 0
    const original = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (String(input).includes("/api/fs/list")) window.__fsList += 1
      return original(input, init)
    }
  })
  await pane.locator('.files-tool[aria-label="刷新目录"]').click()
  await delay(900)
  const fsListCalls = await page.evaluate(() => window.__fsList)
  check("refreshReloads", fsListCalls > 0, { fsListCalls })

  // 复制相对路径
  await pane
    .locator(".files-row")
    .filter({ has: pane.locator(".files-row-name", { hasText: /^note\.txt$/ }) })
    .click()
  await delay(700)
  await pane.locator(".files-copy").click()
  await delay(300)
  const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText())
  const copyLabel = await pane.locator(".files-copy").innerText()
  check("copyRelativePath", clipboard === "note.txt" && copyLabel.includes("已复制"), { clipboard, copyLabel })
  mark("filesDone")

  // —— 6. 菜单截图（级联形态） ——
  await page.locator('.titlebar button[aria-label="主菜单"]').click()
  await page.locator(".am-group", { hasText: "视图" }).hover()
  await delay(300)
  await shot("v18-01-menu.png")
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")

  // 清理本系列验收会话：先关当前会话，避免删除事件触发对已删会话的刷新
  mark("cleanupStart")
  await page.locator('.titlebar button[aria-label="会话菜单"]').click()
  await page.getByRole("menuitem", { name: "关闭当前会话", exact: true }).click()
  await delay(400)
  out.cleanup = await page.evaluate(async (titlePrefix) => {
    const res = await (await fetch("/api/session")).json()
    const targets = (res.data ?? []).filter((s) => (s.title || "").startsWith(titlePrefix))
    for (const session of targets) await fetch(`/api/session/${encodeURIComponent(session.id)}`, { method: "DELETE" })
    return targets.length
  }, prefix)
  await delay(800)
  mark("cleanupDone")
} catch (error) {
  fatal = String(error)
  out.failures.push("fatal")
} finally {
  out.errors = errors
  out.badResponses = badResponses
  out.fatal = fatal
  console.log(JSON.stringify(out, null, 1))
  writeFileSync(resolve(rootDir, "spike/v18-details-result.json"), JSON.stringify(out, null, 1))
  await app.close().catch(() => {})
  rmSync(workspace, { recursive: true, force: true })
  rmSync(userData, { recursive: true, force: true })
  rmSync(engineHome, { recursive: true, force: true })
}
