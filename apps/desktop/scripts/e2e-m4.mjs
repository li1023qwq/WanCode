import { execFileSync } from "node:child_process"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir, packagedExe } from "./paths.mjs"
import { paths as configPaths, readConfig } from "../src/config-store.js"

const workspace = resolve(rootDir, "spike/m4-workspace")
const electronExe = resolve(appDir, "node_modules/electron/dist/electron.exe")
const engineHome = process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, "WanCode", "engine")
  : resolve(rootDir, "spike/m4-engine-home")

rmSync(workspace, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello\n")
execFileSync("git", ["init", "-q"], { cwd: workspace })
execFileSync("git", ["add", "note.txt"], { cwd: workspace })
execFileSync("git", ["-c", "user.email=e2e@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"], {
  cwd: workspace,
})

// 默认跑开发壳（electron .）；给了 WANCODE_PACKAGED_EXE 就对着打包产物跑同一套断言。
const usePackaged = Boolean(process.env.WANCODE_PACKAGED_EXE)
const app = usePackaged
  ? await electron.launch({ executablePath: packagedExe() })
  : await electron.launch({ executablePath: electronExe, args: ["."], cwd: appDir })
const page = await app.firstWindow({ timeout: 120000 })

const errors = []
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text())
})
page.on("pageerror", (error) => errors.push(String(error)))

const result = { settings: {}, config: {}, stream: {}, session: {}, leaks: [] }

function diskConfig() {
  const read = readConfig(engineHome)
  return { model: read.config.model ?? "", permissions: read.config.permissions ?? [], languageOn: read.languageOn }
}

async function optionTexts() {
  return page.locator(".t-select__dropdown .t-select-option").allInnerTexts()
}

