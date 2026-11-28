<script setup lang="ts">
// 右侧停靠面板里的终端。链路：create PTY → connect-token → 同源 WebSocket。
//
// 2.3.2 的 /api/pty 线路实测是「文本直传」：出站帧是原始 UTF-8 字符，二进制帧只用来
// 送 0x00 + {"cursor"} 控制信息；输入直接发字符串，resize 单独走 PUT。
// 5 字节帧头是 experimental/persistent-pty 的协议，这条线不要照抄。
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import "@xterm/xterm/css/xterm.css"
import { api } from "../../api/client"
import type { ShellOption } from "../../api/types"
import { useSessionsStore } from "../../stores/sessions"
import { useThemeStore } from "../../stores/theme"

type Status = "idle" | "connecting" | "ready" | "closed" | "error"

const sessions = useSessionsStore()
const theme = useThemeStore()

const host = ref<HTMLDivElement | null>(null)
const shells = ref<ShellOption[]>([])
const shellPath = ref(localStorage.getItem("wancode.termShell") ?? "")
const status = ref<Status>("idle")
const error = ref("")

let term: Terminal | null = null
let fitAddon: FitAddon | null = null
let socket: WebSocket | null = null
let ptyId = ""
let directory = ""
let remote: { directory: string; id: string } | null = null
let resizeTimer = 0
let observer: ResizeObserver | null = null
// 连接过程中面板可能被关掉 / 又切了一次 shell：用代次让旧的连接自己退出并清理
let generation = 0
let alive = true

const statusLabel = () => {
  if (status.value === "connecting") return "正在连接…"
  if (status.value === "ready") return "已连接"
  if (status.value === "closed") return "终端已退出"
  if (status.value === "error") return "连接失败"
  return "未连接"
}

function terminalTheme() {
  const dark = theme.resolved === "dark"
  const style = getComputedStyle(document.documentElement)
  const background = style.getPropertyValue("--bg-panel").trim() || (dark ? "#0f1319" : "#ffffff")
  return {
    background,
    foreground: style.getPropertyValue("--text").trim() || (dark ? "#e7ecf5" : "#1b2433"),
    cursor: dark ? "#7fd3da" : "#0f6f7a",
    cursorAccent: background,
    selectionBackground: dark ? "rgba(99, 199, 208, 0.28)" : "rgba(15, 111, 122, 0.18)",
    black: dark ? "#1b2028" : "#24292f",
    red: dark ? "#e08078" : "#b5302a",
    green: dark ? "#6cc596" : "#1f7a4d",
    yellow: dark ? "#d9a660" : "#9a6218",
    blue: dark ? "#79a9e8" : "#2c64a8",
    magenta: dark ? "#c79ad8" : "#8a4b9e",
    cyan: dark ? "#63c7d0" : "#0f6f7a",
    white: dark ? "#dfe6f0" : "#3a424e",
    brightBlack: dark ? "#5b6472" : "#6b7480",
    brightRed: dark ? "#f09a92" : "#c8463e",
    brightGreen: dark ? "#8fd9b0" : "#2a9460",
    brightYellow: dark ? "#ecc27e" : "#b47a22",
    brightBlue: dark ? "#9dc2f2" : "#3a7bc4",
    brightMagenta: dark ? "#ddb6e8" : "#a361b8",
    brightCyan: dark ? "#8fdde3" : "#108898",
    brightWhite: dark ? "#ffffff" : "#111827",
  }
}

function shellArgs(name: string) {
  const lower = name.toLowerCase()
  if (lower === "bash") return ["-l"]
  if (lower === "powershell" || lower === "pwsh") return ["-NoLogo"]
  return []
}

function fitTerm() {
  if (!host.value || !term || !fitAddon) return
  try {
    fitAddon.fit()
  } catch {
    return
  }
  if (socket?.readyState !== WebSocket.OPEN || !ptyId || !directory) return
  window.clearTimeout(resizeTimer)
  resizeTimer = window.setTimeout(() => {
    if (!term?.rows || !term.cols || !ptyId) return
    void api.resizePty(directory, ptyId, { rows: term.rows, cols: term.cols }).catch(() => {})
  }, 140)
}

function writeFrame(data: string | ArrayBuffer) {
  if (!term) return
  if (typeof data === "string") {
    term.write(data)
    return
  }
  const bytes = new Uint8Array(data)
  // 0x00 打头的是输出游标控制帧，不是终端内容
  if (bytes[0] === 0) return
  term.write(bytes)
}

async function stopRemote() {
  const pending = remote
  remote = null
  ptyId = ""
  if (pending) await api.deletePty(pending.directory, pending.id).catch(() => {})
}

async function disconnect(removeRemote = true) {
  generation += 1
  window.clearTimeout(resizeTimer)
  const current = socket
  socket = null
  if (current) {
    current.onopen = null
    current.onmessage = null
    current.onclose = null
    current.onerror = null
    try {
      current.close()
    } catch {
      // already closed
    }
  }
  if (removeRemote) await stopRemote()
  else ptyId = ""
}

