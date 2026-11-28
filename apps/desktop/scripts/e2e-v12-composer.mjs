// 第 4 步验收：Composer 原生重写（React 岛已删除）+ 附件 / 模式 / 专家 / 权限 / 档位 全部接真接口。
// 默认跑开发壳（apps/desktop + 已构建的 ui/dist）；WANCODE_PACKAGED=1 跑打包产物。
// 一律用独立 --user-data-dir，绝不去动用户正在跑的 WanCode.exe。
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir, packagedExe } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/composer-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-composer-profile")
const sessionTitle = `输入框验收 ${Date.now()}`
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello wancode\n")
execFileSync("git", ["init", "-q"], { cwd: workspace })
execFileSync("git", ["add", "note.txt"], { cwd: workspace })
execFileSync("git", ["-c", "user.email=e2e@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"], { cwd: workspace })

const usePackaged = process.env.WANCODE_PACKAGED !== undefined && process.env.WANCODE_PACKAGED !== "0"
const devElectron = resolve(appDir, "node_modules/electron/dist/electron.exe")

const app = usePackaged
  ? await electron.launch({ executablePath: packagedExe(), args: [`--user-data-dir=${userData}`] })
  : await electron.launch({ executablePath: devElectron, args: [".", `--user-data-dir=${userData}`], cwd: appDir })

const page = await app.firstWindow({ timeout: 120000 })
await page.setViewportSize({ width: 1320, height: 880 })

const out = {}
process.on("uncaughtException", (error) => {
  console.log(JSON.stringify(out, null, 1))
  console.error("E2E 中断:", String(error).split("\n")[0])
  app.close().catch(() => {})
  process.exit(1)
})

const errs = []
page.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 300)))
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)))

// 原生文件选择框没法在 e2e 里填：在主进程换成固定返回值，并按类型记录被调用过。
// dialog 是 require 出来的同一个对象，改属性对 main.js 的 ESM 绑定同样生效。
// 文件模式返回一个真文件，目录模式返回工作区本身，正好验证「先选类型再选路径」。
await app.evaluate(
  ({ dialog }, paths) => {
    globalThis.__pickCalls = []
    dialog.showOpenDialog = async (_parent, options) => {
      const properties = options?.properties ?? []
      globalThis.__pickCalls.push(properties)
      const dirOnly = properties.includes("openDirectory") && !properties.includes("openFile")
      return { canceled: false, filePaths: [dirOnly ? paths[1] : paths[0]] }
    }
  },
  [join(workspace, "note.txt"), `${workspace}\\`],
)

// 抓最后一次 prompt 请求体：附件链路的真相在这里，不在界面上
await page.evaluate(() => {
  const w = window
  w.__captured = []
  if (w.__origFetch) w.fetch = w.__origFetch
  const original = w.fetch.bind(w)
  w.__origFetch = original
  w.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url ?? ""
    if (url.includes("/prompt") && init?.body) w.__captured.push({ url, body: String(init.body) })
    return original(input, init)
  }
})

const ta = () => page.locator(".composer-box textarea")

// —— 1. 结构：React 岛没了，控件都在 ——
await page.waitForSelector(".welcome", { timeout: 90000 })
await page.locator(".welcome-actions button").click()
await page.waitForSelector(".dialog-form")
await page.locator(".dialog-form .t-input input").first().fill(workspace)
await page.locator(".dialog-form .t-input input").nth(1).fill(sessionTitle)
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".composer-box textarea", { timeout: 40000 })
await page.waitForTimeout(1200)

out.structure = await page.evaluate(() => {
  const box = document.querySelector(".composer-box")
  const bar = box.querySelector(".composer-bar")
  const taEl = box.querySelector("textarea")
  return {
    reactIslandGone: !document.querySelector(".composer-host") && !customElements.get("deep-agent-composer"),
    boxWidth: Math.round(box.getBoundingClientRect().width),
    toolbar: {
      plus: Boolean(bar.querySelector('.bar-btn[aria-label="添加"]')),
      clip: Boolean(bar.querySelector('.bar-btn[aria-label="添加文件或文件夹"]')),
      chips: [...bar.querySelectorAll(".bar-chip")].map((b) => b.textContent.replace(/\s+/g, " ").trim()),
      send: Boolean(bar.querySelector(".send-btn")),
    },
    placeholder: taEl.placeholder,
    // 单行高度：自动增高要在后面被证明真的会变
    height1: Math.round(taEl.getBoundingClientRect().height),
    sendDisabledWhenEmpty: bar.querySelector(".send-btn").disabled,
  }
})

// —— 2. 自动增高 + Shift+Enter 换行不发送 ——
await ta().click()
await page.keyboard.type("第一行")
await page.keyboard.press("Shift+Enter")
await page.keyboard.type("第二行")
await page.waitForTimeout(500)
out.grow = await page.evaluate(() => {
  const taEl = document.querySelector(".composer-box textarea")
  return { value: taEl.value, height2: Math.round(taEl.getBoundingClientRect().height) }
})
out.grow.sentOnShiftEnter = await page.evaluate(() => window.__captured.length > 0)

