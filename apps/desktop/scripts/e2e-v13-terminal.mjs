// 第 5 步验收：终端 pane 打开 → 真命令输出 → 切标签不掉线 → 关标签后 PTY 删除。
// 默认跑开发壳；WANCODE_PACKAGED=1 跑打包产物。独立 user-data-dir，不动用户实例。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, docsDir, rootDir, packagedExe } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/terminal-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-terminal-profile")
const sessionTitle = `终端验收 ${Date.now()}`
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "terminal e2e\n")
execFileSync("git", ["init", "-q"], { cwd: workspace })
execFileSync("git", ["add", "note.txt"], { cwd: workspace })
execFileSync("git", ["-c", "user.email=e2e@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"], {
  cwd: workspace,
})

const usePackaged = process.env.WANCODE_PACKAGED !== undefined && process.env.WANCODE_PACKAGED !== "0"
const devElectron = resolve(appDir, "node_modules/electron/dist/electron.exe")

const app = usePackaged
  ? await electron.launch({ executablePath: packagedExe(), args: [`--user-data-dir=${userData}`] })
  : await electron.launch({ executablePath: devElectron, args: [".", `--user-data-dir=${userData}`], cwd: appDir })

const page = await app.firstWindow({ timeout: 120000 })
await page.setViewportSize({ width: 1320, height: 880 })

const out = {}
const errs = []
page.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 300)))
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)))

process.on("uncaughtException", async (error) => {
  out.fatal = String(error).split("\n").slice(0, 3).join("\n")
  out.errors = errs
  console.log(JSON.stringify(out, null, 1))
  await app.close().catch(() => {})
  process.exit(1)
})

async function shot(name) {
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

async function ptyList() {
  return page.evaluate(async (directory) => {
    const res = await fetch(`/api/pty?location[directory]=${encodeURIComponent(directory)}`)
    const body = await res.json()
    return body.data ?? []
  }, workspace)
}

// 建立会话
await page.waitForSelector(".welcome", { timeout: 90000 })
await page.locator(".welcome-actions button").click()
await page.waitForSelector(".dialog-form")
await page.locator(".dialog-form .t-input input").first().fill(workspace)
await page.locator(".dialog-form .t-input input").nth(1).fill(sessionTitle)
await page.getByRole("button", { name: "创建" }).click()
await page.waitForSelector(".composer-box textarea", { timeout: 40000 })
await page.waitForTimeout(1000)

// 顶栏功能键里应当出现终端；先开文件再开终端，切标签才有对象
out.entry = await page.evaluate(() =>
  [...document.querySelectorAll(".top-action, .top-actions button")]
    .map((b) => b.getAttribute("aria-label") || b.textContent.trim())
    .filter(Boolean)
    .slice(0, 16),
)
out.entry.terminalButton = await page.locator('button[aria-label="终端"]').count()
await page.locator('button[aria-label="工作区文件"]').first().click()
await page.waitForTimeout(800)
await page.locator('button[aria-label="终端"]').first().click()
await page.waitForSelector(".terminal-pane .xterm", { timeout: 30000 })
await page.waitForTimeout(2500)

out.opened = await page.evaluate(() => ({
  pane: Boolean(document.querySelector(".terminal-pane")),
  xterm: Boolean(document.querySelector(".xterm-rows")),
  status: document.querySelector(".term-dot")?.className ?? "",
  shellOptions: [...document.querySelectorAll(".term-shell option")].map((o) => ({
    text: o.textContent.trim(),
    value: o.value,
  })),
}))
out.ptyBefore = (await ptyList()).map((pty) => ({ id: pty.id, status: pty.status, command: pty.command }))

// 真命令：点进终端再输入
await page.locator(".term-host").click()
await page.keyboard.type("echo WANCODE_TERM_OK")
await page.keyboard.press("Enter")
await page.waitForTimeout(1600)
out.command = await page.evaluate(() => {
  const rows = document.querySelector(".xterm-rows")?.innerText ?? ""
  return { seen: rows.includes("WANCODE_TERM_OK"), tail: rows.replace(/\s+/g, " ").slice(-220) }
})

// 切到文件标签再切回来：PTY 必须还是同一个、输出不丢
await page.evaluate(() => {
  const tabs = [...document.querySelectorAll(".panel-tab")]
  tabs.find((tab) => tab.textContent.includes("工作区文件"))?.click()
})
await page.waitForTimeout(700)
out.afterSwitchAway = {
  terminalMounted: await page.evaluate(() => Boolean(document.querySelector(".terminal-pane"))),
  xtermVisible: await page.evaluate(() => {
    const pane = document.querySelector(".terminal-pane")
    return Boolean(pane) && getComputedStyle(pane).display !== "none"
  }),
}
await page.evaluate(() => {
  const tabs = [...document.querySelectorAll(".panel-tab")]
  tabs.find((tab) => tab.textContent.includes("终端"))?.click()
})
await page.waitForTimeout(600)
out.afterSwitchBack = await page.evaluate(() => ({
  xtermVisible: (() => {
    const pane = document.querySelector(".terminal-pane")
    return Boolean(pane) && getComputedStyle(pane).display !== "none"
  })(),
  stillHasOutput: (document.querySelector(".xterm-rows")?.innerText ?? "").includes("WANCODE_TERM_OK"),
}))
out.ptyAfterSwitch = (await ptyList()).map((pty) => pty.id)

// 窗口尺寸变化 → 重排后命令仍可用
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1120, 720))
await page.waitForTimeout(1200)
await page.locator(".term-host").click()
await page.keyboard.type("echo AFTER_RESIZE")
await page.keyboard.press("Enter")
await page.waitForTimeout(1400)
out.resize = await page.evaluate(() => ({
  seen: (document.querySelector(".xterm-rows")?.innerText ?? "").includes("AFTER_RESIZE"),
}))
await shot("v13-01-terminal.png")

// 关标签 → 组件卸载 → DELETE
await page.evaluate(() => {
  const tabs = [...document.querySelectorAll(".panel-tab-wrap")]
  const target = tabs.find((wrap) => wrap.textContent.includes("终端"))
  target?.querySelector(".panel-tab-close")?.click()
})
await page.waitForTimeout(1500)
out.closed = {
  paneGone: await page.evaluate(() => !document.querySelector(".terminal-pane")),
  ptyLeft: (await ptyList()).length,
}
out.errors = errs

console.log(JSON.stringify(out, null, 1))
writeFileSync(resolve(rootDir, "spike/v13-terminal-result.json"), JSON.stringify(out, null, 1))

await page.evaluate(async (prefix) => {
  const res = await (await fetch("/api/session")).json()
  for (const s of (res.data ?? []).filter((item) => (item.title || "").startsWith(prefix))) {
    await fetch(`/api/session/${encodeURIComponent(s.id)}`, { method: "DELETE" })
  }
}, "终端验收")

await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
