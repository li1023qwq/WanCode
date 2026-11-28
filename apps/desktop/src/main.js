import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron"
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs"
import { createServer, request as httpRequest } from "node:http"
import net from "node:net"
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { buildEngineEnv, defaultEngineHome } from "./engine-env.js"
import { appMeta } from "./meta.js"
import { ensureLanguageBlock, paths as configPaths, readConfig, writeConfig } from "./config-store.js"

app.setName("WanCode")

const here = dirname(fileURLToPath(import.meta.url))
const devRoot = resolve(here, "../../..")
const ENGINE_PORT_START = 4300

let engine = null
let uiServer = null
let uiPort = 0
let win = null
let quitting = false

function freePort(start) {
  return new Promise((resolvePort, reject) => {
    const probe = net.createServer()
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

function enginePath() {
  return app.isPackaged
    ? join(process.resourcesPath, "cli", "opencode.exe")
    : resolve(devRoot, "spike/node_modules/@opencode/cli-windows-x64/bin/opencode.exe")
}

function uiDistPath() {
  return app.isPackaged ? join(process.resourcesPath, "ui") : resolve(devRoot, "apps/ui/dist")
}

function brandIconPath() {
  return app.isPackaged
    ? join(process.resourcesPath, "brand", "icon.png")
    : resolve(devRoot, "apps/desktop/build/icon.png")
}

async function startEngine() {
  const port = await freePort(ENGINE_PORT_START)
  const password = randomBytes(16).toString("hex")
  const authorization = "Basic " + Buffer.from(`opencode:${password}`).toString("base64")
  const baseUrl = `http://127.0.0.1:${port}`
  const { env, home } = buildEngineEnv({ baseEnv: process.env, password })

  const child = spawn(enginePath(), ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  })

  child.stdout.on("data", (chunk) => console.log(`[engine] ${String(chunk).trimEnd()}`))
  child.stderr.on("data", (chunk) => console.error(`[engine] ${String(chunk).trimEnd()}`))
  child.on("exit", (code) => {
    console.error(`[engine] exited (${code})`)
    if (quitting) return
    dialog.showErrorBox("WanCode 已停止", "本地引擎意外退出，请重新打开应用。")
    app.quit()
  })

  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/info`, { headers: { authorization } })
      if (res.ok) {
        const info = await res.json().catch(() => ({}))
        return { child, baseUrl, authorization, version: info.version ?? "", dataHome: home ?? "" }
      }
    } catch {
      // engine still booting
    }
    await new Promise((resume) => setTimeout(resume, 300))
  }
  throw new Error("engine did not become ready")
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json",
}

function serveStatic(req, res, pathname, root) {
  const clean = pathname === "/" ? "/index.html" : pathname
  const file = normalize(join(root, decodeURIComponent(clean)))
  if (!file.startsWith(normalize(root))) {
    res.writeHead(403)
    res.end()
    return
  }
  try {
    if (!statSync(file).isFile()) throw new Error("not a file")
    res.writeHead(200, {
      "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
      "cache-control": "no-cache",
    })
    createReadStream(file).pipe(res)
  } catch {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    createReadStream(join(root, "index.html")).pipe(res)
  }
}

function proxyToEngine(req, res, engineInfo) {
  const target = new URL(req.url ?? "/", engineInfo.baseUrl)
  const headers = { ...req.headers, host: target.host, authorization: engineInfo.authorization }
  delete headers["accept-encoding"]
  // PTY 的 connect-token 会做 origin 校验（server/src/cors.ts：Origin 缺失才放行）。
  // 渲染层的 origin 是本代理的端口，跟改写后的 host 不同源，不剥掉就 403。
  // 信任前提：这个代理只听 127.0.0.1，能连到它的就只有本机自己的渲染进程。
  if (/\/connect-token$/.test(target.pathname)) delete headers.origin
  const upstream = httpRequest(target, { method: req.method, headers }, (response) => {
    res.writeHead(response.statusCode ?? 502, response.headers)
    response.pipe(res)
  })
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" })
    res.end("engine unavailable")
  })
  req.pipe(upstream)
}

// PTY 的数据通道是 WebSocket（connect-token 的官方描述就是 "Create PTY WebSocket token"），
// 而 node:http 的 request/pipe 只能转普通请求。这里做最小 upgrade 转发，
// 并且只放行 pty connect 这一条路径——其余 upgrade 请求直接断掉。
function proxyUpgrade(req, socket, head, engineInfo) {
  const target = new URL(req.url ?? "/", engineInfo.baseUrl)
  const upstream = net.connect(Number(target.port) || 80, target.hostname)
  const lines = [`${req.method} ${target.pathname}${target.search} HTTP/1.1`]
  for (const [name, value] of Object.entries(req.headers)) {
    const key = name.toLowerCase()
    if (value === undefined || key === "host" || key === "origin" || key === "authorization") continue
    lines.push(`${name}: ${value}`)
  }
  lines.push(`Host: ${target.host}`)
  lines.push(`Authorization: ${engineInfo.authorization}`)

  const bail = () => {
    try {
      socket.destroy()
    } catch {}
    try {
      upstream.destroy()
    } catch {}
  }

  upstream.once("error", bail)
  socket.once("error", bail)
  socket.once("close", bail)
  upstream.once("connect", () => {
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`)
    if (head && head.length) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
}

function startUiServer(engineInfo) {
  const root = uiDistPath()
  const meta = JSON.stringify(appMeta(engineInfo))
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname
    if (pathname === "/wancode/meta") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
      res.end(meta)
      return
    }
    if (pathname.startsWith("/api/")) {
      proxyToEngine(req, res, engineInfo)
      return
    }
    serveStatic(req, res, pathname, root)
  })
  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname
    if (!/^\/api\/pty\/[^/]+\/connect$/.test(pathname)) {
      socket.destroy()
      return
    }
    proxyUpgrade(req, socket, head, engineInfo)
  })
  return new Promise((resolveStarted, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      resolveStarted({ server, port: server.address().port })
    })
  })
}

