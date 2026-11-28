import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { buildEngineEnv } from "../../desktop/src/engine-env.js"

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const rootDir = resolve(appDir, "../..")
const exe =
  process.env.OPENCODE_BIN ??
  resolve(rootDir, "spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe")

const password = randomBytes(16).toString("hex")

function freePort(start) {
  return new Promise((resolvePort, reject) => {
    const probe = createServer()
    probe.once("error", () => {
      if (start >= 65500) {
        reject(new Error("no free port available"))
        return
      }
      resolvePort(freePort(start + 1))
    })
    probe.once("listening", () => {
      probe.close(() => resolvePort(start))
    })
    probe.listen(start, "127.0.0.1")
  })
}

const port = await freePort(Number(process.env.WANCODE_DEV_PORT ?? 4197))
const baseUrl = `http://127.0.0.1:${port}`

const { env: engineEnv, home: engineHome } = buildEngineEnv({
  baseEnv: process.env,
  password,
})

writeFileSync(
  resolve(appDir, ".wancode-dev.json"),
  JSON.stringify({ baseUrl, password, port, engineHome: engineHome ?? "" }, null, 2),
)

const server = spawn(exe, ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
  env: engineEnv,
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
})

server.stdout.on("data", (chunk) => process.stdout.write(`[opencode] ${chunk}`))
server.stderr.on("data", (chunk) => process.stderr.write(`[opencode] ${chunk}`))

const authorization = "Basic " + Buffer.from(`opencode:${password}`).toString("base64")

async function waitReady() {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/info`, { headers: { authorization } })
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((resume) => setTimeout(resume, 300))
  }
  throw new Error("opencode server did not become ready in time")
}

await waitReady()
console.log(`[wancode] local engine ready at ${baseUrl}`)

const vite = spawn(process.execPath, [resolve(appDir, "node_modules/vite/bin/vite.js")], {
  cwd: appDir,
  stdio: "inherit",
  env: process.env,
})

let stopping = false

function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  try {
    vite.kill()
  } catch {
    // ignore
  }
  try {
    server.kill()
  } catch {
    // ignore
  }
  setTimeout(() => process.exit(code), 300)
}

process.on("SIGINT", () => shutdown(0))
process.on("SIGTERM", () => shutdown(0))
server.on("exit", (code) => {
  if (!stopping) {
    console.error(`[opencode] exited unexpectedly (${code})`)
    shutdown(1)
  }
})
vite.on("exit", (code) => shutdown(code ?? 0))
