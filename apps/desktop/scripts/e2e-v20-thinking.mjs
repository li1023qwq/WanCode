// 第 20 轮：思考区重做。
// 收起时只是一行「思考中 / 已思考 + 耗时」，展开后是模型真实的推理原文；
// 不再有"理解需求 / 推演思路 / 调用工具 / 执行验证 / 组织回答"五阶段清单，也没有 5/5 假计数。
// 会话创建走真实引擎，消息、工具块与流式 delta 使用网络夹具并在结果里明确标注，
// 本轮不调用真实模型，因此不能把夹具结果写成真实推理内容。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, appVersion, docsDir, rootDir } from "./paths.mjs"

const usePackaged = process.env.WANCODE_PACKAGED !== undefined && process.env.WANCODE_PACKAGED !== "0"
const stamp = Date.now()
const prefix = `思考验收 ${stamp}`
const workspace = resolve(rootDir, `spike/thinking-workspace-${stamp}`)
const userData = resolve(tmpdir(), `wancode-e2e-thinking-profile-${stamp}`)
const engineHome = resolve(tmpdir(), `wancode-e2e-thinking-engine-${stamp}`)
for (const path of [workspace, userData, engineHome]) rmSync(path, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "thinking fixture\n")

const app = await electron.launch({
  executablePath: usePackaged
    ? resolve(appDir, process.env.WANCODE_PACKAGED_EXE || "release/0.6.0/win-unpacked/WanCode.exe")
    : resolve(appDir, "node_modules/electron/dist/electron.exe"),
  args: usePackaged ? [`--user-data-dir=${userData}`] : [".", `--user-data-dir=${userData}`],
  cwd: appDir,
  env: { ...process.env, WANCODE_ENGINE_HOME: engineHome },
})
const page = await app.firstWindow({ timeout: 120000 })
const out = {
  checks: {},
  failures: [],
  fixtureOnly: ["reasoning/tool blocks", "streaming text delta", "execution finished"],
}
const errors = []
let fatal = ""
let sessionID = ""

out.runtimeVersion = await app.evaluate(({ app: electronApp }) => electronApp.getVersion())
check("versionMatches", out.runtimeVersion === appVersion, {
  expected: appVersion,
  actual: out.runtimeVersion,
  packaged: usePackaged,
})

page.on("console", (message) => {
  if (message.type() !== "error") return
  errors.push(message.text().slice(0, 400))
})
page.on("pageerror", (error) => errors.push(String(error).slice(0, 400)))

function check(name, value, detail) {
  out.checks[name] = Boolean(value)
  if (detail !== undefined) out[name] = detail
  if (!value && !out.failures.includes(name)) out.failures.push(name)
}

const userText = "思考区不要编阶段，把真实推理原文给出来。"
const reasoningBlock = {
  type: "reasoning",
  text: "先确认思考区现在是不是在编阶段。\n再确认推理原文能不能原样透出来。",
}
const readTool = {
  type: "tool",
  id: "tool_fixture_read",
  name: "read",
  state: { status: "completed", input: { path: "apps/ui/src/components/ChatTimeline.vue" } },
}
const grepTool = {
  type: "tool",
  id: "tool_fixture_grep",
  name: "grep",
  state: { status: "completed", input: { pattern: "ThinkingParticles" } },
}
const shellTool = {
  type: "tool",
  id: "tool_fixture_shell",
  name: "shell",
  state: { status: "running", input: { command: "npm --prefix apps/ui run typecheck" } },
}

/** 直接往 store 里塞一轮消息，比走网络夹具更贴近真实渲染路径。 */
async function seedTurn(content, running) {
  await page.evaluate(
    ({ blocks, user, running: isRunning }) => {
      const store = document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions")
      const now = Date.now()
      const messages = []
      if (blocks?.length) {
        messages.push({
          id: "msg_a1",
          type: "assistant",
          agent: "build",
          time: { created: now - 600 },
          content: blocks,
        })
      }
      messages.push({ id: "msg_u1", type: "user", time: { created: now - 900 }, text: user })
      store.messages = messages
      store.running = isRunning
    },
    { blocks: content, user: userText, running },
  )
  await page.waitForTimeout(200)
}

