// 思考强度滑杆回归：键盘端点、拖拽吸附、档位数量随模型 variants、六档命名与写回，
// 以及「只有 Ultra 档进入 Galaxy 形态」这条硬规则。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, rootDir } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/effort-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-effort-profile")
const sessionTitle = `思考档位验收 ${Date.now()}`
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "effort preview\n")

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
await page.locator(".dialog-form .t-input input").nth(1).fill(sessionTitle)
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".composer-box textarea", { timeout: 40000 })
await page.waitForTimeout(1200)

const thinkingChip = page.locator(".bar-right .bar-chip:not(.is-model)")
out.available = Boolean(await thinkingChip.count())
await thinkingChip.click()
const slider = page.locator(".effort-control")
await slider.waitFor()
await slider.focus()
await page.keyboard.press("End")
await page.waitForTimeout(900)

out.keyboard = await page.evaluate(async (prefix) => {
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
    valuetext: control?.getAttribute("aria-valuetext"),
    thumbRatio: thumb && track ? (thumb.x + thumb.width / 2 - track.x) / track.width : null,
    variants: (model?.variants ?? []).map((variant) => variant.id),
    variant: current?.model?.variant ?? null,
    galaxy: Boolean(document.querySelector(".reasoning-effort-slider.is-galaxy")),
  }
}, sessionTitle)

await page.keyboard.press("Home")
await page.waitForTimeout(600)
const trackBox = await page.locator(".effort-track").boundingBox()
await page.mouse.move(trackBox.x + 2, trackBox.y + trackBox.height / 2)
await page.mouse.down()
await page.mouse.move(trackBox.x + trackBox.width - 2, trackBox.y + trackBox.height / 2, { steps: 16 })
await page.mouse.up()
await page.waitForTimeout(900)
out.drag = await page.evaluate(() => {
  const control = document.querySelector(".effort-control")
  const thumb = document.querySelector(".effort-thumb")?.getBoundingClientRect()
  const track = document.querySelector(".effort-track")?.getBoundingClientRect()
  return {
    value: control?.getAttribute("aria-valuenow"),
    thumbRatio: thumb && track ? (thumb.x + thumb.width / 2 - track.x) / track.width : null,
    galaxy: Boolean(document.querySelector(".reasoning-effort-slider.is-galaxy")),
  }
})

// 切到六档模型，确认档位命名、Galaxy 命中最高档
await page.locator(".bar-chip.is-model").click()
await page.waitForSelector(".composer-pop.list-pop")
const sixStop = page
  .locator(".list-pop .opt-row")
  .filter({ has: page.locator(".opt-badge", { hasText: "6 档" }) })
  .first()
out.sixStopModel = Boolean(await sixStop.count())
if (out.sixStopModel) {
  await sixStop.click()
  await page.waitForTimeout(1400)
  await thinkingChip.click()
  await page.waitForSelector(".effort-pop [role=slider]")
  await page.locator(".effort-pop [role=slider]").focus()
  await page.keyboard.press("End")
  await page.waitForTimeout(1100)
  out.six = await page.evaluate(async (prefix) => {
    const sessions = await (await fetch("/api/session")).json()
    const current = (sessions.data ?? []).find((item) => (item.title || "").startsWith(prefix))
    const models = await (await fetch("/api/model")).json()
    const catalog = Array.isArray(models) ? models : models.data
    const model = (catalog ?? []).find(
      (item) => item.providerID === current?.model?.providerID && item.id === current?.model?.id,
    )
    const control = document.querySelector(".effort-control")
    return {
      value: control?.getAttribute("aria-valuenow"),
      max: control?.getAttribute("aria-valuemax"),
      valuetext: control?.getAttribute("aria-valuetext"),
      galaxy: Boolean(document.querySelector(".reasoning-effort-slider.is-galaxy")),
      variant: current?.model?.variant ?? null,
      variantIds: (model?.variants ?? []).map((variant) => variant.id),
    }
  }, sessionTitle)
  await page.screenshot({ path: resolve(rootDir, "docs/effort-brain-six-stop.png") })

  // 回到 low：非 Ultra 档必须没有 Galaxy 特效
  await page.locator(".effort-pop [role=slider]").focus()
  await page.keyboard.press("Home")
  await page.waitForTimeout(900)
  out.six.lowTier = await page.evaluate(() => ({
    value: document.querySelector(".effort-control")?.getAttribute("aria-valuenow"),
    galaxy: Boolean(document.querySelector(".reasoning-effort-slider.is-galaxy")),
  }))
}

out.errors = errors
out.failures = []
if (!out.available) out.failures.push("thinking chip missing")
if (out.keyboard.value !== out.keyboard.max) out.failures.push("keyboard endpoint")
if (!(out.keyboard.thumbRatio > 0.92)) out.failures.push("thumb not at endpoint")
if (out.keyboard.variant !== out.keyboard.variants[Number(out.keyboard.max)]) out.failures.push("variant not written")
  // 三档模型的最高档是「最高」，不是 Ultra，不该出现 Galaxy 特效
  if (out.keyboard.galaxy) out.failures.push("non-Ultra tier showed galaxy")
if (out.drag.value !== out.keyboard.max) out.failures.push("drag endpoint")
if (!(out.drag.thumbRatio > 0.92)) out.failures.push("drag thumb not at endpoint")
if (out.sixStopModel) {
  const six = out.six
  if (six.max !== "5" || six.value !== "5") out.failures.push("six-stop value")
  if (!six.valuetext?.startsWith("Ultra")) out.failures.push("six-stop naming")
  if (!six.galaxy) out.failures.push("six-stop galaxy")
  if (!six.variant) out.failures.push("six-stop variant")
  if (out.six.lowTier?.galaxy) out.failures.push("non-Ultra tier showed galaxy")
}

console.log(JSON.stringify(out, null, 1))
await page.evaluate(async (prefix) => {
  const result = await (await fetch("/api/session")).json()
  for (const item of (result.data ?? []).filter((entry) => (entry.title || "").startsWith(prefix))) {
    await fetch(`/api/session/${encodeURIComponent(item.id)}`, { method: "DELETE" })
  }
}, sessionTitle)
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
if (out.failures.length) process.exitCode = 1
