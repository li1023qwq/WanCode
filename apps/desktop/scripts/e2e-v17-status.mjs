// 第 17 轮：thinking-particles / ai-generating 状态隔离与图片 Job 生命周期。
// 真实 Electron + 隔离引擎；真实空 Job 接口单独核验。运行中/结束 Job 使用网络夹具，
// 只验证 UI 状态机和轮询，不代表调用过真实图片模型。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, appVersion, docsDir, packagedExe, rootDir } from "./paths.mjs"

const usePackaged = process.env.WANCODE_PACKAGED !== undefined && process.env.WANCODE_PACKAGED !== "0"
const stamp = Date.now()
const prefix = `状态验收 ${stamp}`
const workspace = resolve(rootDir, `spike/status-workspace-${stamp}`)
const userData = resolve(tmpdir(), `wancode-e2e-status-profile-${stamp}`)
const engineHome = resolve(tmpdir(), `wancode-e2e-status-engine-${stamp}`)
for (const path of [workspace, userData, engineHome]) rmSync(path, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "status preview\n")

const app = await electron.launch({
  executablePath: usePackaged ? packagedExe() : resolve(appDir, "node_modules/electron/dist/electron.exe"),
  args: usePackaged ? [`--user-data-dir=${userData}`] : [".", `--user-data-dir=${userData}`],
  cwd: appDir,
  env: { ...process.env, WANCODE_ENGINE_HOME: engineHome },
})
const page = await app.firstWindow({ timeout: 120000 })
const out = { checks: {}, failures: [], fixtureOnly: ["running image job", "finished image job", "stale image job response"] }
const errors = []
let expectingJobError = false
const ids = {}
let fatal = ""

out.runtimeVersion = await app.evaluate(({ app: electronApp }) => electronApp.getVersion())
check("versionMatches", out.runtimeVersion === appVersion, { expected: appVersion, actual: out.runtimeVersion, packaged: usePackaged })

page.on("console", (message) => {
  if (message.type() !== "error") return
  if (expectingJobError && message.text().includes("404")) return
  errors.push(message.text().slice(0, 400))
})
page.on("pageerror", (error) => errors.push(String(error).slice(0, 400)))

function check(name, value, detail) {
  out.checks[name] = Boolean(value)
  if (detail !== undefined) out[name] = detail
  if (!value && !out.failures.includes(name)) out.failures.push(name)
}

async function canvasSignature() {
  return page.locator('[data-motion-component="thinking-particles"] canvas').evaluate((canvas) => {
    const context = canvas.getContext("2d")
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let visible = 0
    for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > 0) visible++
    const text = canvas.toDataURL()
    let hash = 0
    for (let index = 0; index < text.length; index++) hash = (Math.imul(hash, 31) + text.charCodeAt(index)) | 0
    return { hash, visible, width: canvas.width, height: canvas.height }
  })
}

let jobMode = "running"
let releaseHeld
let heldStarted = false
const jobRequests = []
const runningJob = (sessionID) => ({
  kind: "image",
  id: "job_status_fixture",
  sessionID,
  status: "running",
  title: "状态验收图片",
  time: { started: stamp },
  path: "status-fixture.png",
  model: "fixture/image-model",
})