async function panel() {
  return page.evaluate(() => {
    const root = document.querySelector(".thinking-process")
    if (!root) return null
    const body = root.querySelector(".tp-body")
    const inner = root.querySelector(".tp-body-inner")
    return {
      state: root.getAttribute("data-state"),
      expanded: root.classList.contains("expanded"),
      title: root.querySelector(".tp-title")?.textContent?.trim() ?? "",
      time: root.querySelector(".tp-time")?.textContent?.trim() ?? "",
      status: root.querySelector(".tp-status")?.textContent?.trim() ?? "",
      reasoning: root.querySelector(".tp-reasoning")?.textContent?.trim() ?? "",
      bodyOpen: Boolean(body?.classList.contains("open")),
      bodyHeight: inner ? Math.round(inner.getBoundingClientRect().height) : 0,
      headHeight: Math.round(root.querySelector(".tp-head")?.getBoundingClientRect().height ?? 0),
      // 推理正文和"思考中"应该左对齐，看起来才像同一块内容而不是两块。
      titleLeft: Math.round(root.querySelector(".tp-title")?.getBoundingClientRect().left ?? 0),
      reasoningLeft: Math.round(root.querySelector(".tp-reasoning")?.getBoundingClientRect().left ?? 0),
      glyphLeft: Math.round(root.querySelector(".tp-glyph")?.getBoundingClientRect().left ?? 0),
      railLeft: Math.round(inner?.getBoundingClientRect().left ?? 0),
      fakeSteps: root.querySelectorAll(".think-step").length,
      fakeCounter: root.querySelectorAll(".tp-count").length,
      fakeProgress: root.querySelectorAll(".tp-progress").length,
      stepLabels: ["理解需求", "推演思路", "调用工具", "执行验证", "组织回答"].filter((label) =>
        (root.textContent ?? "").includes(label),
      ),
    }
  })
}

