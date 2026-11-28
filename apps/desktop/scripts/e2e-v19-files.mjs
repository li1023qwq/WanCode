// 第 19 轮验收：右侧弹性面板的缩放方向 / 文件列表与详情元信息 /
// 文件树键盘导航与折叠全部 / 右键菜单（复制、资源管理器显示、新建）。
// Electron、profile 与引擎数据全部隔离，结束后清理临时工作区。
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { setTimeout as delay } from "node:timers/promises"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir } from "./paths.mjs"

const stamp = Date.now()
const prefix = `文件验收 ${stamp}`
const workspace = resolve(rootDir, "spike/files-workspace")
const userData = resolve(tmpdir(), `wancode-e2e-files-profile-${stamp}`)
const engineHome = resolve(tmpdir(), `wancode-e2e-files-engine-${stamp}`)

for (const path of [workspace, userData, engineHome]) rmSync(path, { recursive: true, force: true })
mkdirSync(join(workspace, "src"), { recursive: true })
mkdirSync(join(workspace, "docs"), { recursive: true })
mkdirSync(join(workspace, "empty"), { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello details\n")
writeFileSync(join(workspace, "src", "app.ts"), "export const x = 1\n")
writeFileSync(join(workspace, "docs", "readme.md"), "# 文档\n" + "a".repeat(2048) + "\n")
const seeded = new Date(2026, 10, 1, 10, 0, 0)
for (const path of [
  join(workspace, "note.txt"),
  join(workspace, "src", "app.ts"),
  join(workspace, "docs", "readme.md"),
  join(workspace, "src"),
  join(workspace, "docs"),
  join(workspace, "empty"),
]) {
  utimesSync(path, seeded, seeded)
}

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

async function rows() {
  return page.locator(".files-row").evaluateAll((nodes) =>
    nodes.map((node) => ({
      name: node.querySelector(".files-row-name")?.textContent?.trim() ?? "",
      meta: node.querySelector(".files-row-meta")?.textContent?.trim() ?? "",
      expanded: node.getAttribute("aria-expanded"),
      focused: document.activeElement === node,
      title: node.getAttribute("title") ?? "",
    })),
  )
}

try {
  await app.evaluate(
    ({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    },
    workspace,
  )

  // 主进程桩：不真的弹资源管理器，只记录被定位的绝对路径
  const revealStub = await app.evaluate(({ shell }) => {
    globalThis.__revealCalls = []
    try {
      shell.showItemInFolder = (target) => globalThis.__revealCalls.push(target)
    } catch {
      return false
    }
    return true
  })

  // —— 1. 建会话 ——
  await page.waitForSelector(".welcome", { timeout: 90000 })
  await page.locator(".welcome-actions button").click()
  await page.waitForSelector(".dialog-form")
  await page.locator(".dir-pick").click()
  await delay(300)
  await page.locator(".dialog-form .t-input input").nth(1).fill(prefix)
  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".composer-box textarea", { timeout: 60000 })
  await delay(1000)
  mark("sessionReady")

  // —— 2. 打开工作区文件，等元信息落地 ——
  await page.locator('.top-actions button[aria-label="工作区文件"]').click()
  await page.waitForSelector(".side-panel .files-row")
  await page.waitForFunction(
    () => [...document.querySelectorAll(".files-row-meta")].some((node) => node.textContent.includes("14 B")),
    null,
    { timeout: 20000 },
  )
  await delay(300)

  // —— 3. 右侧面板：手柄在左缘，向左拖必须变宽 ——
  const panel = page.locator(".side-panel")
  const initialWidth = await panel.evaluate((el) => el.getBoundingClientRect().width)
  let box = await page.locator(".side-panel .panel-resizer").boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await delay(900)
  const afterLeft = await panel.evaluate((el) => el.getBoundingClientRect().width)
  box = await page.locator(".side-panel .panel-resizer").boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await delay(900)
  const afterRight = await panel.evaluate((el) => el.getBoundingClientRect().width)
  check("resizerDirection", afterLeft > initialWidth + 50 && afterRight < afterLeft - 50, {
    initial: Math.round(initialWidth),
    afterLeft: Math.round(afterLeft),
    afterRight: Math.round(afterRight),
  })

  const storedWidth = await page.evaluate(() => Number(localStorage.getItem("wancode.sideWidth")))
  check("resizerPersists", Math.abs(storedWidth - afterRight) <= 2, { storedWidth, afterRight: Math.round(afterRight) })

  // 键盘方向同理：左侧手柄按 ← 变宽
  await page.locator(".side-panel .panel-resizer").focus()
  const beforeKey = await panel.evaluate((el) => el.getBoundingClientRect().width)
  await page.keyboard.press("ArrowLeft")
  await delay(700)
  const afterKey = await panel.evaluate((el) => el.getBoundingClientRect().width)
  check("resizerKeyboard", afterKey > beforeKey + 6, { beforeKey: Math.round(beforeKey), afterKey: Math.round(afterKey) })

  // —— 4. 列表元信息：文件带大小 + 时间，目录只有时间 ——
  const listRows = await rows()
  const noteRow = listRows.find((row) => row.name === "note.txt")
  const srcRow = listRows.find((row) => row.name === "src")
  check(
    "listMeta",
    Boolean(noteRow?.meta.includes("14 B") && noteRow?.meta.includes("11-01 10:00") && srcRow?.meta === "11-01 10:00"),
    { note: noteRow?.meta, src: srcRow?.meta },
  )
  check("rowTitle", Boolean(noteRow?.title.includes("14 B") && noteRow?.title.includes("修改于 2026-11-01 10:00:00")), {
    title: noteRow?.title,
  })

  // —— 5. 详情元信息：大小 · 行数 · 修改时间 ——
  await page.locator(".files-row").filter({ hasText: "note.txt" }).click()
  await page.waitForSelector(".files-preview-meta")
  const detail = await page.locator(".files-preview-meta").innerText()
  check("detailMeta", detail.includes("14 B") && detail.includes("2 行") && detail.includes("修改于 11-01 10:00"), { detail })
  await shot("v19-01-files-meta.png")

  // —— 6. 键盘树导航：↓ 移动、→ 展开/进子级、← 回父级/收起 ——
  await page.locator(".files-row").filter({ hasText: "src" }).focus()
  await page.keyboard.press("ArrowRight")
  await page.waitForFunction(() => [...document.querySelectorAll(".files-row-name")].some((n) => n.textContent === "app.ts"))
  await delay(200)
  const expandedRows = await rows()
  check(
    "treeExpandKey",
    expandedRows.find((row) => row.name === "src")?.expanded === "true" &&
      expandedRows.some((row) => row.name === "app.ts"),
    { names: expandedRows.map((row) => row.name) },
  )

  await page.keyboard.press("ArrowDown")
  await delay(200)
  const afterDown = await page.evaluate(() => document.activeElement?.querySelector?.(".files-row-name")?.textContent ?? "")
  check("treeArrowDown", afterDown === "app.ts", { afterDown })

  await page.keyboard.press("ArrowLeft")
  await delay(200)
  const afterUp = await page.evaluate(() => document.activeElement?.querySelector?.(".files-row-name")?.textContent ?? "")
  check("treeArrowToParent", afterUp === "src", { afterUp })

  await page.keyboard.press("ArrowLeft")
  await delay(300)
  const collapsed = await rows()
  check(
    "treeCollapseKey",
    collapsed.find((row) => row.name === "src")?.expanded === "false" && !collapsed.some((row) => row.name === "app.ts"),
    { names: collapsed.map((row) => row.name) },
  )

  // —— 7. 折叠全部：展开状态清空、按钮随之禁用、根目录行保留 ——
  await page.locator(".files-row").filter({ hasText: "docs" }).focus()
  await page.keyboard.press("ArrowRight")
  await page.waitForFunction(() => [...document.querySelectorAll(".files-row-name")].some((n) => n.textContent === "readme.md"))
  await page.locator('.files-tool[aria-label="折叠全部"]').click()
  await delay(300)
  const afterCollapseAll = await rows()
  const collapseDisabled = await page.locator('.files-tool[aria-label="折叠全部"]').isDisabled()
  check(
    "collapseAll",
    afterCollapseAll.length === 4 && afterCollapseAll.every((row) => row.expanded !== "true") && collapseDisabled,
    { count: afterCollapseAll.length, collapseDisabled },
  )

  // —— 8. 右键菜单：目录有新建，复制真进剪贴板 ——
  await page.locator(".files-row").filter({ hasText: "src" }).click({ button: "right" })
  await page.waitForSelector(".files-ctx")
  const ctxItems = await page.locator(".files-ctx-item").allInnerTexts()
  check(
    "contextDirItems",
    ctxItems.some((text) => text.includes("新建文件")) &&
      ctxItems.some((text) => text.includes("新建文件夹")) &&
      ctxItems.some((text) => text.includes("复制相对路径")) &&
      ctxItems.some((text) => text.includes("在资源管理器中显示")),
    { ctxItems },
  )
  await shot("v19-02-context.png")

  await page.locator(".files-ctx-item").filter({ hasText: "复制相对路径" }).click()
  await delay(300)
  const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText())
  const toast = await page.locator(".files-toast").innerText().catch(() => "")
  check("contextCopy", clipboard === "src" && toast.includes("已复制"), { clipboard, toast })

  // 文件条目没有新建组，只剩复制与显示
  await page.locator(".files-row").filter({ hasText: "note.txt" }).click({ button: "right" })
  await page.waitForSelector(".files-ctx")
  const fileItems = await page.locator(".files-ctx-item").allInnerTexts()
  check(
    "contextFileItems",
    fileItems.length === 2 &&
      !fileItems.some((text) => text.includes("新建")) &&
      fileItems.some((text) => text.includes("复制相对路径")) &&
      fileItems.some((text) => text.includes("在资源管理器中显示")),
    { fileItems },
  )

  if (revealStub) {
    await page.locator(".files-ctx-item").filter({ hasText: "在资源管理器中显示" }).click()
    await delay(300)
    const calls = await app.evaluate(() => globalThis.__revealCalls)
    check("contextReveal", calls.length === 1 && calls[0].replaceAll("/", "\\").endsWith("\\note.txt"), { calls })
  } else {
    check("contextReveal", false, { reason: "showItemInFolder stub unavailable" })
  }

  // —— 9. 右键在目录内新建：表单认目录、落盘、预览跟上 ——
  await page.locator(".files-row").filter({ hasText: "src" }).click({ button: "right" })
  await page.locator(".files-ctx-item").filter({ hasText: /^新建文件…$/ }).click()
  await page.waitForSelector(".files-create")
  const createDir = await page.locator(".files-create-dir").innerText()
  await page.locator(".files-create-row input").fill("ctx.ts")
  await page.locator(".files-create-ok").click()
  await delay(900)
  const createdPreview = await page.locator(".files-preview-path").innerText().catch(() => "")
  const createdMeta = await page.locator(".files-preview-meta").innerText().catch(() => "")
  check(
    "contextCreate",
    createDir.includes("src") && existsSync(join(workspace, "src", "ctx.ts")) && createdPreview === "src/ctx.ts",
    { createDir, createdPreview, createdMeta },
  )
  check("createdDetail", createdMeta.includes("0 B") && createdMeta.includes("1 行"), { createdMeta })

  // —— 10. 刷新后元信息真的更新 ——
  const refreshed = new Date(2026, 10, 2, 12, 0, 0)
  writeFileSync(join(workspace, "note.txt"), "0123456789\n")
  utimesSync(join(workspace, "note.txt"), refreshed, refreshed)
  await page.locator('.files-tool[aria-label="刷新目录"]').click()
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".files-row")]
        .find((row) => row.querySelector(".files-row-name")?.textContent === "note.txt")
        ?.querySelector(".files-row-meta")?.textContent.includes("11 B"),
    null,
    { timeout: 10000 },
  )
  const refreshedRows = await rows()
  const refreshedNote = refreshedRows.find((row) => row.name === "note.txt")
  check("refreshMeta", Boolean(refreshedNote?.meta.includes("11 B") && refreshedNote?.meta.includes("11-02 12:00")), {
    meta: refreshedNote?.meta,
  })

  mark("filesDone")
} catch (error) {
  fatal = String(error?.stack ?? error)
} finally {
  out.errors = errors
  out.badResponses = badResponses
  out.fatal = fatal
  out.failures = fatal ? [...new Set([...out.failures, "fatal"])] : out.failures
  await app.close().catch(() => {})
  for (const path of [userData, engineHome]) rmSync(path, { recursive: true, force: true })
}

const { writeFileSync: writeResult } = await import("node:fs")
writeResult(resolve(rootDir, "spike/v19-files-result.json"), JSON.stringify(out, null, 1))
console.log(JSON.stringify(out, null, 1))
process.exit(out.failures.length ? 1 : 0)