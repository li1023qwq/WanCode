import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { _electron as electron } from "playwright-core"
import { packagedExe } from "./paths.mjs"

const require = createRequire(import.meta.url)
void require

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const rootDir = resolve(appDir, "../..")
const docsDir = resolve(rootDir, "docs")
const exe = packagedExe()

const app = await electron.launch({ executablePath: exe })
const errors = []

try {
  const page = await app.firstWindow({ timeout: 90000 })
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text())
  })
  page.on("pageerror", (error) => errors.push(String(error)))

  await page.waitForSelector(".welcome", { timeout: 90000 })
  await page.screenshot({ path: resolve(docsDir, "m2-04-packaged.png") })

  await page.locator(".welcome button").filter({ hasText: "新建会话" }).click()
  await page.waitForSelector(".dialog-form", { timeout: 15000 })
  const inputs = page.locator(".dialog-form input")
  await inputs.nth(0).fill("D:\\WanYe\\WanCode\\spike\\m2-workspace")
  await inputs.nth(1).fill(`M2 打包验收 ${Date.now().toString().slice(-5)}`)
  await page.getByRole("button", { name: "创建" }).click()
  await page.waitForSelector(".composer textarea", { timeout: 20000 })

  const composer = page.locator(".composer textarea")
  await composer.fill("Say hi in one word.")
  await composer.press("Enter")

  await page.waitForSelector(".msg-assistant", { timeout: 120000 })
  await page
    .waitForFunction(() => !document.body.innerText.includes("正在执行…"), null, { timeout: 120000 })
    .catch(() => {})
  await page.waitForTimeout(800)
  await page.screenshot({ path: resolve(docsDir, "m2-05-packaged-chat.png") })

  console.log("assistant rendered:", await page.locator(".msg-assistant").count())
  console.log("console errors:", errors.length ? errors : "none")
} finally {
  await app.close()
}