async function connect(force = false) {
  const dir = sessions.current?.location.directory ?? ""
  if (!dir) {
    status.value = "idle"
    return
  }
  if (!force && directory === dir && (status.value === "ready" || status.value === "connecting")) return

  await disconnect(true)
  if (!alive) return
  const mine = ++generation
  directory = dir
  status.value = "connecting"
  error.value = ""
  await nextTick()
  if (!alive || !term) return
  fitTerm()

  try {
    const shell = shells.value.find((item) => item.path === shellPath.value)
    const created = await api.createPty(dir, {
      cwd: dir,
      title: "WanCode 终端",
      ...(shell ? { command: shell.path, args: shellArgs(shell.name) } : {}),
    })
    if (mine !== generation) {
      await api.deletePty(dir, created.data.id).catch(() => {})
      return
    }
    ptyId = created.data.id
    remote = { directory: dir, id: ptyId }

    const ticket = await api.createPtyTicket(dir, ptyId)
    if (mine !== generation) {
      await stopRemote()
      return
    }
    const ws = new WebSocket(api.ptyConnectUrl(dir, ptyId, ticket.data.ticket))
    ws.binaryType = "arraybuffer"
    socket = ws

    ws.onopen = () => {
      status.value = "ready"
      fitTerm()
      term?.focus()
    }
    ws.onmessage = (event) => writeFrame(event.data as string | ArrayBuffer)
    ws.onclose = () => {
      if (socket === ws) {
        socket = null
        if (status.value !== "error") status.value = "closed"
      }
    }
    ws.onerror = () => {
      if (socket === ws) {
        error.value = "终端连接中断，可点「重启」重连。"
        status.value = "error"
      }
    }
  } catch (cause) {
    if (mine !== generation) return
    error.value = cause instanceof Error ? cause.message : String(cause)
    status.value = "error"
    await disconnect(true)
  }
}

async function restart() {
  await connect(true)
}

async function loadShells() {
  try {
    shells.value = await api.listShells()
    if (shellPath.value && !shells.value.some((item) => item.path === shellPath.value)) {
      shellPath.value = ""
      localStorage.removeItem("wancode.termShell")
    }
  } catch {
    shells.value = []
  }
}

function onShellChange() {
  if (shellPath.value) localStorage.setItem("wancode.termShell", shellPath.value)
  else localStorage.removeItem("wancode.termShell")
  void restart()
}

watch(
  () => theme.resolved,
  () => {
    if (term) term.options.theme = terminalTheme()
  },
)

watch(
  () => sessions.current?.location.directory,
  (next, previous) => {
    if (next && next !== previous) void connect()
  },
)

onMounted(async () => {
  term = new Terminal({
    cursorBlink: true,
    fontFamily: '"Cascadia Mono", "Sarasa Mono SC", Consolas, "Courier New", monospace',
    fontSize: 13,
    lineHeight: 1.25,
    scrollback: 5000,
    theme: terminalTheme(),
  })
  fitAddon = new FitAddon()
  term.loadAddon(fitAddon)
  if (host.value) term.open(host.value)
  term.onData((data) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(data)
  })

  if (host.value) {
    observer = new ResizeObserver(() => fitTerm())
    observer.observe(host.value)
  }

  await loadShells()
  await connect()
})

onBeforeUnmount(() => {
  alive = false
  observer?.disconnect()
  observer = null
  void disconnect(true)
  term?.dispose()
  term = null
  fitAddon = null
})
</script>

<template>
  <div class="terminal-pane">
    <div class="pane-toolbar">
      <span class="term-state">
        <span class="term-dot" :class="status" />
        {{ statusLabel() }}
      </span>
      <div class="term-actions">
        <select
          v-model="shellPath"
          class="term-shell"
          aria-label="选择 Shell"
          :disabled="status === 'connecting'"
          @change="onShellChange"
        >
          <option value="">默认 Shell</option>
          <option v-for="shell in shells.filter((item) => item.acceptable)" :key="shell.path" :value="shell.path">
            {{ shell.name }}
          </option>
        </select>
        <t-button size="small" variant="outline" @click="restart">重启</t-button>
      </div>
    </div>

    <p v-if="error" class="term-alert">{{ error }}</p>
    <div ref="host" class="term-host" aria-label="终端" />
  </div>
</template>

<style scoped>
.terminal-pane {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-3) var(--sp-3) var(--sp-3);
}

.pane-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex: none;
}

.term-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-dim);
  font-size: var(--fs-caption);
}

.term-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-faint);
}

.term-dot.ready {
  background: #43b581;
  box-shadow: 0 0 0 3px rgba(67, 181, 129, 0.16);
}

.term-dot.connecting {
  background: #d9a660;
}

.term-dot.error,
.term-dot.closed {
  background: #e08078;
}

.term-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.term-shell {
  height: 28px;
  max-width: 180px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--bg-elevated);
  color: var(--text);
  font-family: inherit;
  font-size: var(--fs-caption);
  outline: none;
  cursor: pointer;
}

.term-shell:focus-visible {
  border-color: var(--accent);
}

.term-alert {
  flex: none;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, #e08078 36%, transparent);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, #e08078 10%, transparent);
  color: #e08078;
  font-size: var(--fs-caption);
}

.term-host {
  min-height: 0;
  flex: 1;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-panel);
}

.term-host :deep(.xterm) {
  height: 100%;
  padding: 8px 6px 4px 10px;
}

.term-host :deep(.xterm-viewport) {
  scrollbar-width: thin;
}
</style>