function stopEngine() {
  const current = engine
  engine = null
  if (!current) return
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(current.child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" })
    } else {
      current.child.kill("SIGTERM")
    }
  } catch {
    // already gone
  }
}

function applyProductionCsp() {
  if (!app.isPackaged) return
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'",
        ],
      },
    })
  })
}

// 配置读写只允许落在 WanCode 自己的隔离目录里；共用模式下直接拒绝，
// 避免把用户命令行 opencode 的配置改掉。渲染层拿不到 fs，只能走这两个通道。
function registerConfigIpc(dataHome) {
  const writable = Boolean(dataHome)
  if (writable) {
    try {
      ensureLanguageBlock(dataHome)
    } catch {
      // 写不进去就不给开设置页的中文开关，其它功能不受影响
    }
  }

  ipcMain.handle("wancode:config:read", () => {
    if (!writable) return { writable: false, config: {}, languageOn: false }
    try {
      return { writable: true, ...readConfig(dataHome) }
    } catch {
      return { writable: false, config: {}, languageOn: false }
    }
  })

  ipcMain.handle("wancode:config:write", (_event, patch) => {
    if (!writable || !patch || typeof patch !== "object") return { ok: false, reason: "disabled" }
    const allowed = {}
    for (const key of ["model", "permissions", "language"]) {
      if (key in patch) allowed[key] = patch[key]
    }
    try {
      const result = writeConfig(dataHome, allowed)
      return { ok: true, config: result.config, languageOn: result.languageOn, dir: configPaths(dataHome).dir }
    } catch {
      return { ok: false, reason: "write-failed" }
    }
  })
}

// 功能舱与 📎 需要的两个系统能力：在资源管理器里打开目录、弹原生文件选择框。
// 只允许打开目录（不开放任意文件路径给 shell.openPath，避免变成通用启动器），
// 文件选择只回路径给渲染层，渲染层再拼成 prompt 的 file:// 附件。
// 文件页要的元信息与“在资源管理器中显示”都只接受工作区内的相对路径。
// 渲染层拿不到 fs：这里只读 stat，越界、不存在的条目直接缺席，不抛给页面。
function insideWorkspace(directory, target = "") {
  if (typeof directory !== "string" || !directory.trim()) return null
  const root = resolve(directory)
  try {
    if (!statSync(root).isDirectory()) return null
  } catch {
    return null
  }
  const abs = resolve(root, target || ".")
  const rel = relative(root, abs)
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
  return abs
}

