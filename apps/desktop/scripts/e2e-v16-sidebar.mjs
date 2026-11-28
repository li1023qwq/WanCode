// 第 16 轮：全局置顶 / 工作区分组与置顶 / 会话与工作区菜单 / 归档恢复 / 批量操作 / 永久删除。
// Electron、profile 与引擎数据全部隔离；只创建带固定前缀的临时会话，结束后清理。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { setTimeout as delay } from "node:timers/promises"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir } from "./paths.mjs"

const stamp = Date.now()
const prefix = `侧栏验收 ${stamp}`
const workspaceA = resolve(rootDir, "spike/sidebar-a")
const workspaceB = resolve(rootDir, "spike/sidebar-b")
const userData = resolve(tmpdir(), `wancode-e2e-sidebar-profile-${stamp}`)
const engineHome = resolve(tmpdir(), `wancode-e2e-sidebar-engine-${stamp}`)
const titles = {
  a1: `${prefix} Alpha`,
  a2: `${prefix} Beta`,
  a3: `${prefix} Gamma`,
  b1: `${prefix} Delta`,
  b2: `${prefix} Epsilon`,
  b3: `${prefix} Zeta`,
}
const renamedA1 = `${titles.a1} 已重命名`
const renamedWorkspaceB = `验收工作区 ${stamp}`

for (const path of [workspaceA, workspaceB, userData, engineHome]) rmSync(path, { recursive: true, force: true })
mkdirSync(workspaceA, { recursive: true })
mkdirSync(workspaceB, { recursive: true })
writeFileSync(join(workspaceA, "a.txt"), "sidebar A\n")
writeFileSync(join(workspaceB, "b.txt"), "sidebar B\n")

const app = await electron.launch({
  executablePath: resolve(appDir, "node_modules/electron/dist/electron.exe"),
  args: [".", `--user-data-dir=${userData}`],
  cwd: appDir,
  env: { ...process.env, WANCODE_ENGINE_HOME: engineHome },
})
const page = await app.firstWindow({ timeout: 120000 })
const out = { checks: {}, failures: [] }
const errors = []
let fatal = ""
let ids = {}

page.on("console", (message) => message.type() === "error" && errors.push(message.text().slice(0, 400)))
page.on("pageerror", (error) => errors.push(String(error).slice(0, 400)))

function check(name, value, detail) {
  out.checks[name] = Boolean(value)
  if (detail !== undefined) out[name] = detail
  if (!value && !out.failures.includes(name)) out.failures.push(name)
}

function sessionRow(title) {
  return page.locator(".session-item").filter({ has: page.getByText(title, { exact: true }) })
}

function workspaceRow(label) {
  return page.locator(".workspace-item").filter({ has: page.getByText(label, { exact: true }) })
}

async function openSessionMenu(title) {
  const row = sessionRow(title)
  await row.hover()
  await row.getByRole("button", { name: "会话操作", exact: true }).click()
  const menu = page.getByRole("menu", { name: "会话操作", exact: true })
  await menu.waitFor()
  return menu
}

async function sessionAction(title, action) {
  const menu = await openSessionMenu(title)
  await menu.getByRole("menuitem", { name: action, exact: true }).click()
}

async function workspaceAction(label, action) {
  const row = workspaceRow(label)
  await row.hover()
  await row.getByRole("button", { name: "工作区操作", exact: true }).click()
  const menu = page.getByRole("menu", { name: "工作区操作", exact: true })
  await menu.waitFor()
  await menu.getByRole("menuitem", { name: action, exact: true }).click()
}

