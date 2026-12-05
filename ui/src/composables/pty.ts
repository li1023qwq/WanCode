// 终端（PTY）：线路跑在 Rust 侧，前端只发命令、收事件。
//
// 链路：pty_create（建终端）→ pty_open（接线）→ Rust 里开 WebSocket →
// 引擎输出转成 pty://output 事件 → 这里 → xterm。
// 键盘输入走 pty_write，尺寸走 pty_resize，都不经过事件。
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { ref, readonly } from 'vue'
import { friendlyError } from './errors'

/** 引擎里的一个终端实例。 */
export interface PtyInfo {
  id: string
  title: string
  command: string
  args: string[]
  cwd: string
  /** running | exited */
  status: string
  pid: number
  exit_code?: number
  size?: { cols: number; rows: number }
}

/** 系统里可用的 shell。 */
export interface ShellOption {
  path: string
  name: string
  /** 引擎是否认可这个 shell（不认可就只是列出来） */
  acceptable: boolean
}

export type PtyState = 'idle' | 'connecting' | 'ready' | 'closed' | 'error'

interface OutputEvent {
  id: string
  data: string
}

interface StatusEvent {
  id: string
  status: string
  message?: string
}

/** 建终端时的选项。 */
export interface PtyOptions {
  /** 要跑的程序；不给就是引擎默认的 shell */
  command?: string
  args?: string[]
  cwd?: string
  title?: string
}

const ptyId = ref<string | null>(null)
const state = ref<PtyState>('idle')
const error = ref<string | null>(null)
const shells = ref<ShellOption[]>([])

/** 输出去处：xterm 就绪后才注册，早到的输出先攒着。 */
let sink: ((data: string) => void) | null = null
let pending: string[] = []

let unlistenOutput: UnlistenFn | null = null
let unlistenStatus: UnlistenFn | null = null
/** 代次：重连时旧的异步结果要丢掉，不然会连到上一条线路上。 */
let generation = 0

/** 订阅引擎侧的输出与状态事件（只订一次）。 */
async function ensureSubscribed(): Promise<void> {
  if (unlistenOutput) return
  unlistenOutput = await listen<OutputEvent>('pty://output', (e) => {
    if (e.payload.id !== ptyId.value) return
    if (sink) sink(e.payload.data)
    else pending.push(e.payload.data)
  })
  unlistenStatus = await listen<StatusEvent>('pty://status', (e) => {
    if (e.payload.id !== ptyId.value) return
    if (e.payload.status === 'error') {
      state.value = 'error'
      error.value = e.payload.message ?? '终端连接中断，可点「重启」重连。'
      return
    }
    state.value = 'closed'
    error.value = e.payload.message ?? null
  })
}

/** 注册输出去处；返回取消注册的函数。 */
export function onOutput(fn: (data: string) => void): () => void {
  sink = fn
  const buffered = pending
  pending = []
  for (const chunk of buffered) fn(chunk)
  return () => {
    if (sink === fn) sink = null
  }
}

/** 列出系统里可用的 shell。 */
export async function loadShells(): Promise<void> {
  try {
    shells.value = await invoke<ShellOption[]>('list_shells')
  } catch {
    shells.value = []
  }
}

/**
 * 开一个终端：先建后接。
 *
 * 先建后接是有意的 —— 接线那一刻引擎就开始打印了，
 * 前端得先拿到 id 才认得出哪些输出是自己的。
 */
export async function open(options: PtyOptions = {}): Promise<void> {
  const mine = ++generation
  state.value = 'connecting'
  error.value = null
  await ensureSubscribed()

  let created: PtyInfo | null = null
  try {
    created = await invoke<PtyInfo>('pty_create', {
      command: options.command ?? null,
      args: options.args ?? null,
      cwd: options.cwd ?? null,
      title: options.title ?? null,
    })
    if (mine !== generation) {
      // 期间又重连了：这个终端不要了
      await invoke('pty_close', { ptyId: created.id }).catch(() => {})
      return
    }
    ptyId.value = created.id
    await invoke('pty_open', { ptyId: created.id })
    if (mine !== generation) return
    state.value = 'ready'
  } catch (e) {
    if (mine !== generation) return
    state.value = 'error'
    error.value = friendlyError(e)
    // 建了没接上：把终端收掉，别在引擎那边留个野进程
    if (created) await invoke('pty_close', { ptyId: created.id }).catch(() => {})
    ptyId.value = null
  }
}

/** 往终端写一段输入（键盘敲的字符）。 */
export async function write(data: string): Promise<void> {
  if (!ptyId.value) return
  await invoke('pty_write', { ptyId: ptyId.value, data }).catch(() => {})
}

/** 调整终端大小（行列）。 */
export async function resize(cols: number, rows: number): Promise<void> {
  if (!ptyId.value || cols <= 0 || rows <= 0) return
  await invoke('pty_resize', { ptyId: ptyId.value, cols, rows }).catch(() => {})
}

/** 关掉终端。 */
export async function close(): Promise<void> {
  const id = ptyId.value
  ptyId.value = null
  generation += 1
  state.value = 'idle'
  if (id) await invoke('pty_close', { ptyId: id }).catch(() => {})
}

/** 重开一个终端（换 shell 或连接断了之后用）。 */
export async function restart(options: PtyOptions = {}): Promise<void> {
  await close()
  await open(options)
}

/** 停掉事件订阅（应用退出时）。 */
export function dispose(): void {
  unlistenOutput?.()
  unlistenStatus?.()
  unlistenOutput = null
  unlistenStatus = null
}

export function usePty() {
  return {
    ptyId: readonly(ptyId),
    state: readonly(state),
    error: readonly(error),
    shells: readonly(shells),
    loadShells,
    onOutput,
    open,
    write,
    resize,
    close,
    restart,
    dispose,
  }
}