function registerShellIpc() {
  ipcMain.handle("wancode:shell:openDirectory", async (_event, target) => {
    if (typeof target !== "string" || !target.trim()) return { ok: false, reason: "empty" }
    const abs = resolve(target)
    let stats
    try {
      stats = statSync(abs)
    } catch {
      return { ok: false, reason: "not-found" }
    }
    if (!stats.isDirectory()) return { ok: false, reason: "not-a-directory" }
    const failure = await shell.openPath(abs)
    return failure ? { ok: false, reason: failure } : { ok: true, path: abs }
  })

  ipcMain.handle("wancode:dialog:pickPaths", async (event, mode) => {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined
    // 一级先选类型（文件 / 文件夹），这里再按类型只放开对应的系统选择框；
    // 不传模式时保持旧的混合选择，老调用方与回归脚本不受影响。
    const kind = mode === "file" ? "file" : mode === "directory" ? "directory" : "any"
    const properties =
      kind === "file"
        ? ["openFile", "multiSelections"]
        : kind === "directory"
          ? ["openDirectory", "multiSelections"]
          : ["openFile", "openDirectory", "multiSelections"]
    const title = kind === "file" ? "添加文件" : kind === "directory" ? "添加文件夹" : "添加到上下文"
    const result = await dialog.showOpenDialog(parent, {
      title,
      buttonLabel: "添加",
      properties,
    })
    if (result.canceled) return { ok: false, reason: "canceled", paths: [] }
    return { ok: true, paths: result.filePaths }
  })

  // 新建会话前的目录预检：只读 stat，避免引擎接受不存在目录后留下半截会话
  ipcMain.handle("wancode:fs:probe", (_event, target) => {
    if (typeof target !== "string" || !target.trim()) return { ok: false, reason: "empty" }
    try {
      const stats = statSync(resolve(target))
      return stats.isDirectory() ? { ok: true } : { ok: false, reason: "not-a-directory" }
    } catch {
      return { ok: false, reason: "not-found" }
    }
  })

  // 工作区文件页的"新建文件 / 新建文件夹"：只接受工作区相对路径，
  // 目标必须落在给定目录内，已存在的条目一律不覆盖（flag: wx / mkdir 非递归）。
  ipcMain.handle("wancode:fs:create", async (_event, payload) => {
    const { directory, dir, name, kind } = payload ?? {}
    if (typeof directory !== "string" || !directory.trim()) return { ok: false, reason: "empty" }
    if (typeof name !== "string" || !name.trim()) return { ok: false, reason: "empty" }
    if (name.includes("/") || name.includes("\\") || name === "." || name === "..") {
      return { ok: false, reason: "invalid-name" }
    }
    if (kind !== "file" && kind !== "directory") return { ok: false, reason: "invalid-kind" }

    const root = resolve(directory)
    try {
      if (!statSync(root).isDirectory()) return { ok: false, reason: "not-found" }
    } catch {
      return { ok: false, reason: "not-found" }
    }

    const parent = dir ? resolve(root, dir) : root
    const relParent = relative(root, parent)
    if (relParent.startsWith("..") || isAbsolute(relParent)) return { ok: false, reason: "outside" }
    try {
      if (!statSync(parent).isDirectory()) return { ok: false, reason: "not-found" }
    } catch {
      return { ok: false, reason: "not-found" }
    }

    const target = join(parent, name)
    const relTarget = relative(root, target)
    if (relTarget.startsWith("..") || isAbsolute(relTarget)) return { ok: false, reason: "outside" }
    if (existsSync(target)) return { ok: false, reason: "exists" }

    try {
      if (kind === "directory") mkdirSync(target)
      else writeFileSync(target, "", { flag: "wx" })
      return { ok: true, path: relTarget.replaceAll("\\", "/") }
    } catch {
      return { ok: false, reason: "failed" }
    }
  })

  // 文件列表的大小 / 修改时间：一次批量 stat，避免每个条目各开一次 IPC。
  // 目录的 size 无意义，固定回 0，由界面决定不展示。
  ipcMain.handle("wancode:fs:stat", (_event, payload) => {
    const { directory, paths } = payload ?? {}
    if (!insideWorkspace(directory)) return { ok: false, reason: "not-found" }
    if (!Array.isArray(paths) || paths.length > 500) return { ok: false, reason: "invalid" }
    const root = resolve(directory)
    const entries = []
    for (const raw of paths) {
      if (typeof raw !== "string" || !raw.trim()) continue
      const abs = resolve(root, raw)
      const rel = relative(root, abs)
      if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue
      try {
        const stats = statSync(abs)
        const normalized = rel.replaceAll("\\", "/")
        entries.push({
          path: normalized,
          type: stats.isDirectory() ? "directory" : "file",
          size: stats.isDirectory() ? 0 : stats.size,
          mtime: stats.mtimeMs,
        })
      } catch {
        // 列表返回之后被删掉的条目：这一次直接缺席
      }
    }
    return { ok: true, entries }
  })

  // 右键菜单的“在资源管理器中显示”：只允许工作区内的条目，
  // 文件和目录都可以，交给系统去定位并选中。
  ipcMain.handle("wancode:shell:reveal", (_event, payload) => {
    const { directory, path } = payload ?? {}
    const abs = typeof path === "string" && path ? insideWorkspace(directory, path) : insideWorkspace(directory)
    if (!abs) return { ok: false, reason: "not-found" }
    try {
      statSync(abs)
    } catch {
      return { ok: false, reason: "not-found" }
    }
    shell.showItemInFolder(abs)
    return { ok: true }
  })
}

// 顶栏菜单要用的编辑与视图动作。全部走白名单 + webContents 原生方法，
// 渲染层拿不到 Menu、也拿不到窗口实例。
const EDIT_ROLES = new Set(["undo", "redo", "cut", "copy", "paste", "selectAll"])
const VIEW_ROLES = new Set(["reload", "toggleDevTools", "zoomIn", "zoomOut", "zoomReset"])

