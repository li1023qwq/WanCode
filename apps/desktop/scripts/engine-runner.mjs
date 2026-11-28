import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { createServer } from "node:net"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { buildEngineEnv } from "../src/engine-env.js"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(scriptDir, "..")
const rootDir = resolve(appDir, "../..")

export function engineBinary() {
  return (
    process.env.OPENCODE_BIN ??
    resolve(rootDir, "spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe")
  )
}

function freePort(start) {
  return new Promise((resumePort, reject) => {
    const probe = createServer()
    probe.once("error", () => {
      if (start >= 65500) {
        reject(new Error("no free port"))
        return
      }
      resumePort(freePort(start + 1))
    })
    probe.once("listening", () => probe.close(() => resumePort(start)))
    probe.listen(start, "127.0.0.1")
  })
}

// 冒烟脚本自己拉一个引擎，避免和应用/开发服务器抢同一份进程。
export async function withEngine(run, { timeoutMs = 30000 } = {}) {
  const port = await freePort(4400)
  const password = randomBytes(16).toString("hex")
  const baseUrl = `http://127.0.0.1:${port}`
  const authorization = "Basic " + Buffer.from(`opencode:${password}`).toString("base64")
  const { env } = buildEngineEnv({ baseEnv: process.env, password })

  const child = spawn(engineBinary(), ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  })
  const log = []
  child.stdout.on("data", (chunk) => log.push(String(chunk).trimEnd()))
  child.stderr.on("data", (chunk) => log.push(String(chunk).trimEnd()))

  const headers = { authorization, "content-type": "application/json" }
  const deadline = Date.now() + timeoutMs
  let info = null
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/info`, { headers })
      if (res.ok) {
        info = await res.json()
        break
      }
    } catch {
      // still booting
    }
    await new Promise((resume) => setTimeout(resume, 300))
  }
  if (!info) {
    child.kill()
    throw new Error(`engine did not become ready:\n${log.slice(-10).join("\n")}`)
  }

  const api = async (path, init = {}) => {
    const res = await fetch(baseUrl + path, { ...init, headers: { ...headers, ...init.headers } })
    const text = await res.text()
    if (!res.ok && res.status !== 204) throw new Error(`${path} -> ${res.status}: ${text.slice(0, 300)}`)
    return text ? JSON.parse(text) : null
  }

  try {
    return await run({ api, info, baseUrl, log })
  } finally {
    child.stdout?.removeAllListeners("data")
    child.stderr?.removeAllListeners("data")
    await stop(child)
  }
}

// 等进程真正退出再返回，否则 Node 在 Windows 上会在句柄关闭途中退出并触发 libuv 断言。
function stop(child) {
  return new Promise((resume) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resume()
    }
    child.once("exit", done)
    child.once("error", done)
    const timer = setTimeout(done, 5000)
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" })
    } else {
      child.kill("SIGTERM")
    }
  })
}