try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setBounds({ x: 70, y: 54, width: 1440, height: 900 })
    win.show()
  })
  await page.waitForSelector(".welcome", { timeout: 90000 })

  sessionID = await page.evaluate(
    async ({ prefix, workspace }) => {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ location: { directory: workspace }, title: `${prefix} A`, model: null }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(`create session: ${response.status} ${JSON.stringify(body)}`)
      return body.data.id
    },
    { prefix, workspace },
  )
  await page.evaluate(async (id) => {
    const store = document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions")
    await store.selectSession(id)
  }, sessionID)
  await page.waitForSelector(".composer-box textarea", { timeout: 40000 })

  // 1) 只有用户消息：面板出现，正文是"等待模型响应…"这类真实状态，不是编出来的阶段。
  await seedTurn(null, true)
  const waiting = await panel()
  check("panelAppearsWhileRunning", waiting?.state === "thinking", waiting)
  check("runningTitle", waiting?.title === "思考中", waiting?.title)
  check("elapsedIsShown", /^\d+s$/.test(waiting?.time ?? ""), waiting?.time)
  check("waitingStatusIsReal", (waiting?.status ?? "").includes("等待模型响应"), waiting?.status)
  check("noFakeSteps", waiting?.fakeSteps === 0 && waiting?.stepLabels.length === 0, waiting)
  check("noFakeCounterOrProgress", waiting?.fakeCounter === 0 && waiting?.fakeProgress === 0, waiting)
  check("collapsedByDefaultIsOneLine", (waiting?.headHeight ?? 0) <= 26, waiting?.headHeight)
  await page.screenshot({ path: resolve(docsDir, "v20-01-thinking-waiting.png") })

  // 2) 真实推理块 + 工具块出现：展开后是推理原文，工具仍然由工具卡片负责。
  await seedTurn([reasoningBlock, readTool, grepTool, shellTool], true)
  const running = await panel()
  check("reasoningIsReal", (running?.reasoning ?? "").includes("编阶段"), running?.reasoning)
  check("noFakeStepsAfterTools", running?.fakeSteps === 0 && running?.stepLabels.length === 0, running)
  check("expandedByDefaultWhileRunning", running?.expanded === true && running?.bodyOpen === true, running)
  check(
    "reasoningAlignsWithTitle",
    Math.abs((running?.reasoningLeft ?? 0) - (running?.titleLeft ?? 0)) <= 2,
    { titleLeft: running?.titleLeft, reasoningLeft: running?.reasoningLeft },
  )
  await page.screenshot({ path: resolve(docsDir, "v20-02-thinking-running.png") })

  // 3) 手动收起：只剩一行标题，正文高度归零。
  await page.locator(".tp-head").click()
  await page.waitForTimeout(420)
  const collapsed = await panel()
  check("manualCollapseCollapses", collapsed?.expanded === false && collapsed?.bodyOpen === false, collapsed)
  check("collapsedBodyHasNoHeight", (collapsed?.bodyHeight ?? 1) === 0, collapsed?.bodyHeight)
  await page.screenshot({ path: resolve(docsDir, "v20-03-thinking-collapsed.png") })

  // 4) 完成后自动收起，标题变成"已思考 + 耗时"。
  await page.evaluate(() => {
    document.querySelector("#app").__vue_app__.config.globalProperties.$pinia.state.value.sessions.running = false
  })
  await page.waitForTimeout(260)
  const finished = await panel()
  check("finishCollapses", finished?.state === "thought" && finished?.expanded === false, finished)
  check("finishedTitle", finished?.title === "已思考", finished?.title)
  check("finishedKeepsDuration", /^\d+s$/.test(finished?.time ?? ""), finished?.time)
  await page.screenshot({ path: resolve(docsDir, "v20-04-thinking-done.png") })

  // 5) 完成后手动展开：推理原文仍可回看。
  await page.locator(".tp-head").click()
  await page.waitForTimeout(420)
  const reopened = await panel()
  check("reopenShowsReasoning", reopened?.expanded === true && (reopened?.reasoning ?? "").includes("编阶段"), reopened)
  await page.screenshot({ path: resolve(docsDir, "v20-05-thinking-reopened.png") })

  // 5b) 浅色主题下同样成立：文字层级不能塌成一片。
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light"
    document.documentElement.setAttribute("theme-mode", "light")
  })
  await page.waitForTimeout(260)
  const light = await panel()
  check("lightThemeStillReadable", (light?.reasoning ?? "").includes("编阶段") && (light?.expanded ?? false) === true, light)
  await page.screenshot({ path: resolve(docsDir, "v20-06-thinking-light.png") })
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark"
    document.documentElement.setAttribute("theme-mode", "dark")
  })
  await page.waitForTimeout(160)

  // 6) 本轮没有任何推理：面板整体消失，不留空壳。
  await page.evaluate(() => {
    const store = document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("sessions")
    store.messages = [
      {
        id: "msg_a2",
        type: "assistant",
        agent: "build",
        time: { created: Date.now() - 400 },
        content: [{ type: "text", text: "直接回答，没有推理。" }],
      },
      { id: "msg_u1", type: "user", time: { created: Date.now() - 700 }, text: "直接回答" },
    ]
  })
  await page.waitForTimeout(320)
  const noReasoning = await page.evaluate(() => document.querySelectorAll(".thinking-process").length)
  check("noEmptyShellWithoutReasoning", noReasoning === 0, { count: noReasoning })

  // 旧的面板元素一个都不该残留。
  out.legacy = await page.evaluate(() => ({
    steps: document.querySelectorAll(".think-step").length,
    count: document.querySelectorAll(".tp-count").length,
    progress: document.querySelectorAll(".tp-progress").length,
    raw: document.querySelectorAll(".tp-raw").length,
  }))
  check("noLegacyPanelParts", Object.values(out.legacy).every((value) => value === 0), out.legacy)
} catch (error) {
  fatal = String(error?.stack || error).split("\n").slice(0, 10).join("\n")
  out.failures.push("fatal")
} finally {
  out.errors = errors
  if (fatal) out.fatal = fatal
  console.log(JSON.stringify(out, null, 1))
  writeFileSync(resolve(rootDir, "spike/v20-thinking-result.json"), JSON.stringify(out, null, 1))

  if (sessionID) {
    await page.evaluate(async (id) => {
      await fetch(`/api/session/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {})
    }, sessionID).catch(() => {})
  }
  await app.close().catch(() => {})
  for (const path of [workspace, userData, engineHome]) {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (fatal || out.failures.length || errors.length) process.exitCode = 1