function registerMenuIpc() {
  ipcMain.handle("wancode:edit", (event, role) => {
    if (typeof role !== "string" || !EDIT_ROLES.has(role)) return { ok: false, reason: "unknown-role" }
    const contents = event.sender
    try {
      if (role === "undo") contents.undo()
      else if (role === "redo") contents.redo()
      else if (role === "cut") contents.cut()
      else if (role === "copy") contents.copy()
      else if (role === "paste") contents.paste()
      else contents.selectAll()
      return { ok: true }
    } catch {
      return { ok: false, reason: "failed" }
    }
  })

  ipcMain.handle("wancode:view", (event, role) => {
    if (typeof role !== "string" || !VIEW_ROLES.has(role)) return { ok: false, reason: "unknown-role" }
    const contents = event.sender
    const factor = contents.getZoomFactor()
    if (role === "reload") contents.reload()
    else if (role === "toggleDevTools") contents.toggleDevTools()
    else if (role === "zoomIn") contents.setZoomFactor(Math.min(2, factor + 0.1))
    else if (role === "zoomOut") contents.setZoomFactor(Math.max(0.5, factor - 0.1))
    else contents.setZoomFactor(1)
    return { ok: true, zoom: contents.getZoomFactor() }
  })
}

// 无边框外框需要的最小窗口控制面；渲染层拿不到 BrowserWindow 实例本身
function registerWindowIpc() {
  ipcMain.handle("wancode:window:minimize", () => {
    win?.minimize()
  })
  ipcMain.handle("wancode:window:toggleMaximize", () => {
    if (!win) return false
    // 立即读 isMaximized() 在刚切换后不一定已经落到新状态，返回“意图”给渲染层，
    // 真正的窗口状态仍以 maximize/unmaximize 事件为准。
    const maximized = win.isMaximized()
    if (maximized) win.unmaximize()
    else win.maximize()
    return !maximized
  })
  ipcMain.handle("wancode:window:close", () => {
    win?.close()
  })
  ipcMain.handle("wancode:window:state", () => (win ? { maximized: win.isMaximized() } : { maximized: false }))
}

async function bootstrap() {
  engine = await startEngine()
  registerConfigIpc(engine.dataHome)
  registerWindowIpc()
  registerShellIpc()
  registerMenuIpc()
  const started = await startUiServer(engine)
  uiServer = started.server
  uiPort = started.port
  applyProductionCsp()

  // Windows 11 22H2+ 用系统 Acrylic，让 CSS 透明区真正透出桌面，而不是只透出网页底色。
  // 旧系统保留不透明底，避免落到无模糊、难阅读的透明窗口。
  // 注意这里刻意不设 transparent: true：在 Windows 上它会把窗口变成无 WS_THICKFRAME 的
  // 分层窗口，系统圆角与阴影随之消失（四角露出材质像凸出的灰块），并且 IsZoomed 永远为
  // false —— 最大化只是铺满工作区，之后再点也无法还原。透明 background + Acrylic 同样能
  // 透出桌面，但保留原生圆角、阴影和真正的最大化/还原。
  const [osMajor, , osBuild] = process.getSystemVersion().split(".").map(Number)
  const acrylic = process.platform === "win32" && (osMajor > 10 || (osMajor === 10 && osBuild >= 22621))

  win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: acrylic ? "#00000000" : "#0b0d11",
    backgroundMaterial: acrylic ? "acrylic" : "none",
    // 无边框：顶部整条由 UI 自己画（左侧菜单、右侧窗口按钮）。
    // 保留 autoHideMenuBar，让默认菜单的快捷键（Ctrl+R / F11 / DevTools）继续可用。
    frame: false,
    thickFrame: true,
    autoHideMenuBar: true,
    title: "WanCode",
    show: false,
    icon: existsSync(brandIconPath()) ? brandIconPath() : undefined,
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  win.on("maximize", () => win?.webContents.send("wancode:window:maximized", true))
  win.on("unmaximize", () => win?.webContents.send("wancode:window:maximized", false))
  win.on("restore", () => win?.webContents.send("wancode:window:maximized", false))

  const base = `http://127.0.0.1:${uiPort}`
  win.once("ready-to-show", () => win?.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: "deny" }
  })
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(base)) event.preventDefault()
  })
  await win.loadURL(base)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on("second-instance", () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app
    .whenReady()
    .then(bootstrap)
    .catch((error) => {
      console.error(error)
      dialog.showErrorBox("WanCode 无法启动", "本地引擎启动失败，请重新打开应用。")
      app.quit()
    })

  app.on("window-all-closed", () => app.quit())
  app.on("before-quit", () => {
    quitting = true
    stopEngine()
    uiServer?.close()
  })
}