async function readSessions() {
  return page.evaluate(async (prefix) => {
    const request = async (path) => {
      const response = await fetch(path)
      const body = await response.json()
      if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(body)}`)
      return body.data ?? []
    }
    const [active, archived] = await Promise.all([request("/api/session?archived=false"), request("/api/session?archived=true")])
    const own = (item) => (item.title || "").startsWith(prefix)
    return { active: active.filter(own), archived: archived.filter(own) }
  }, prefix)
}

async function waitActiveCount(count) {
  await page.waitForFunction(
    ({ prefix, count }) => [...document.querySelectorAll(".session-item:not(.is-archived) .session-title")]
      .filter((item) => item.textContent.startsWith(prefix)).length === count,
    { prefix, count },
  )
}

async function waitArchivedCount(count) {
  await page.waitForFunction(
    ({ prefix, count }) => {
      const heading = document.querySelector(".archive-heading")
      const listed = [...document.querySelectorAll(".session-item.is-archived .session-title")]
        .filter((item) => item.textContent.startsWith(prefix)).length
      if (count === 0) return !heading && listed === 0
      return Boolean(heading?.textContent.includes(String(count)))
    },
    { prefix, count },
  )
}

async function expandArchive() {
  const heading = page.locator(".archive-heading")
  await heading.waitFor()
  if (await heading.getAttribute("aria-expanded") !== "true") await heading.click()
  await page.locator(".session-item.is-archived").first().waitFor()
}

async function restore(title) {
  await sessionAction(title, "取消归档")
  await page.waitForFunction(
    (title) => {
      const row = [...document.querySelectorAll(".session-item")].find((item) => item.querySelector(".session-title")?.textContent === title)
      return row && !row.classList.contains("is-archived")
    },
    title,
  )
}

async function deleteWithConfirmation(title, cancelFirst = false) {
  await sessionAction(title, "永久删除")
  const dialog = page.locator(".t-dialog").filter({ hasText: "永久删除会话" })
  await dialog.waitFor()
  if (cancelFirst) {
    await dialog.getByRole("button", { name: "取消", exact: true }).click()
    await dialog.waitFor({ state: "hidden" })
    check("deleteCancelKeepsSession", await sessionRow(title).count() === 1)
    await sessionAction(title, "永久删除")
    await dialog.waitFor()
  }
  await dialog.getByRole("button", { name: "永久删除", exact: true }).click()
  await sessionRow(title).waitFor({ state: "hidden" })
}

async function desktopShot(name) {
  const base64 = await app.evaluate(async ({ desktopCapturer, screen }) => {
    const size = screen.getPrimaryDisplay().size
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size })
    return sources[0]?.thumbnail.toPNG().toString("base64") ?? ""
  })
  if (!base64) throw new Error("desktop capture unavailable")
  const target = resolve(docsDir, name)
  const png = Buffer.from(base64, "base64")
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      writeFileSync(target, png)
      return
    } catch (error) {
      if (!["UNKNOWN", "EPERM", "EBUSY"].includes(error?.code) || attempt === 4) throw error
      await delay(300 * attempt)
    }
  }
}

try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setBounds({ x: 70, y: 54, width: 1440, height: 900 })
    win.show()
  })
  await page.waitForSelector(".welcome", { timeout: 90000 })

  ids = await page.evaluate(async ({ prefix, titles, workspaceA, workspaceB }) => {
    const ids = {}
    const entries = [
      ["a1", titles.a1, workspaceA],
      ["a2", titles.a2, workspaceA],
      ["a3", titles.a3, workspaceA],
      ["b1", titles.b1, workspaceB],
      ["b2", titles.b2, workspaceB],
      ["b3", titles.b3, workspaceB],
    ]
    for (const [key, title, directory] of entries) {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location: { directory }, title, model: null }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(`create ${title}: ${response.status} ${JSON.stringify(body)}`)
      ids[key] = body.data.id
    }
    // 置顶只能改 wancode 下的字段，不能抹掉会话原有元数据。
    const preserved = await fetch(`/api/session/${encodeURIComponent(ids.a1)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ metadata: { keep: "original", wancode: { custom: "keep" } } }),
    })
    if (!preserved.ok) throw new Error(`seed metadata: ${preserved.status}`)
    return ids
  }, { prefix, titles, workspaceA, workspaceB })

  await page.reload()
  await waitActiveCount(6)
  out.initial = await page.evaluate(() => ({
    sessions: document.querySelectorAll(".session-item").length,
    workspaces: document.querySelectorAll(".workspace-item").length,
    labels: [...document.querySelectorAll(".session-section-title")].map((item) => item.textContent.trim()),
  }))
  check("initialSixSessions", out.initial.sessions === 6, out.initial)
  check("initialTwoWorkspaces", out.initial.workspaces === 2)
  check("noEmptyPinnedSection", !out.initial.labels.includes("置顶"))

  const firstRow = sessionRow(titles.a1)
  out.hoverMenu = await firstRow.evaluate((row) => {
    const button = row.querySelector(".session-menu")
    return { before: getComputedStyle(button).visibility }
  })
  await firstRow.hover()
  await page.waitForTimeout(160)
  out.hoverMenu.after = await firstRow.locator(".session-menu").evaluate((button) => getComputedStyle(button).visibility)
  check("menuAppearsOnHover", out.hoverMenu.before === "hidden" && out.hoverMenu.after === "visible", out.hoverMenu)

  await workspaceRow("sidebar-a").hover()
  await page.waitForSelector(".workspace-preview", { timeout: 3000 })
  out.preview = await page.locator(".workspace-preview").evaluate((element) => ({
    text: element.textContent.replace(/\s+/g, " ").trim(),
    visible: getComputedStyle(element).visibility !== "hidden",
  }))
  check("workspacePreview", out.preview.visible && out.preview.text.includes("3 个会话") && out.preview.text.includes("sidebar-a"), out.preview)
  await page.mouse.move(900, 100)

  const firstMenu = await openSessionMenu(titles.a1)
  out.sessionMenu = await firstMenu.evaluate((element) => ({
    items: [...element.querySelectorAll("[role=menuitem]")].map((item) => item.textContent.trim()),
    background: getComputedStyle(element).backgroundColor,
    position: getComputedStyle(element).position,
  }))
  const expectedMenu = ["重命名", "批量操作", "全局置顶", "在工作区内置顶", "归档", "永久删除"]
  check("sessionMenuItems", expectedMenu.every((item) => out.sessionMenu.items.includes(item)), out.sessionMenu)
  await desktopShot("v16-01-session-menu.png")

  await firstMenu.getByRole("menuitem", { name: "重命名", exact: true }).click()
  const renameInput = page.locator(".session-item .session-rename")
  await renameInput.fill(renamedA1)
  await renameInput.press("Enter")
  await sessionRow(renamedA1).waitFor()
  let state = await readSessions()
  check("renamePersisted", state.active.find((item) => item.id === ids.a1)?.title === renamedA1)

  await sessionAction(renamedA1, "全局置顶")
  await page.waitForFunction(() => document.querySelector(".session-section-title")?.textContent.trim() === "置顶")
  state = await readSessions()
  const pinnedA1 = state.active.find((item) => item.id === ids.a1)
  out.globalPin = {
    metadata: pinnedA1?.metadata,
    rowCount: await sessionRow(renamedA1).count(),
  }
  check("globalPinPersisted", Number(pinnedA1?.metadata?.wancode?.globalPinnedAt) > 0, out.globalPin)
  check("globalPinNotDuplicated", out.globalPin.rowCount === 1)
  check("metadataPreserved", pinnedA1?.metadata?.keep === "original" && pinnedA1?.metadata?.wancode?.custom === "keep")

  await sessionAction(titles.a2, "在工作区内置顶")
  await page.waitForTimeout(500)
  state = await readSessions()
  check("workspaceSessionPinPersisted", Number(state.active.find((item) => item.id === ids.a2)?.metadata?.wancode?.workspacePinnedAt) > 0)
  out.sessionOrder = await page.locator(".session-title").allTextContents()
  check("workspacePinnedSortsFirst", out.sessionOrder.indexOf(titles.a2) < out.sessionOrder.indexOf(titles.a3), out.sessionOrder)

  await workspaceAction("sidebar-b", "置顶")
  await workspaceAction("sidebar-b", "编辑")
  const workspaceInput = page.locator(".workspace-item .session-rename")
  await workspaceInput.fill(renamedWorkspaceB)
  await workspaceInput.press("Enter")
  await workspaceRow(renamedWorkspaceB).waitFor()
  out.workspacePreferences = await page.evaluate(({ dir }) => JSON.parse(localStorage.getItem("wancode.workspacePreferences") || "{}")[dir], { dir: workspaceB })
  check("workspacePinPreference", Number(out.workspacePreferences?.pinnedAt) > 0, out.workspacePreferences)
  check("workspaceRenamePreference", out.workspacePreferences?.name === renamedWorkspaceB)
  out.workspaceOrder = await page.locator(".workspace-title").allTextContents()
  check("pinnedWorkspaceSortsFirst", out.workspaceOrder[0] === renamedWorkspaceB, out.workspaceOrder)

  // 重载后同时验证引擎元数据与本地工作区偏好。
  await page.reload()
  await waitActiveCount(6)
  state = await readSessions()
  out.persistence = {
    global: Number(state.active.find((item) => item.id === ids.a1)?.metadata?.wancode?.globalPinnedAt) > 0,
    workspaceSession: Number(state.active.find((item) => item.id === ids.a2)?.metadata?.wancode?.workspacePinnedAt) > 0,
    workspaceName: await workspaceRow(renamedWorkspaceB).count() === 1,
    firstSession: await page.locator(".session-title").first().textContent(),
  }
  check("pinsPersistAfterReload", out.persistence.global && out.persistence.workspaceSession, out.persistence)
  check("workspacePreferencePersistsAfterReload", out.persistence.workspaceName && out.persistence.firstSession === renamedA1)
  await desktopShot("v16-02-grouped-sidebar.png")

  // 单条归档：查询参数、折叠区、归档菜单与恢复都读真实接口结果。
  await sessionAction(titles.a3, "归档")
  await waitActiveCount(5)
  await waitArchivedCount(1)
  state = await readSessions()
  out.archive = {
    activeContains: state.active.some((item) => item.id === ids.a3),
    archivedContains: state.archived.some((item) => item.id === ids.a3),
    archivedAt: state.archived.find((item) => item.id === ids.a3)?.time?.archived ?? 0,
  }
  check("archiveQueryAndTimestamp", !out.archive.activeContains && out.archive.archivedContains && out.archive.archivedAt > 0, out.archive)
  await expandArchive()
  await sessionRow(titles.a3).waitFor()
  const archivedMenu = await openSessionMenu(titles.a3)
  out.archive.menuItems = await archivedMenu.locator("[role=menuitem]").allTextContents()
  check("archivedMenuItems", out.archive.menuItems.join("|") === "取消归档|永久删除", out.archive.menuItems)
  await archivedMenu.getByRole("menuitem", { name: "取消归档", exact: true }).click()
  await waitActiveCount(6)
  await waitArchivedCount(0)
  state = await readSessions()
  check("archiveRestore", state.active.some((item) => item.id === ids.a3) && !state.archived.some((item) => item.id === ids.a3))

  // 批量全局置顶：从一条已置顶与一条未置顶开始，应把两条都置顶并退出批量模式。
  await sessionAction(renamedA1, "批量操作")
  await sessionRow(titles.b1).locator(".session-check").check()
  await page.waitForFunction(() => document.querySelector(".batch-bar")?.textContent.includes("已选 2 项"))
  out.batch = { selectedBeforeGlobalPin: 2 }
  await desktopShot("v16-03-batch-selection.png")
  await page.locator(".batch-actions").getByRole("button", { name: "全局置顶", exact: true }).click()
  await page.locator(".batch-bar").waitFor({ state: "hidden" })
  state = await readSessions()
  out.batch.globalPins = [ids.a1, ids.b1].map((id) => state.active.find((item) => item.id === id)?.metadata?.wancode?.globalPinnedAt)
  check("batchGlobalPin", out.batch.globalPins.every((value) => Number(value) > 0), out.batch.globalPins)

  // 批量工作区置顶。
  await sessionAction(titles.a2, "批量操作")
  await sessionRow(titles.a3).locator(".session-check").check()
  await page.locator(".batch-actions").getByRole("button", { name: "区内置顶", exact: true }).click()
  await page.locator(".batch-bar").waitFor({ state: "hidden" })
  state = await readSessions()
  out.batch.workspacePins = [ids.a2, ids.a3].map((id) => state.active.find((item) => item.id === id)?.metadata?.wancode?.workspacePinnedAt)
  check("batchWorkspacePin", out.batch.workspacePins.every((value) => Number(value) > 0), out.batch.workspacePins)

  // 批量归档，再逐条恢复，后续用同一组数据验证工作区归档与删除。
  await sessionAction(titles.b2, "批量操作")
  await sessionRow(titles.b3).locator(".session-check").check()
  await page.locator(".batch-actions").getByRole("button", { name: "归档", exact: true }).click()
  await waitActiveCount(4)
  await waitArchivedCount(2)
  state = await readSessions()
  check("batchArchive", [ids.b2, ids.b3].every((id) => state.archived.some((item) => item.id === id)))
  await expandArchive()
  await restore(titles.b2)
  await restore(titles.b3)
  await waitActiveCount(6)
  await waitArchivedCount(0)

  // 「归档工作区」归档该目录的全部活动会话，包括全局置顶会话。
  await workspaceAction(renamedWorkspaceB, "归档工作区")
  await waitActiveCount(3)
  await waitArchivedCount(3)
  state = await readSessions()
  check("archiveWholeWorkspace", [ids.b1, ids.b2, ids.b3].every((id) => state.archived.some((item) => item.id === id)))
  await expandArchive()
  for (const title of [titles.b1, titles.b2, titles.b3]) await restore(title)
  await waitActiveCount(6)
  await waitArchivedCount(0)

  // 永久删除先取消、再确认；批量删除也必须经过确认弹窗。
  await deleteWithConfirmation(titles.b1, true)
  state = await readSessions()
  check("singlePermanentDelete", ![...state.active, ...state.archived].some((item) => item.id === ids.b1))

  await sessionAction(titles.b2, "批量操作")
  await sessionRow(titles.b3).locator(".session-check").check()
  await page.locator(".batch-actions").getByRole("button", { name: "永久删除", exact: true }).click()
  const batchDialog = page.locator(".t-dialog").filter({ hasText: "永久删除会话" })
  await batchDialog.waitFor()
  out.batch.deleteMessage = await batchDialog.textContent()
  check("batchDeleteConfirmation", out.batch.deleteMessage.includes("2 个会话"), out.batch.deleteMessage)
  await batchDialog.getByRole("button", { name: "永久删除 2 项", exact: true }).click()
  await page.locator(".batch-bar").waitFor({ state: "hidden" })
  await waitActiveCount(3)
  await waitArchivedCount(0)
  state = await readSessions()
  check("batchPermanentDelete", [ids.b2, ids.b3].every((id) => ![...state.active, ...state.archived].some((item) => item.id === id)))
  out.final = { active: state.active.length, archived: state.archived.length }
} catch (error) {
  fatal = String(error?.stack || error).split("\n").slice(0, 8).join("\n")
  out.failures.push("fatal")
} finally {
  out.errors = errors
  if (fatal) out.fatal = fatal
  console.log(JSON.stringify(out, null, 1))
  writeFileSync(resolve(rootDir, "spike/v16-sidebar-result.json"), JSON.stringify(out, null, 1))

  // 即使中途失败也只清带本轮前缀的数据；独立引擎目录随后整体删除。
  await page.evaluate(async (prefix) => {
    for (const query of ["false", "true"]) {
      const response = await fetch(`/api/session?archived=${query}`)
      if (!response.ok) continue
      const body = await response.json()
      for (const item of (body.data ?? []).filter((entry) => (entry.title || "").startsWith(prefix))) {
        await fetch(`/api/session/${encodeURIComponent(item.id)}`, { method: "DELETE" })
      }
    }
  }, prefix).catch(() => {})
  await app.close().catch(() => {})
  for (const path of [workspaceA, workspaceB, userData, engineHome]) {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (fatal || out.failures.length || errors.length) process.exitCode = 1
