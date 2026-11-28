import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { docsDir, packagedExe, rootDir } from "./paths.mjs"
import { _electron as electron } from "playwright-core"

const exe = packagedExe()
const workspace = resolve(rootDir, "spike/m3-workspace")

rmSync(workspace, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(resolve(workspace, "app.js"), 'function greet() {\n  return "Hello"\n}\n\nconsole.log(greet())\n')
execFileSync("git", ["init", "-q"], { cwd: workspace })
execFileSync("git", ["add", "app.js"], { cwd: workspace })
execFileSync("git", ["-c", "user.email=e2e@wancode.local", "-c", "user.name=WanCode", "commit", "-q", "-m", "init"], {
  cwd: workspace,
})

const app = await electron.launch({ executablePath: exe })
const errors = []
const result = { about: {}, notice: "", leaks: [], assistant: 0, diffFiles: 0 }

try {
  const page = await app.firstWindow({ timeout: 120000 })
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text())
  })
  page.on("pageerror", (error) => errors.push(String(error)))

  await page.waitForSelector(".welcome", { timeout: 120000 })
  await page.waitForSelector(".guide", { timeout: 30000 })
  result.brandMark = await page.locator(".welcome-head svg.brand-mark").count()
  await page.screenshot({ path: resolve(docsDir, "m3-04-packaged-welcome.png") })

  // 关于页：版本、运行时、数据位置、随包第三方声明
  await page.locator(".sidebar-footer .footer-link").click()
  await page.waitForSelector(".about", { timeout: 15000 })
  result.about = await page.locator(".about-meta").innerText().then((text) =>
    Object.fromEntries(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .reduce((pairs, line, index, lines) => {
          if (index % 2 === 0) pairs.push([line, lines[index + 1] ?? ""])
          return pairs
        }, []),
    ),
  )
  await page.getByRole("button", { name: "第三方声明" }).click()
  await page.waitForSelector(".about-doc", { timeout: 15000 })
  result.notice = (await page.locator(".about-doc").innerText()).replace(/\s+/g, " ").slice(0, 60)
  await page.screenshot({ path: resolve(docsDir, "m3-05-packaged-about.png") })
  await page.keyboard.press("Escape")
  await page.waitForTimeout(500)

  // 一轮真实对话 + diff
  await page.locator(".welcome button").filter({ hasText: "新建会话" }).click()
  await page.waitForSelector(".dialog-form", { timeout: 15000 })
  const inputs = page.locator(".dialog-form input")
  await inputs.nth(0).fill(workspace)
  await inputs.nth(1).fill(`M3 打包验收 ${Date.now().toString().slice(-5)}`)
  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".composer textarea", { timeout: 30000 })

  const composer = page.locator(".composer textarea")
  await composer.fill('用 edit 工具把 app.js 里的 "Hello" 改成 "Hello WanCode"')
  await composer.press("Enter")
  await page.waitForSelector(".msg-assistant", { timeout: 180000 })
  await page
    .waitForFunction(() => !document.body.innerText.includes("正在执行…"), null, { timeout: 180000 })
    .catch(() => {})
  await page.waitForTimeout(1000)
  result.assistant = await page.locator(".msg-assistant").count()
  result.edited = readFileSync(resolve(workspace, "app.js"), "utf8").includes("Hello WanCode")
  await page.screenshot({ path: resolve(docsDir, "m3-06-packaged-chat.png") })

  // 0.5 起「改动」不在顶栏，收在主区右上角的功能舱里
  await page.locator(".hub-trigger").click()
  await page.getByRole("menuitem", { name: "显示改动文件" }).click()
  await page.waitForSelector(".diff-file", { timeout: 30000 })
  result.diffFiles = await page.locator(".diff-file").count()
  await page.screenshot({ path: resolve(docsDir, "m3-07-packaged-diff.png") })

  const bodyText = await page.locator("body").innerText()
  for (const needle of ["Basic ", "opencode:", "127.0.0.1:4"]) {
    if (bodyText.includes(needle)) result.leaks.push(needle)
  }
} finally {
  await app.close()
}

console.log(JSON.stringify(result, null, 2))
console.log("console errors:", errors.length ? errors : "none")