try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setBounds({ x: 70, y: 54, width: 1440, height: 900 })
    win.show()
  })
  await page.waitForSelector(".welcome", { timeout: 90000 })

  Object.assign(ids, await page.evaluate(async ({ prefix, workspace }) => {
    const create = async (title) => {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location: { directory: workspace }, title, model: null }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(`create session: ${response.status} ${JSON.stringify(body)}`)
      return body.data.id
    }
    const first = await create(`${prefix} A`)
    const second = await create(`${prefix} B`)
    const vueApp = document.querySelector("#app").__vue_app__
    const store = vueApp?.config.globalProperties.$pinia?._s.get("sessions")
    if (!store) throw new Error("sessions store unavailable")
    await store.selectSession(first)
    return { first, second }
  }, { prefix, workspace }))
  await page.waitForSelector(".composer-box textarea", { timeout: 40000 })

  // 未拦截的真实引擎接口：核验 2.3.2 当前运行时的空列表响应结构。
  out.actualJobEndpoint = await page.evaluate(async (sessionID) => {
    const response = await fetch(`/api/experimental/job?sessionID=${encodeURIComponent(sessionID)}&descendants=true&kind=image&status=running`)
    const body = await response.json()
    return { status: response.status, dataIsArray: Array.isArray(body.data), count: body.data?.length }
  }, ids.first)
  check("realJobEndpointContract", out.actualJobEndpoint.status === 200 && out.actualJobEndpoint.dataIsArray, out.actualJobEndpoint)

  // 普通运行状态：只出现 thinking-particles，不出现图片点阵或原包演示文案。
  await page.evaluate(() => {
    const pinia = document.querySelector("#app").__vue_app__.config.globalProperties.$pinia
    Object.assign(pinia.state.value.sessions, { running: true, live: [], imageJobs: [] })
  })
  await page.waitForSelector('[data-state="thinking"] [data-motion-component="thinking-particles"] canvas')
  const animatedA = await canvasSignature()
  await page.waitForTimeout(350)
  const animatedB = await canvasSignature()
  out.thinking = {
    animatedA,
    animatedB,
    aiCount: await page.locator('[data-motion-component="ai-generating"]').count(),
    demoSteps: await page.locator(".tp-step").count(),
    demoCopy: await page.getByText("Find a birthday gift for my brother.", { exact: true }).count(),
    label: await page.locator('[data-state="thinking"]').textContent(),
  }
  check("thinkingParticlesOnly", out.thinking.aiCount === 0 && out.thinking.demoSteps === 0 && out.thinking.demoCopy === 0)
  check("thinkingCanvasVisible", animatedA.visible > 100 && animatedA.width > 0 && animatedA.height > 0, out.thinking)
  check("thinkingCanvasAnimates", animatedA.hash !== animatedB.hash)
  check("thinkingLabel", out.thinking.label.includes("正在思考"))
  await page.screenshot({ path: resolve(docsDir, "v17-01-thinking-particles.png") })

  // 减少动态效果：保留静态粒子图形，但帧内容不再变化。
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.waitForTimeout(700)
  const reducedA = await canvasSignature()
  await page.waitForTimeout(300)
  const reducedB = await canvasSignature()
  check("reducedMotionStatic", reducedA.visible > 100 && reducedA.hash === reducedB.hash, { reducedA, reducedB })
  await page.emulateMedia({ reducedMotion: "no-preference" })

  await page.evaluate(() => {
    document.querySelector("#app").__vue_app__.config.globalProperties.$pinia.state.value.sessions.running = false
  })
  await page.waitForSelector('[data-state="thinking"]', { state: "hidden" })
  check("thinkingUnmounts", await page.locator('[data-motion-component="thinking-particles"]').count() === 0)

  // 后续图片 Job 是明确标注的网络夹具，用来验证状态绑定、轮询与 stale response 清理。
  await page.route("**/api/experimental/job**", async (route) => {
    const url = new URL(route.request().url())
    const sessionID = url.searchParams.get("sessionID") ?? ""
    jobRequests.push({
      sessionID,
      descendants: url.searchParams.get("descendants"),
      kind: url.searchParams.get("kind"),
      status: url.searchParams.get("status"),
      mode: jobMode,
    })
    const fulfill = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) })
    if (sessionID !== ids.first) return fulfill([])
    if (jobMode === "error") return route.fulfill({ status: 404, contentType: "application/json", body: "{}" })
    if (jobMode === "hold") {
      heldStarted = true
      await new Promise((resolve) => { releaseHeld = resolve })
      return fulfill([runningJob(sessionID)])
    }
    return fulfill(jobMode === "running" ? [runningJob(sessionID)] : [])
  })

  // 助手本轮已结束（running=false），后台图片 Job 仍必须独立显示。
  await page.evaluate(async () => {
    const store = document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions")
    store.running = false
    await store.refreshImageJobs()
  })
  await page.waitForSelector('[data-state="image-generating"] [data-motion-component="ai-generating"]')
  out.image = {
    label: await page.locator('[data-state="image-generating"]').textContent(),
    dots: await page.locator('[data-state="image-generating"] .tg-dot').count(),
    particles: await page.locator('[data-motion-component="thinking-particles"]').count(),
    query: jobRequests.at(-1),
  }
  check("imageJobWithoutRunningTurn", out.image.label.includes("正在生成图片") && out.image.dots === 400, out.image)
  check("imageJobQuery", out.image.query?.sessionID === ids.first && out.image.query?.descendants === "true" && out.image.query?.kind === "image" && out.image.query?.status === "running")
  check("imageDoesNotShowThinkingParticles", out.image.particles === 0)
  await page.screenshot({ path: resolve(docsDir, "v17-02-image-generating.png") })

  const pollsBefore = jobRequests.length
  await page.waitForTimeout(1350)
  check("runningImageJobPolls", jobRequests.length > pollsBefore && await page.locator('[data-state="image-generating"]').count() === 1)

  jobMode = "empty"
  await page.waitForSelector('[data-state="image-generating"]', { state: "hidden", timeout: 5000 })
  check("finishedImageJobHides", await page.locator('[data-motion-component="ai-generating"]').count() === 0)

  // 普通执行与图片 Job 同时存在时，图片反馈优先；Job 结束后才回到普通思考粒子。
  await page.evaluate(async () => {
    const store = document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions")
    store.running = true
    await store.refreshImageJobs()
  })
  jobMode = "running"
  await page.evaluate(async () => {
    await document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions").refreshImageJobs()
  })
  await page.waitForSelector('[data-state="image-generating"]')
  check("imageTakesVisualPriority", await page.locator('[data-motion-component="thinking-particles"]').count() === 0)
  jobMode = "empty"
  await page.waitForSelector('[data-state="thinking"]', { timeout: 5000 })
  check("finishedJobRestoresThinking", await page.locator('[data-motion-component="thinking-particles"]').count() === 1)
  await page.evaluate(() => {
    document.querySelector("#app").__vue_app__.config.globalProperties.$pinia.state.value.sessions.running = false
  })
  await page.waitForSelector('[data-state="thinking"]', { state: "hidden" })

  jobMode = "error"
  expectingJobError = true
  await page.evaluate(async () => {
    await document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions").refreshImageJobs()
  })
  await page.waitForTimeout(100)
  expectingJobError = false
  check("unsupportedJobApiFailsClosed", await page.locator('[data-motion-component="ai-generating"]').count() === 0)

  // 旧会话的延迟响应不得在切换后复活图片动画。
  jobMode = "hold"
  await page.evaluate(() => {
    const store = document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions")
    void store.refreshImageJobs()
  })
  for (let attempt = 0; attempt < 50 && !heldStarted; attempt++) await page.waitForTimeout(50)
  if (!heldStarted) throw new Error("held image job request did not start")
  await page.evaluate(async (second) => {
    await document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions").selectSession(second)
  }, ids.second)
  releaseHeld?.()
  await page.waitForTimeout(300)
  out.switch = await page.evaluate(() => ({
    currentId: document.querySelector("#app").__vue_app__.config.globalProperties.$pinia.state.value.sessions.currentId,
    images: document.querySelectorAll('[data-motion-component="ai-generating"]').length,
    particles: document.querySelectorAll('[data-motion-component="thinking-particles"]').length,
  }))
  check("sessionSwitchDropsStaleImageJob", out.switch.currentId === ids.second && out.switch.images === 0 && out.switch.particles === 0, out.switch)
} catch (error) {
  fatal = String(error?.stack || error).split("\n").slice(0, 9).join("\n")
  out.failures.push("fatal")
} finally {
  releaseHeld?.()
  out.errors = errors
  if (fatal) out.fatal = fatal
  console.log(JSON.stringify(out, null, 1))
  writeFileSync(resolve(rootDir, "spike/v17-status-result.json"), JSON.stringify(out, null, 1))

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
  for (const path of [workspace, userData, engineHome]) rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

if (fatal || out.failures.length || errors.length) process.exitCode = 1
