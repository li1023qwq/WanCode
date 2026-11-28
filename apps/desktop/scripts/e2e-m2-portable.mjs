import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { chromium } from "playwright-core"
import { appVersion, docsDir, portableExe } from "./paths.mjs"

const exe = portableExe()
const debugPort = Number(process.env.WANCODE_DEBUG_PORT ?? 9333)
const stamp = Date.now()
const userData = resolve(tmpdir(), `wancode-portable-profile-${stamp}`)
const engineHome = resolve(tmpdir(), `wancode-portable-engine-${stamp}`)
mkdirSync(userData, { recursive: true })
mkdirSync(engineHome, { recursive: true })

// portable 单文件是「引导进程 → 解包 → 真正的 app 进程」，Playwright 的 _electron.launch
// 握不上后面那个进程，所以这里改用 CDP：带 --remote-debugging-port 启动，再连回去看渲染结果。
const child = spawn(exe, [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${userData}`, "--no-sandbox"], {
  detached: true,
  stdio: "ignore",
  windowsHide: true,
  env: { ...process.env, WANCODE_ENGINE_HOME: engineHome },
})

const result = { pageFound: false, brandMark: 0, navigation: "", title: "", expectedVersion: appVersion, aboutVersion: "", cleanupErrors: [] }

async function stop() {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise((resume) =>
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("close", resume),
  )
}

try {
  const deadline = Date.now() + 180000
  let target = null
  while (Date.now() < deadline && !target) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
      target = list.find((item) => item.type === "page" && /127\.0\.0\.1/.test(item.url ?? "")) ?? null
    } catch {
      // 还在解包
    }
    if (!target) await new Promise((resume) => setTimeout(resume, 1500))
  }
  if (!target) throw new Error("portable 未在 180s 内暴露可调试页面")

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`)
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages[0]
  if (!page) throw new Error("CDP 连接后没有可用页面")

  result.title = await page.title()
  await page.waitForSelector(".welcome", { timeout: 120000 })
  await page.waitForSelector(".guide", { timeout: 30000 })
  result.pageFound = true
  result.brandMark = await page.locator(".welcome-head svg.brand-mark").count()
  result.navigation = (await page.locator(".nav-rail").innerText()).replace(/\s+/g, " ").trim()
  await page.screenshot({ path: resolve(docsDir, "m3-08-portable.png") })
  await page.getByRole("button", { name: "关于", exact: true }).click()
  await page.waitForSelector(".about-meta", { timeout: 15000 })
  result.aboutVersion = (await page.locator(".about-meta dd").first().innerText()).trim()
  await page.screenshot({ path: resolve(docsDir, "v17-03-portable-about.png") })
  const exiting = child.exitCode === null && child.signalCode === null ? once(child, "exit") : null
  const session = await browser.newBrowserCDPSession()
  await session.send("Browser.close").catch((error) => {
    // 浏览器可能先关闭目标再返回 CDP 响应，这正是本步要等待的退出路径。
    if (!/closed/i.test(String(error))) throw error
  })
  if (exiting) {
    // CDP 的 Browser.close 会让真实 app 与 sidecar 正常退出；只有超时才走 finally 的强制结束。
    await Promise.race([exiting, new Promise((resume) => setTimeout(resume, 15000))])
  }
} finally {
  await stop()
  for (const path of [userData, engineHome]) {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
    } catch (error) {
      // 不覆盖前序验收异常；Windows 搜索/杀软短时占用会作为独立失败项报告。
      result.cleanupErrors.push(String(error))
    }
  }
}

console.log(JSON.stringify(result, null, 2))
process.exitCode = result.pageFound && result.brandMark > 0 && result.aboutVersion === result.expectedVersion && result.cleanupErrors.length === 0 ? 0 : 1
