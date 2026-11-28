import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const docsDir = resolve(appDir, "../../docs")
const engine = JSON.parse(readFileSync(resolve(appDir, ".wancode-dev.json"), "utf8"))

const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

const errors = []
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text())
})
page.on("pageerror", (error) => errors.push(String(error)))

const result = { guide: "", about: {}, notice: "", license: "", leaks: [] }

try {
  await page.goto("http://localhost:5173", { waitUntil: "domcontentloaded" })
  await page.waitForSelector(".welcome", { timeout: 30000 })
  await page.waitForSelector(".guide", { timeout: 30000 })

  result.guide = (await page.locator(".guide").innerText()).replace(/\s+/g, " ").trim()
  result.brandMarks = await page.locator(".welcome-head svg.brand-mark").count()
  await page.screenshot({ path: resolve(docsDir, "m3-01-welcome.png") })

  await page.locator(".sidebar-footer .footer-link").click()
  await page.waitForSelector(".about", { timeout: 10000 })
  await page.waitForTimeout(600)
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
  await page.screenshot({ path: resolve(docsDir, "m3-02-about.png") })

  await page.getByRole("button", { name: "第三方声明" }).click()
  await page.waitForSelector(".about-doc", { timeout: 10000 })
  result.notice = (await page.locator(".about-doc").innerText()).slice(0, 80).replace(/\s+/g, " ")
  await page.screenshot({ path: resolve(docsDir, "m3-03-notice.png") })

  await page.getByRole("button", { name: "OpenCode 许可证" }).click()
  await page.waitForTimeout(800)
  result.license = (await page.locator(".about-doc").innerText()).slice(0, 40).replace(/\s+/g, " ")

  const bodyText = await page.locator("body").innerText()
  for (const needle of [engine.password, engine.baseUrl.replace("http://", ""), "Basic ", "opencode:"]) {
    if (needle && bodyText.includes(needle)) result.leaks.push(needle)
  }

  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
} finally {
  await browser.close()
}

console.log(JSON.stringify(result, null, 2))
console.log("console errors:", errors.length ? errors : "none")
