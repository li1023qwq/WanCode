// 第 15 轮：原生 Acrylic / 实色聊天卡片 / 右侧玻璃面板 / 动态思考档位 / 实色弹窗。
// 独立 user-data-dir；桌面捕获用于检查网页截图无法表达的系统材质。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { setTimeout as delay } from "node:timers/promises"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/glass-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-glass-profile")
const sessionTitle = `玻璃界面验收 ${Date.now()}`
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "glass preview\n")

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

process.on("uncaughtException", async (error) => {
  out.fatal = String(error).split("\n").slice(0, 3).join("\n")
  out.errors = errors
  console.log(JSON.stringify(out, null, 1))
  await app.close().catch(() => {})
  process.exit(1)
})

await app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0]
  win.setBounds({ x: 70, y: 54, width: 1440, height: 900 })
  win.show()
  win.focus()
})
await page.waitForSelector(".welcome", { timeout: 90000 })
await page.bringToFront()
await page.waitForTimeout(300)
await page.locator(".welcome-actions button").click()
await page.waitForSelector(".dialog-form")
await page.locator(".dialog-form .t-input input").first().fill(workspace)
await page.locator(".dialog-form .t-input input").nth(1).fill(sessionTitle)
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".composer-box textarea", { timeout: 40000 })
await page.waitForTimeout(1400)

function alpha(color) {
  if (color === "transparent") return 0
  const match = color.match(/rgba?\([^)]+\)/)
  if (!match) return 1
  const values = color.match(/[\d.]+/g)?.map(Number) ?? []
  return values.length > 3 ? values[3] : 1
}

out.native = await app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0]
  // Electron 的 getBackgroundColor() 会把创建时的 #00000000 归一化为 #000000，
  // 因此这里只保留诊断信息；系统透明材质由 desktopCapturer 截图验收。
  return { background: win.getBackgroundColor(), maximized: win.isMaximized(), system: process.getSystemVersion() }
})
out.layers = await page.evaluate(() => {
  const read = (selector, pseudo = null) => {
    const element = document.querySelector(selector)
    if (!element) return null
    const style = getComputedStyle(element, pseudo)
    const box = element.getBoundingClientRect()
    return {
      background: style.backgroundColor,
      radius: style.borderRadius,
      backdrop: style.backdropFilter,
      zIndex: style.zIndex,
      rect: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
    }
  }
  const shark = document.querySelector(".shark-backdrop")
  return {
    body: read("body"),
    shell: read(".app-shell"),
    titlebar: read(".titlebar"),
    sidebar: read(".sidebar"),
    main: read(".main"),
    chat: read(".chat-col"),
    chatBase: read(".chat-col", "::before"),
    shark: read(".shark-backdrop"),
    sharkMounted: Boolean(shark?.querySelector("[data-motion-surface]")?.shadowRoot?.querySelector(".ao-canvas")),
  }
})
out.layers.chatOpaque = alpha(out.layers.chatBase.background) === 1
out.layers.chatSharkVisible = out.layers.sharkMounted && out.layers.chatBase.zIndex === "-2" && out.layers.shark.zIndex === "-1"
out.layers.bodyTransparent = alpha(out.layers.body.background) === 0
out.layers.chromeTranslucent = [out.layers.titlebar, out.layers.sidebar]
  .every((layer) => layer && alpha(layer.background) > 0 && alpha(layer.background) < 1)

await desktopShot("v15-01-desktop.png")