// —— 3. + 面板：模式 / 专家（技能看引擎有没有）——
await page.locator('.bar-btn[aria-label="添加"]').click()
await page.waitForSelector(".plus-pop")
out.plus = await page.evaluate(() => ({
  rail: [...document.querySelectorAll(".plus-row")].map((b) => b.textContent.trim()),
  // 二级浮层贴着当前分组向右展开，默认展示模式
  flyoutVisible: Boolean(document.querySelector(".plus-sub")),
  modeOptions: [...document.querySelectorAll(".plus-sub .opt-row")].map((b) => ({
    name: b.querySelector(".opt-name")?.textContent?.trim(),
    desc: (b.querySelector(".opt-desc")?.textContent ?? "").slice(0, 28),
    lottie: Boolean(b.querySelector(".lottie-icon svg")),
    active: b.classList.contains("is-active"),
  })),
}))

// 选 Plan：模式是真的写进 session.agent
await page.locator(".plus-sub .opt-row", { hasText: "Plan" }).click()
await page.waitForTimeout(1200)
out.plus.agentAfterPlan = await page.evaluate(async () => {
  const list = await (await fetch("/api/session")).json()
  const me = (list.data ?? []).find((s) => (s.title || "").startsWith("输入框验收"))
  return me?.agent ?? null
})

// 专家：勾一个，应当出现附件 chip
await page.locator('.bar-btn[aria-label="添加"]').click()
await page.waitForSelector(".plus-pop")
const agentRow = page.locator(".plus-row", { hasText: "专家" })
if (await agentRow.count()) {
  await agentRow.click()
  await page.waitForTimeout(300)
  const first = page.locator(".plus-sub .opt-row").first()
  if (await first.count()) await first.click()
  await page.waitForTimeout(400)
  await page.keyboard.press("Escape")
} else {
  await page.keyboard.press("Escape")
}
out.plus.expertChip = await page.evaluate(() => [...document.querySelectorAll(".att-chip.is-extra")].map((c) => c.textContent.trim()))

// —— 4. 📎 附件：先出类型菜单，再按类型打开对应选择框 ——
await page.locator('.bar-btn[aria-label="添加文件或文件夹"]').click()
await page.waitForSelector(".attach-pop")
out.attach = {
  menu: await page.evaluate(() => [...document.querySelectorAll(".attach-pop .opt-row")].map((b) => b.textContent.replace(/\s+/g, " ").trim())),
}
await page.locator(".attach-pop .opt-row").nth(0).click()
await page.waitForTimeout(700)
await page.locator('.bar-btn[aria-label="添加文件或文件夹"]').click()
await page.waitForSelector(".attach-pop")
await page.locator(".attach-pop .opt-row").nth(1).click()
await page.waitForTimeout(700)
out.attach.chips = await page.evaluate(() => ({
  chips: [...document.querySelectorAll(".composer-attachments .att-chip")].map((c) => ({
    text: c.textContent.trim(),
    title: c.getAttribute("title"),
  })),
  extraCount: document.querySelectorAll(".att-chip.is-extra").length,
}))
out.attach.pickCalls = await app.evaluate(() => globalThis.__pickCalls)

// 摘掉目录那一枚（第 2 个 chip），只留文本文件 + 专家，免得引擎去读一个目录
await page.locator(".composer-attachments .att-chip").nth(1).locator(".att-x").click()
await page.waitForTimeout(400)
out.attach.afterRemove = await page.evaluate(() => ({
  count: document.querySelectorAll(".composer-attachments .att-chip").length,
  left: [...document.querySelectorAll(".composer-attachments .att-chip")].map((c) => c.textContent.trim()),
}))

// —— 5. 权限 chip：写 session.permissions 并读回来 ——
await page.locator(".bar-chip", { hasText: "请求批准" }).click()
await page.waitForSelector(".composer-pop.list-pop")
out.permission = {
  options: await page.evaluate(() => [...document.querySelectorAll(".list-pop .opt-row")].map((b) => b.textContent.replace(/\s+/g, " ").trim())),
}
await page.locator(".list-pop .opt-row", { hasText: "完全访问" }).click()
await page.waitForTimeout(1200)
out.permission.after = await page.evaluate(async () => {
  const list = await (await fetch("/api/session")).json()
  const me = (list.data ?? []).find((s) => (s.title || "").startsWith("输入框验收"))
  return {
    chip: document.querySelector(".bar-left .bar-chip")?.textContent?.trim(),
    rules: me?.permissions ?? null,
  }
})