try {
  await page.waitForSelector(".welcome", { timeout: 120000 })

  // ---------- 设置页 ----------
  await page.locator(".sidebar-footer").getByText("设置").click()
  await page.waitForSelector(".settings", { timeout: 15000 })
  result.settings.sections = await page.locator(".settings-block .block-title").allInnerTexts()

  // 默认模型：选目录里第二个可选项，落盘应能在配置文件里读到
  const modelSelect = page.locator(".settings-block").filter({ hasText: "默认模型" }).locator(".t-input").first()
  await modelSelect.click()
  await page.waitForSelector(".t-select__dropdown .t-select-option", { timeout: 10000 })
  const options = await optionTexts()
  const pick = options.length > 2 ? 2 : 1
  await page.locator(".t-select__dropdown .t-select-option").nth(pick).click()
  await page.waitForTimeout(1500)
  result.config.afterModel = diskConfig()
  result.config.pickedOption = (options[pick] ?? "").trim()

  // 权限预设
  await page.locator(".settings-block").filter({ hasText: "权限策略" }).locator(".t-radio").filter({ hasText: "执行命令前先问我" }).click()
  await page.waitForTimeout(1000)
  result.config.afterPreset = diskConfig()

  // 中文回复开关：每次点击都校验「开关 DOM 状态」与「磁盘状态」同步，漏点就补点
  const languageSwitch = () => page.locator(".settings-block").filter({ hasText: "回复语言" }).locator(".t-switch")
  const switchOn = async () => (await languageSwitch().getAttribute("class")).includes("t-is-checked")

  async function setLanguage(expectOn) {
    for (let attempt = 0; attempt < 4; attempt++) {
      if ((await switchOn()) === expectOn && diskConfig().languageOn === expectOn) return true
      if ((await switchOn()) !== expectOn) {
        await languageSwitch().click()
        await page.waitForTimeout(1200)
      } else {
        // DOM 已到位但磁盘没跟上：等一会儿再看
        await page.waitForTimeout(1200)
      }
    }
    return (await switchOn()) === expectOn && diskConfig().languageOn === expectOn
  }

  result.config.languageBefore = diskConfig()
  result.config.turnOff = await setLanguage(false)
  result.config.languageOffDisk = diskConfig()
  result.config.turnOn = await setLanguage(true)
  result.config.languageFinal = diskConfig()

  // 服务商密钥：搜索 + 展开输入（不提交真实密钥）
  await page.locator(".settings-block").filter({ hasText: "服务商密钥" }).locator("input").first().fill("openai")
  await page.waitForTimeout(800)
  result.settings.providerRows = await page.locator(".provider-row").count()
  await page.locator(".provider-row").first().getByText("填写密钥").click()
  await page.waitForTimeout(500)
  result.settings.keyInputType = await page.locator(".provider-form input").first().getAttribute("type")
  await page.screenshot({ path: resolve(docsDir, "m4-01-settings.png") })

  // 恢复成不额外拦截，避免影响后面的对话
  await page
    .locator(".settings-block")
    .filter({ hasText: "权限策略" })
    .locator(".t-radio")
    .filter({ hasText: "跟随默认" })
    .click()
  await page.waitForTimeout(800)
  await page.locator(".settings-head").getByText("关闭").click()
  for (let i = 0; i < 20 && (await page.locator(".settings").count()) > 0; i++) await page.waitForTimeout(300)
  result.settingsClosed = (await page.locator(".settings").count()) === 0

  // ---------- 新建会话 + 流式 + 中文输出 ----------
  // 指令文件由引擎的文件监听加载，留几秒让它跟上
  await page.waitForTimeout(5000)
  result.config.agentsBeforeChat = diskConfig()

  // 侧栏的「新建会话」不受主区遮罩影响，点它更稳
  const stamp = Date.now().toString().slice(-5)
  await page.locator(".sidebar .new-session").click()
  await page.waitForSelector(".dialog-form", { timeout: 15000 })
  const inputs = page.locator(".dialog-form input")
  await inputs.nth(0).fill(workspace)
  await inputs.nth(1).fill(`M4 验收 ${stamp}`)
  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".composer textarea", { timeout: 30000 })

  const composer = page.locator(".composer textarea")
  await composer.fill("Say hello in one short sentence.")
  await composer.press("Enter")

  // 抓逐字输出：轮询 .streaming 是否出现过，并记录最长文本
  let sawStreaming = false
  let caretSeen = false
  let longest = 0
  const streamDeadline = Date.now() + 120000
  while (Date.now() < streamDeadline) {
    const streaming = page.locator(".msg-assistant.streaming")
    if ((await streaming.count()) > 0) {
      sawStreaming = true
      const text = await streaming.innerText()
      longest = Math.max(longest, text.length)
      if ((await streaming.locator(".stream-caret").count()) > 0) caretSeen = true
    }
    if (!sawStreaming && (await page.locator(".thinking").count()) === 0 && (await page.locator(".msg-assistant").count()) > 0) break
    if (sawStreaming && (await page.locator(".msg-assistant.streaming").count()) === 0) break
    await page.waitForTimeout(120)
  }
  await page
    .waitForFunction(() => !document.body.innerText.includes("正在执行"), null, { timeout: 180000 })
    .catch(() => {})
  await page.waitForTimeout(1500)

  const reply = await page.locator(".msg-assistant").last().innerText()
  result.stream = {
    sawStreaming,
    caretSeen,
    longestStreamChars: longest,
    chineseReply: /[一-龥]/.test(reply),
    reply: reply.replace(/\s+/g, " ").slice(0, 90),
    topBarModel: await page.locator(".topbar-actions .t-input__inner").nth(1).inputValue().catch(() => ""),
  }
  await page.screenshot({ path: resolve(docsDir, "m4-02-streaming.png") })

  // ---------- 会话重命名 ----------
  const createdTitle = `M4 验收 ${stamp}`
  const item = page.locator(".session-item").filter({ hasText: createdTitle }).first()
  await item.hover()
  await item.locator(".session-menu").click()
  await item.locator(".session-popover").getByText("重命名").click()
  await page.waitForSelector(".session-rename", { timeout: 10000 })
  const renamed = `改名后的会话 ${Date.now().toString().slice(-4)}`
  await page.locator(".session-rename").fill(renamed)
  await page.locator(".session-rename").press("Enter")
  await page.waitForTimeout(1500)
  result.session.renamedVisible = (
    await page.locator(".session-item").filter({ hasText: renamed }).count()
  ) > 0

  // ---------- 会话删除 ----------
  const target = page.locator(".session-item").filter({ hasText: renamed }).first()
  await target.click()
  await page.waitForTimeout(1200)
  await target.hover()
  await target.locator(".session-menu").click()
  await target.locator(".session-popover").getByText("删除").click()
  await page.waitForTimeout(2500)
  const titles = (await page.locator(".session-title").allInnerTexts()).map((t) => t.trim())
  result.session.deletedTitleGone = !titles.includes(renamed)
  result.session.remainingTitles = titles
  // 当前会话被删掉后应回到欢迎页
  result.session.backToWelcome = (await page.locator(".welcome").count()) > 0
  await page.screenshot({ path: resolve(docsDir, "m4-03-after-delete.png") })

  const bodyText = await page.locator("body").innerText()
  for (const needle of ["Basic ", "opencode:", "127.0.0.1:4"]) {
    if (bodyText.includes(needle)) result.leaks.push(needle)
  }
} finally {
  await app.close()
}

console.log(JSON.stringify(result, null, 2))
console.log("console errors:", errors.length ? errors : "none")