// 思考档位：档数必须等于当前模型的真实 variants，方向键/拖动提交后写回 session.model.variant。
const thinkingChip = page.locator(".bar-right .bar-chip:not(.is-model)")
out.effort = { available: Boolean(await thinkingChip.count()) }
if (out.effort.available) {
  await thinkingChip.click()
  const slider = page.locator(".effort-control")
  await slider.waitFor()
  await slider.focus()
  await page.keyboard.press("End")
  await page.waitForTimeout(1000)
  out.effort.keyboard = await page.evaluate(async (prefix) => {
    const sessions = await (await fetch("/api/session")).json()
    const current = (sessions.data ?? []).find((item) => (item.title || "").startsWith(prefix))
    const models = await (await fetch("/api/model")).json()
    const catalog = Array.isArray(models) ? models : models.data
    const model = (catalog ?? []).find(
      (item) => item.providerID === current?.model?.providerID && item.id === current?.model?.id,
    )
    const control = document.querySelector(".effort-control")
    const thumb = document.querySelector(".effort-thumb")?.getBoundingClientRect()
    const track = document.querySelector(".effort-track")?.getBoundingClientRect()
    return {
      value: control?.getAttribute("aria-valuenow"),
      max: control?.getAttribute("aria-valuemax"),
      thumbRatio: thumb && track ? (thumb.x + thumb.width / 2 - track.x) / track.width : null,
      stops: [...document.querySelectorAll(".effort-stops span")].map((item) => item.textContent.trim()),
      variants: (model?.variants ?? []).map((variant) => variant.id),
      chip: [...document.querySelectorAll(".bar-right .bar-chip")].map((item) => item.textContent.trim()),
      variant: current?.model?.variant ?? null,
      popupStillOpen: Boolean(document.querySelector(".effort-pop")),
    }
  }, "玻璃界面验收")
  await desktopShot("v15-02-effort-desktop.png")

  await page.keyboard.press("Home")
  await page.waitForTimeout(500)
  const track = await page.locator(".effort-track").boundingBox()
  if (!track) throw new Error("effort track missing")
  await page.mouse.move(track.x + 3, track.y + track.height / 2)
  await page.mouse.down()
  await page.mouse.move(track.x + track.width - 3, track.y + track.height / 2, { steps: 14 })
  await page.mouse.up()
  await page.waitForTimeout(900)
  out.effort.dragValue = await slider.getAttribute("aria-valuenow")
  out.effort.dragRatio = await page.evaluate(() => {
    const thumb = document.querySelector(".effort-thumb")?.getBoundingClientRect()
    const track = document.querySelector(".effort-track")?.getBoundingClientRect()
    return thumb && track ? (thumb.x + thumb.width / 2 - track.x) / track.width : null
  })
  await page.keyboard.press("Escape")

  // 换一个有 6 档的模型，档位数量和端点必须跟着模型变，而不是固定三档。
  await page.locator(".bar-chip.is-model").click()
  await page.waitForSelector(".composer-pop.list-pop")
  const sixStop = page
    .locator(".list-pop .opt-row")
    .filter({ has: page.locator(".opt-badge", { hasText: "6 档" }) })
    .first()
  out.effort.sixStopModel = Boolean(await sixStop.count())
  if (out.effort.sixStopModel) {
    await sixStop.click()
    await page.waitForTimeout(1200)
    await thinkingChip.click()
    await page.waitForSelector(".effort-pop [role=slider]")
    out.effort.sixStop = await page.evaluate(() => {
      const control = document.querySelector(".effort-control")
      return {
        max: control?.getAttribute("aria-valuemax"),
        stops: [...document.querySelectorAll(".effort-stops span")].map((item) => item.textContent.trim()),
        chip: [...document.querySelectorAll(".bar-right .bar-chip")].map((item) => item.textContent.trim()),
      }
    })
    await page.locator(".effort-pop [role=slider]").focus()
    await page.keyboard.press("End")
    await page.waitForTimeout(900)
    out.effort.sixStop.value = await page.locator(".effort-control").getAttribute("aria-valuenow")
    out.effort.sixStop.variant = await page.evaluate(async (prefix) => {
      const sessions = await (await fetch("/api/session")).json()
      const current = (sessions.data ?? []).find((item) => (item.title || "").startsWith(prefix))
      return current?.model?.variant ?? null
    }, "玻璃界面验收")
    await desktopShot("v15-05-effort-six-stop.png")
    await page.keyboard.press("Escape")
  }
}