// —— 6. 模型与档位：档位 chip 只在模型有多个 variants 时出现，档数跟随模型 ——
const thinkingChip = page.locator(".bar-right .bar-chip:not(.is-model)")
out.model = { hasThinkingChip: Boolean(await thinkingChip.count()) }
if (await thinkingChip.count()) {
  const before = await thinkingChip.textContent()
  await thinkingChip.click()
  await page.waitForSelector(".effort-pop [role=slider]")
  out.model.options = await page.evaluate(() => [...document.querySelectorAll(".effort-stops span")].map((b) => b.textContent.trim()))
  await page.locator(".effort-pop [role=slider]").focus()
  await page.keyboard.press("End")
  await page.waitForTimeout(1200)
  out.model.before = before?.trim()
  out.model.after = (await thinkingChip.textContent())?.trim()
  out.model.sessionVariant = await page.evaluate(async () => {
    const list = await (await fetch("/api/session")).json()
    const me = (list.data ?? []).find((s) => (s.title || "").startsWith("输入框验收"))
    return me?.model?.variant ?? null
  })
}
await page.locator(".bar-chip.is-model").click()
await page.waitForSelector(".composer-pop.list-pop")
out.model.list = await page.evaluate(() => {
  const rows = [...document.querySelectorAll(".list-pop .opt-row")]
  return { count: rows.length, first: rows[0]?.textContent?.replace(/\s+/g, " ").trim(), active: rows.filter((r) => r.classList.contains("is-active")).length }
})
await page.keyboard.press("Escape")

// —— 7. 真发一条：Enter 发送，请求体里要带 files / agents ——
await ta().click()
await page.keyboard.press("Control+a")
await page.keyboard.press("Backspace")
await page.keyboard.type("读一下附件里的文件，只回一个字")
await page.keyboard.press("Enter")
await page.waitForTimeout(2500)
out.send = await page.evaluate(() => ({
  captured: (window.__captured ?? []).slice(-1).map((c) => {
    const body = JSON.parse(c.body)
    return {
      text: body.text,
      files: body.files ?? null,
      agents: body.agents ?? null,
      skills: body.skills ?? null,
      keys: Object.keys(body),
    }
  })[0] ?? null,
  textareaCleared: document.querySelector(".composer-box textarea").value === "",
  chipsCleared: document.querySelectorAll(".composer-attachments .att-chip").length,
  userBubble: document.body.innerText.includes("读一下附件里的文件"),
  running: Boolean(document.querySelector('.send-btn[aria-label="停止"]')),
}))
// 停止按钮真的能打断
if (out.send.running) {
  await page.locator('.send-btn[aria-label="停止"]').click()
  await page.waitForTimeout(1500)
  out.send.stopped = await page.evaluate(() => !document.querySelector('.send-btn[aria-label="停止"]'))
}

// 引擎侧回执：附件有没有被认下来，模式 / 权限 / 档位有没有真的落到会话上
out.engine = await page.evaluate(async () => {
  const s = await (await fetch("/api/session")).json()
  const me = (s.data ?? []).find((x) => (x.title || "").startsWith("输入框验收"))
  if (!me) return { session: false }
  const m = await (await fetch(`/api/session/${encodeURIComponent(me.id)}/message`)).json()
  const raw = JSON.stringify(m.data ?? [])
  return {
    session: true,
    agent: me.agent ?? null,
    variant: me.model?.variant ?? null,
    permissions: me.permissions ?? null,
    messageCount: (m.data ?? []).length,
    mentionsFile: raw.includes("note.txt"),
    hasFilePart: /"files"|file:\/\//.test(raw),
    snippet: raw.slice(0, 420),
  }
})

// —— 8. 泄漏与包体 ——
out.leaks = await page.evaluate(() => {
  const text = document.querySelector(".composer")?.innerText ?? ""
  return { text: text.replace(/\s+/g, " ").trim().slice(0, 160), hasLocal: /127\.0\.0\.1|baseUrl|Basic /.test(text) }
})
const assetDir = resolve(rootDir, "apps/ui/dist/assets")
const jsName = readdirSync(assetDir).filter((f) => /^index-.*\.js$/.test(f))[0]
const distJs = readFileSync(resolve(assetDir, jsName), "utf8")
out.bundle = {
  asset: jsName,
  bytes: Math.round(distJs.length / 1024) + "KB",
  hasReactDOM: distJs.includes("react-dom") || distJs.includes("createRoot"),
  hasGsap: distJs.includes("gsap"),
  hasLottie: distJs.includes("lottie"),
}

// —— 9. 截图 ——
await shot(page, "v12-01-composer.png")
await page.locator('.bar-btn[aria-label="添加"]').click()
await page.waitForTimeout(400)
await shot(page, "v12-02-plus.png")
await page.keyboard.press("Escape")
await page.locator(".bar-chip.is-model").click()
await page.waitForTimeout(400)
await shot(page, "v12-03-model.png")
await page.keyboard.press("Escape")

out.errors = errs

// 清理本系列验收会话，不给用户侧栏留垃圾
out.cleanup = await page.evaluate(async (prefix) => {
  const res = await (await fetch("/api/session")).json()
  const targets = (res.data ?? []).filter((s) => (s.title || "").startsWith(prefix))
  for (const s of targets) await fetch(`/api/session/${encodeURIComponent(s.id)}`, { method: "DELETE" })
  return targets.length
}, "输入框验收")

console.log(JSON.stringify(out, null, 1))
writeFileSync(resolve(rootDir, "spike/v12-composer-result.json"), JSON.stringify(out, null, 1))
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })

// —— 工具函数 ——
async function shot(target, name) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await target.screenshot({ path: resolve(docsDir, name) })
      return
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((resume) => setTimeout(resume, 1500))
    }
  }
}
