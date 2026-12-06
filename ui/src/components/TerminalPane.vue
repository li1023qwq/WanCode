<script setup lang="ts">
// 右侧终端面板。线路跑在 Rust 侧（WebSocket 有跨域限制，前端连不上引擎），
// 这里只管 xterm 的显示、把键盘输入送出去、把窗口大小报回去。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import Icon from './Icon.vue'
import SelectMenu from './SelectMenu.vue'
import { usePty } from '../composables/pty'
import { useTheme } from '../composables/theme'

const { state, error, shells, loadShells, onOutput, open, write, resize, close, restart } = usePty()
const theme = useTheme()

const host = ref<HTMLDivElement | null>(null)

/** 记住上次用的 shell，换机器后这个路径可能不存在，列表里没有就回落到默认。 */
const SHELL_KEY = 'wancode.termShell'
const shellPath = ref(localStorage.getItem(SHELL_KEY) ?? '')
// SelectMenu 要 { value, label }，把 ShellOption 的 path/name 映射过去，只留可用的。
const shellSelectOptions = computed(() =>
  shells.value
    .filter((s) => s.acceptable)
    .map((s) => ({ label: s.name, value: s.path })),
)

let term: Terminal | null = null
let fitAddon: FitAddon | null = null
let stopOutput: (() => void) | null = null
let observer: ResizeObserver | null = null
let resizeTimer: ReturnType<typeof setTimeout> | null = null

const stateLabel = () => {
  if (state.value === 'connecting') return '正在连接…'
  if (state.value === 'ready') return '已连接'
  if (state.value === 'closed') return '终端已退出'
  if (state.value === 'error') return '连接失败'
  return '未连接'
}

/** 从当前主题里取终端配色：跟着应用走，不另定一套。 */
function terminalTheme() {
  const style = getComputedStyle(document.documentElement)
  const pick = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback
  const dark = theme.dark.value
  return {
    background: pick('--canvas', dark ? '#1b1b1d' : '#fbfbfa'),
    foreground: pick('--text-1', dark ? '#ececea' : '#1a1a1a'),
    cursor: pick('--accent', dark ? '#6ba8ff' : '#2b6fe0'),
    cursorAccent: pick('--canvas', dark ? '#1b1b1d' : '#fbfbfa'),
    selectionBackground: pick('--accent-soft', 'rgba(43, 111, 224, 0.2)'),
  }
}

/** 不同 shell 的启动参数不一样：bash 要登录 shell，pwsh 不要 Logo。 */
function shellArgs(name: string): string[] {
  const lower = name.toLowerCase()
  if (lower === 'bash') return ['-l']
  if (lower === 'powershell' || lower === 'pwsh') return ['-NoLogo']
  return []
}

/** 当前选中的 shell（没选就是引擎默认 shell）。 */
function currentShell() {
  return shells.value.find((s) => s.path === shellPath.value)
}

/** 把终端尺寸报给引擎：对方要按行列数排版。 */
function fit() {
  if (!host.value || !term || !fitAddon) return
  try {
    fitAddon.fit()
  } catch {
    // 面板还没布局出来时 fit 会报错，忽略即可
    return
  }
  if (resizeTimer) clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    if (!term) return
    void resize(term.cols, term.rows)
  }, 140)
}

async function start() {
  const shell = currentShell()
  await open({
    ...(shell ? { command: shell.path, args: shellArgs(shell.name) } : {}),
  })
}

async function restartTerminal() {
  await restart({
    ...(currentShell() ? { command: currentShell()!.path, args: shellArgs(currentShell()!.name) } : {}),
  })
}

function onShellChange() {
  if (shellPath.value) localStorage.setItem(SHELL_KEY, shellPath.value)
  else localStorage.removeItem(SHELL_KEY)
  void restartTerminal()
}

watch(
  () => theme.resolved.value,
  () => {
    if (term) term.options.theme = terminalTheme()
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
  // 输出接上：Rust 那边推来的字符直接写进终端
  stopOutput = onOutput((data) => term?.write(data))
  term.onData((data) => {
    void write(data)
  })

  if (host.value) {
    observer = new ResizeObserver(() => fit())
    observer.observe(host.value)
  }

  await loadShells()
  // 记住的 shell 这台机器上没了就回落到默认
  if (shellPath.value && !shells.value.some((s) => s.path === shellPath.value)) {
    shellPath.value = ''
    localStorage.removeItem(SHELL_KEY)
  }
  await nextTick()
  fit()
  await start()
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  if (resizeTimer) clearTimeout(resizeTimer)
  stopOutput?.()
  stopOutput = null
  void close()
  term?.dispose()
  term = null
  fitAddon = null
})
</script>

<template>
  <aside class="pane">
    <div class="bar">
      <span class="state">
        <span class="dot" :class="state" />
        {{ stateLabel() }}
      </span>
      <div class="actions">
        <SelectMenu
          v-model="shellPath"
          :options="shellSelectOptions"
          label="选择 Shell"
          placeholder="默认 Shell"
          :disabled="state === 'connecting'"
          @change="onShellChange"
        />
        <button class="btn" title="重启终端" @click="restartTerminal">
          <Icon name="refresh" :size="12" />
        </button>
      </div>
    </div>

    <p v-if="error" class="alert">{{ error }}</p>
    <div ref="host" class="host" aria-label="终端" />
  </aside>
</template>

<style scoped>
.pane {
  width: 380px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--stroke);
  background: var(--canvas);
}
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--stroke);
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-3);
}
.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-3);
}
.dot.ready { background: var(--success); }
.dot.connecting { background: var(--accent); }
.dot.error,
.dot.closed { background: var(--danger); }
.actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}
.shell {
  height: 26px;
  max-width: 150px;
  padding: 0 6px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-1);
  font-family: inherit;
  font-size: 11.5px;
  outline: none;
  cursor: var(--cursor-default);
}
.shell:focus { border-color: var(--accent); }
.btn {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: var(--cursor-default);
}
.btn:hover { background: var(--accent-soft); color: var(--text-1); }
.alert {
  margin: 8px 8px 0;
  padding: 6px 8px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--danger);
  font-size: 11.5px;
}
.host {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 8px 4px 4px 8px;
}
.host :deep(.xterm) {
  height: 100%;
}
.host :deep(.xterm-viewport) {
  scrollbar-width: thin;
}
/* 终端里的字要能选中复制 */
.host :deep(.xterm-screen) {
  user-select: text;
}
</style>
