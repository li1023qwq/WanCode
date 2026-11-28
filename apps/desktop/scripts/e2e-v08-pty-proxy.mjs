// 验证终端链路穿过我们自己的 UI server 代理：
// connect-token 的 Origin 剥离、WS upgrade 转发、以及打包态 CSP 是否放行同源 ws 升级。
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { _electron as electron } from "playwright-core"
import { appDir, rootDir, packagedExe } from "./paths.mjs"

const workspace = resolve(rootDir, "spike/pty-proxy-workspace")
const userData = resolve(tmpdir(), "wancode-e2e-pty-profile")

rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
mkdirSync(workspace, { recursive: true })
writeFileSync(join(workspace, "note.txt"), "hello\n")

const usePackaged = process.env.WANCODE_PACKAGED !== "0"
const app = usePackaged
  ? await electron.launch({ executablePath: packagedExe(), args: [`--user-data-dir=${userData}`] })
  : await electron.launch({ executablePath: resolve(appDir, "node_modules/electron/dist/electron.exe"), args: [".", `--user-data-dir=${userData}`], cwd: appDir })

const page = await app.firstWindow({ timeout: 120000 })
const errs = []
page.on("pageerror", (e) => errs.push(String(e).slice(0, 200)))

await page.waitForSelector(".welcome", { timeout: 90000 })

const result = await page.evaluate(async (dir) => {
  const out = { origin: location.origin }
  const json = (r) => r.json().catch(async () => ({ text: (await r.text()).slice(0, 160) }))

  const created = await json(await fetch(`/api/pty?location[directory]=${encodeURIComponent(dir)}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-opencode-ticket": "1" },
    body: JSON.stringify({ title: "proxy-probe" }),
  }))
  out.created = created
  const ptyId = created?.data?.id
  if (!ptyId) return out

  const token = await json(
    await fetch(`/api/pty/${ptyId}/connect-token?location[directory]=${encodeURIComponent(dir)}`, {
      method: "POST",
      headers: { "x-opencode-ticket": "1" },
    }),
  )
  out.tokenStatus = token
  const ticket = token?.data?.ticket
  if (!ticket) return out

  const url = `ws://${location.host}/api/pty/${ptyId}/connect?location[directory]=${encodeURIComponent(dir)}&ticket=${encodeURIComponent(ticket)}`
  out.wsUrl = url
  const frames = []
  const events = []
  await new Promise((resolveDone) => {
    const ws = new WebSocket(url)
    ws.binaryType = "arraybuffer"
    ws.addEventListener("open", () => {
      events.push("open")
      const enc = new TextEncoder().encode("echo PROXY_OK && pwd\r")
      const frame = new Uint8Array(5 + enc.length)
      const view = new DataView(frame.buffer)
      frame[0] = 1
      view.setUint16(1, 80)
      view.setUint16(3, 24)
      frame.set(enc, 5)
      ws.send(frame)
      setTimeout(() => {
        ws.close()
        resolveDone()
      }, 3000)
    })
    ws.addEventListener("error", (e) => {
      events.push("error")
      resolveDone()
    })
    ws.addEventListener("close", (e) => events.push(`close:${e.code}`))
    ws.addEventListener("message", (e) => frames.push(typeof e.data === "string" ? e.data.slice(0, 90) : `<bin ${e.data.byteLength}>`))
    setTimeout(resolveDone, 9000)
  })
  out.events = events
  out.frameCount = frames.length
  out.frames = frames.slice(0, 6)
  out.sawProxyOk = frames.some((f) => typeof f === "string" && f.includes("PROXY_OK"))

  out.resize = (await fetch(`/api/pty/${ptyId}?location[directory]=${encodeURIComponent(dir)}`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-opencode-ticket": "1" },
    body: JSON.stringify({ size: { rows: 30, cols: 100 } }),
  })).status
  out.deleted = (await fetch(`/api/pty/${ptyId}?location[directory]=${encodeURIComponent(dir)}`, { method: "DELETE", headers: { "x-opencode-ticket": "1" } })).status
  return out
}, workspace)

console.log(JSON.stringify({ packaged: usePackaged, result, errs }, null, 1))
await app.close()
rmSync(workspace, { recursive: true, force: true })
rmSync(userData, { recursive: true, force: true })