// 展开右侧工作区文件：聊天卡片应自然收窄，与右侧玻璃面板不重叠。
await page.keyboard.press("Control+Alt+e")
await page.waitForSelector(".side-panel", { timeout: 10000 })
await page.waitForTimeout(900)
out.sidePanel = await page.evaluate(() => {
  const chat = document.querySelector(".chat-col").getBoundingClientRect()
  const panel = document.querySelector(".side-panel")
  const box = panel.getBoundingClientRect()
  const style = getComputedStyle(panel)
  return {
    chatWidth: Math.round(chat.width),
    panelWidth: Math.round(box.width),
    noOverlap: chat.right <= box.left,
    gap: Math.round(box.left - chat.right),
    background: style.backgroundColor,
    radius: style.borderRadius,
  }
})
out.sidePanel.translucent = alpha(out.sidePanel.background) > 0 && alpha(out.sidePanel.background) < 1
await desktopShot("v15-03-side-panel-desktop.png")

// 设置弹窗：表面实色、无 backdrop blur；等待动画结束再捕获，避免把半透明过渡帧当结果。
await page.keyboard.press("Control+3")
await page.waitForSelector(".settings-dialog")
await page.waitForTimeout(900)
out.dialog = await page.evaluate(() => {
  const dialog = getComputedStyle(document.querySelector(".settings-dialog"))
  const backdrop = getComputedStyle(document.querySelector(".settings-backdrop"))
  return { background: dialog.backgroundColor, backdrop: backdrop.backdropFilter }
})
out.dialog.opaque = alpha(out.dialog.background) === 1
await desktopShot("v15-04-settings-desktop.png")
await page.keyboard.press("Escape")

out.errors = errors
out.failures = []
if (!out.layers.chatOpaque || !out.layers.bodyTransparent || !out.layers.chromeTranslucent) out.failures.push("layer opacity")
if (!out.layers.chatSharkVisible) out.failures.push("chat shark layering")
if (out.effort.available) {
  const effort = out.effort.keyboard
  if (Number(effort.value) !== Number(effort.max)) out.failures.push("effort keyboard endpoint")
  if (!(effort.thumbRatio > 0.9)) out.failures.push("effort thumb not at endpoint")
  if (effort.stops.length !== effort.variants.length) out.failures.push("effort stops not from model variants")
  if (effort.variant !== effort.variants[Number(effort.max)]) out.failures.push("effort variant not written")
  if (!effort.popupStillOpen) out.failures.push("effort popup closed")
  if (out.effort.dragValue !== effort.max || !(out.effort.dragRatio > 0.9)) out.failures.push("effort drag endpoint")
  if (out.effort.sixStopModel) {
    const six = out.effort.sixStop
    if (!six || six.max !== "5" || six.stops.length !== 6 || six.value !== "5" || !six.variant) {
      out.failures.push("effort six-stop adaptation")
    }
  }
}
if (!out.sidePanel.noOverlap || !out.sidePanel.translucent) out.failures.push("side panel layout")
if (!out.dialog.opaque || out.dialog.backdrop !== "none") out.failures.push("dialog material")

console.log(JSON.stringify(out, null, 1))
writeFileSync(resolve(rootDir, "spike/v15-glass-result.json"), JSON.stringify(out, null, 1))

await page.evaluate(async (prefix) => {
  const result = await (await fetch("/api/session")).json()
  for (const item of (result.data ?? []).filter((entry) => (entry.title || "").startsWith(prefix))) {
    await fetch(`/api/session/${encodeURIComponent(item.id)}`, { method: "DELETE" })
  }
}, "玻璃界面验收")
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
if (out.failures.length) process.exitCode = 1

async function desktopShot(name) {
  const base64 = await app.evaluate(async ({ desktopCapturer, screen }) => {
    const size = screen.getPrimaryDisplay().size
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size })
    return sources[0]?.thumbnail.toPNG().toString("base64") ?? ""
  })
  if (!base64) throw new Error("desktop capture unavailable")
  const target = resolve(docsDir, name)
  const png = Buffer.from(base64, "base64")
  // Windows 预览或索引进程可能短暂占用旧 PNG；只对文件锁错误做有限重试。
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
