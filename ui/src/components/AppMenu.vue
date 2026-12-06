<script setup lang="ts">
// 顶栏左上角主菜单：☰ 展开成横向菜单栏（文件 / 编辑 / 查看 / 窗口 / 帮助），
// 点一级菜单再在下方弹出二级条目。列出来的每一项都对应真实动作。
//
// 预测锥（安全三角）：二级菜单开着时，鼠标从一级标题斜着移向二级条目，
// 会经过一条以标题为顶点、二级菜单为底的预测通道；通道内掠过其它一级标题
// 不会切换菜单。轨迹上再加一点速度预测，快速甩向二级也不会被截断。
//
// 焦点纪律：菜单按钮与条目在 mousedown 时阻止默认行为，保住打开菜单前的焦点。
// 「编辑」里的撤销/复制/粘贴必须作用在原来正在输入的控件上，而不是菜单按钮上。

// vite 热重载：菜单“重新加载”直接刷页面。
const reload = () => window.location.reload()
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import ChromeButton from './ChromeButton.vue'
import { useEngine } from '../composables/engine'
import { useTheme } from '../composables/theme'
import { useWorkspaces } from '../composables/workspaces'

type View = 'home' | 'workspace' | 'settings'
type EditRole = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'

const props = defineProps<{
  view: View
  sidebar?: boolean
  inspector?: boolean
}>()
const emit = defineEmits<{
  navigate: [v: View]
  'update:sidebar': [v: boolean]
  'update:inspector': [v: boolean]
  about: [payload?: { kind: 'notice' | 'license' }]
}>()

const win = getCurrentWindow()
const webview = getCurrentWebview()
const { dark, toggle: toggleTheme } = useTheme()
const { sessionId, newSession, closeSession } = useEngine()
const { active, add: addWorkspace, openFolder } = useWorkspaces()

/** 横向菜单栏是否展开 */
const open = ref(false)
/** 当前展开二级条目的分组；null 表示只展开了一级菜单栏 */
const activeGroup = ref<string | null>(null)
const lastFocus = ref<HTMLElement | null>(null)
const root = ref<HTMLElement | null>(null)
const maximized = ref(false)
const fullscreen = ref(false)
const zoom = ref(1)

interface MenuItem {
  label?: string
  hint?: string
  disabled?: boolean
  separator?: boolean
  run?: () => void | Promise<void>
}

interface MenuGroup {
  name: string
  title: string
  items: MenuItem[]
}

/* ---------- 动作 ---------- */

/** 把焦点还给打开菜单前的控件；编辑类动作依赖它。 */
function focusBeforeAction() {
  const target = lastFocus.value
  if (target && document.contains(target)) target.focus()
}

async function pasteFromClipboard() {
  focusBeforeAction()
  const el = document.activeElement as HTMLElement | null
  if (!el) return

  // WebView2 默认禁止页面脚本直接读剪贴板，先试原生粘贴命令，
  // 失败时从 Rust 侧读文本，再手动插入到当前输入控件。
  let done = false
  try {
    done = document.execCommand('paste')
  } catch {
    done = false
  }
  if (done) return

  const text = await invoke<string>('read_clipboard_text').catch(() => '')
  if (!text) return
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? el.value.length
    const end = el.selectionEnd ?? start
    el.setRangeText(text, start, end, 'end')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  } else if (el.isContentEditable) {
    document.execCommand('insertText', false, text)
  }
}

function edit(role: EditRole) {
  return () => {
    if (role === 'paste') {
      void pasteFromClipboard()
      return
    }
    focusBeforeAction()
    document.execCommand(role)
  }
}

function createSession() {
  emit('navigate', 'home')
  void newSession()
}

function closeCurrentSession() {
  if (sessionId.value) void closeSession()
}

function openWorkspaceFolder() {
  void openFolder(active.value).catch((e) => console.warn('打开工作区文件夹失败', e))
}

async function addWorkspaceFolder() {
  const picked = await addWorkspace()
  if (picked) emit('navigate', 'workspace')
}

// 只有工作区页能收起侧边栏：设置页的侧边栏固定展示
function toggleSidebar() {
  if (props.view === 'workspace') emit('update:sidebar', !props.sidebar)
}

function toggleInspector() {
  if (props.view !== 'settings') emit('update:inspector', !props.inspector)
}

function setZoom(next: number) {
  zoom.value = Math.min(2, Math.max(0.5, Math.round(next * 100) / 100))
  void webview.setZoom(zoom.value).catch(() => {})
}

function openNotice() {
  // 触发 LegalViewer 的打开逻辑：App.vue 通过 prop 控制
  emit('about', { kind: 'notice' })
}

function openLicense() {
  emit('about', { kind: 'license' })
}

async function toggleMaximize() {
  await win.toggleMaximize().catch(() => {})
  maximized.value = await win.isMaximized().catch(() => false)
}

async function toggleFullscreen() {
  fullscreen.value = !(await win.isFullscreen().catch(() => false))
  await win.setFullscreen(fullscreen.value).catch(() => {})
}

/* ---------- 菜单表 ---------- */

const groups = computed<MenuGroup[]>(() => [
  {
    name: 'file',
    title: '文件',
    items: [
      { label: '新建会话', hint: 'Ctrl+N', run: createSession },
      { label: '打开工作区文件夹', run: openWorkspaceFolder },
      { label: '添加工作区…', run: addWorkspaceFolder },
      { separator: true },
      { label: '关闭当前会话', disabled: !sessionId.value, run: closeCurrentSession },
      { separator: true },
      { label: '设置…', hint: 'Ctrl+,', run: () => emit('navigate', 'settings') },
      { label: '退出', hint: 'Alt+F4', run: () => void win.close() },
    ],
  },
  {
    name: 'edit',
    title: '编辑',
    items: [
      { label: '撤销', hint: 'Ctrl+Z', run: edit('undo') },
      { label: '重做', hint: 'Ctrl+Y', run: edit('redo') },
      { separator: true },
      { label: '剪切', hint: 'Ctrl+X', run: edit('cut') },
      { label: '复制', hint: 'Ctrl+C', run: edit('copy') },
      { label: '粘贴', hint: 'Ctrl+V', run: edit('paste') },
      { separator: true },
      { label: '全选', hint: 'Ctrl+A', run: edit('selectAll') },
    ],
  },
  {
    name: 'view',
    title: '查看',
    items: [
      { label: '首页', run: () => emit('navigate', 'home') },
      { label: '工作区', run: () => emit('navigate', 'workspace') },
      { separator: true },
      { label: '切换侧边栏', hint: 'Ctrl+B', disabled: props.view !== 'workspace', run: toggleSidebar },
      { label: '切换右侧边栏', disabled: props.view === 'settings', run: toggleInspector },
      { separator: true },
      { label: '放大', hint: 'Ctrl+=', run: () => setZoom(zoom.value + 0.1) },
      { label: '缩小', hint: 'Ctrl+-', run: () => setZoom(zoom.value - 0.1) },
      { label: '实际大小', hint: 'Ctrl+0', run: () => setZoom(1) },
      { separator: true },
      { label: dark.value ? '切换到浅色主题' : '切换到深色主题', run: toggleTheme },
      { label: '重新加载', hint: 'Ctrl+R', run: reload },
    ],
  },
  {
    name: 'window',
    title: '窗口',
    items: [
      { label: '最小化', run: () => void win.minimize() },
      { label: maximized.value ? '还原窗口' : '最大化窗口', run: toggleMaximize },
      { label: fullscreen.value ? '退出全屏' : '进入全屏', hint: 'F11', run: toggleFullscreen },
      { separator: true },
      { label: '关闭窗口', hint: 'Alt+F4', run: () => void win.close() },
    ],
  },
  {
    name: 'help',
    title: '帮助',
    items: [
      { label: '关于 WanCode', run: () => emit('about') },
      { separator: true },
      { label: '第三方声明', run: openNotice },
      { label: 'OpenCode 许可证', run: openLicense },
    ],
  },
])

/* ---------- 预测锥（安全三角） ---------- */

/** 最近的指针轨迹，用来预测下一小段时间里的落点。 */
let trail: { x: number; y: number; t: number }[] = []

function onPointerMove(event: PointerEvent) {
  const now = performance.now()
  trail.push({ x: event.clientX, y: event.clientY, t: now })
  while (trail.length > 2 && now - trail[0].t > 160) trail.shift()
}

function predictedPoint() {
  if (trail.length < 2) return null
  const first = trail[0]
  const last = trail[trail.length - 1]
  const dt = Math.max(1, last.t - first.t)
  const ahead = 90 // ms
  return {
    x: last.x + ((last.x - first.x) / dt) * ahead,
    y: last.y + ((last.y - first.y) / dt) * ahead,
  }
}

/** 点是否落在「当前一级标题 → 它的二级菜单」这条预测通道里。 */
function inPredictionCone(x: number, y: number): boolean {
  const rootEl = root.value
  const name = activeGroup.value
  if (!rootEl || !name) return false
  const title = rootEl.querySelector<HTMLElement>(`.menu-title[data-group="${name}"]`)
  const dropdown = rootEl.querySelector<HTMLElement>('.menu-dropdown')
  if (!title || !dropdown) return false
  const t = title.getBoundingClientRect()
  const d = dropdown.getBoundingClientRect()

  // 已经在二级菜单里，当然是目标区域
  if (x >= d.left - 6 && x <= d.right + 6 && y >= d.top - 8 && y <= d.bottom + 6) return true
  if (y <= t.top + t.height / 2 || y >= d.top) return false

  // 三角形：顶点在一级标题的水平中线上，底边略宽于二级菜单的顶部
  const apexX = t.left + t.width / 2
  const apexY = t.top + t.height / 2
  const k = (y - apexY) / Math.max(1, d.top - apexY)
  const left = apexX + (d.left - 18 - apexX) * k
  const right = apexX + (d.right + 18 - apexX) * k
  return x >= left - 6 && x <= right + 6
}

/** 指针最近是否在朝二级菜单方向（向下）移动。纯水平横移不启用安全三角。 */
function headingToDropdown(): boolean {
  if (trail.length < 2) return false
  const first = trail[0]
  const last = trail[trail.length - 1]
  return last.y > first.y + 1 && performance.now() - last.t < 120
}

/** 鼠标进入某个一级标题时要不要切换二级菜单。 */
function onGroupEnter(name: string, event: MouseEvent) {
  if (!open.value || activeGroup.value === null || activeGroup.value === name) return
  // 横着扫过一级菜单是明确的切换意图；只有斜着往下走向二级时才走安全三角
  if (!headingToDropdown()) {
    activeGroup.value = name
    return
  }
  if (inPredictionCone(event.clientX, event.clientY)) return
  const ahead = predictedPoint()
  if (ahead && inPredictionCone(ahead.x, ahead.y)) return
  activeGroup.value = name
}

/* ---------- 开关 ---------- */

async function refreshWindowState() {
  const [max, full] = await Promise.all([
    win.isMaximized().catch(() => false),
    win.isFullscreen().catch(() => false),
  ])
  maximized.value = max
  fullscreen.value = full
}

async function openBar() {
  lastFocus.value = (document.activeElement as HTMLElement | null) ?? null
  open.value = true
  activeGroup.value = null
  trail = []
  // 窗口状态只影响「最大化/全屏」的文案，不必等 IPC 再让菜单可操作
  void refreshWindowState()
  await nextTick()
  titleButtons()[0]?.focus()
}

function toggleMenu() {
  if (open.value) close()
  else void openBar()
}

/** 点一级菜单：展开它的二级条目并让标题拿到焦点（再次点击同一项不收起，收起走 Esc / 点外面 / ☰）。 */
function openGroup(name: string) {
  activeGroup.value = name
  root.value?.querySelector<HTMLElement>(`.menu-title[data-group="${name}"]`)?.focus()
}

/** 键盘/悬停把焦点移到另一个一级标题时，如果二级已展开就跟着切换。 */
function onTitleFocus(name: string) {
  if (open.value && activeGroup.value !== null) activeGroup.value = name
}

function restoreFocus() {
  const target =
    lastFocus.value && document.contains(lastFocus.value)
      ? lastFocus.value
      : root.value?.querySelector<HTMLElement>('.chrome-btn')
  target?.focus()
}

function close(restore = true) {
  const inside = Boolean((document.activeElement as HTMLElement | null)?.closest?.('.app-menu'))
  open.value = false
  activeGroup.value = null
  if (restore && inside) restoreFocus()
}

function runItem(item: MenuItem) {
  if (item.disabled || !item.run) return
  // 先还焦点再执行：编辑类动作必须作用在原来的输入框上
  open.value = false
  activeGroup.value = null
  restoreFocus()
  void item.run()
}

/* ---------- 键盘与外部点击 ---------- */

function titleButtons() {
  return Array.from(root.value?.querySelectorAll<HTMLButtonElement>('.menu-title') ?? [])
}

function itemButtons() {
  return Array.from(
    root.value?.querySelectorAll<HTMLButtonElement>('.menu-dropdown .menu-item:not(:disabled)') ?? [],
  )
}

function onMenuKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (!open.value) {
    // 键盘焦点落在菜单按钮上时，↓ 展开菜单栏
    if (event.key === 'ArrowDown' && target?.classList.contains('chrome-btn')) {
      event.preventDefault()
      void openBar()
    }
    return
  }

  const inDropdown = Boolean(target?.closest?.('.menu-dropdown'))
  const onTitle = Boolean(target?.closest?.('.menu-title'))

  if (event.key === 'Escape') {
    if (activeGroup.value) {
      const name = activeGroup.value
      activeGroup.value = null
      void nextTick(() => {
        root.value?.querySelector<HTMLElement>(`.menu-title[data-group="${name}"]`)?.focus()
      })
    } else {
      close()
    }
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    if (!inDropdown && !onTitle) return
    const titles = titleButtons()
    const currentName =
      activeGroup.value ?? (onTitle ? (target as HTMLElement).dataset.group ?? null : null)
    let index = titles.findIndex((b) => b.dataset.group === currentName)
    if (index < 0) index = 0
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const next = titles[(index + delta + titles.length) % titles.length]
    if (next) {
      next.focus()
      if (activeGroup.value) activeGroup.value = next.dataset.group ?? activeGroup.value
      event.preventDefault()
    }
    return
  }

  if (event.key === 'ArrowDown' && onTitle) {
    // 已展开的二级优先：鼠标点过别的标题但焦点还留在旧标题上时，↓ 也要进入眼前这个菜单
    const name = activeGroup.value ?? (target as HTMLElement).dataset.group
    if (name) {
      activeGroup.value = name
      event.preventDefault()
      void nextTick(() => itemButtons()[0]?.focus())
    }
    return
  }

  if (event.key === 'ArrowUp' && onTitle) {
    event.preventDefault()
    return
  }

  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && inDropdown) {
    const buttons = itemButtons()
    if (!buttons.length) return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === 'ArrowDown' ? 1 : -1
    buttons[(index + delta + buttons.length) % buttons.length]?.focus()
    event.preventDefault()
  }
}

function onFocusOut(event: FocusEvent) {
  if (!open.value) return
  const next = event.relatedTarget as Element | null
  if (next && (next.closest?.('.app-menu') ?? false)) return
  // 切换分组时旧的二级条目被移除，焦点落在 body 上，不算离开菜单
  const target = event.target as Element | null
  if (!next && target && !target.isConnected) return
  close(false)
}

function onPointerDown(event: PointerEvent) {
  if (!open.value) return
  if ((event.target as Element | null)?.closest?.('.app-menu')) return
  close(false)
}

/** 菜单里标注的快捷键（编辑类的 Ctrl+Z/X/C/V/A 由输入控件原生处理，不拦截）。 */
function onGlobalKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()

  // 焦点不在菜单里（例如鼠标在分组间切换导致旧条目被移除）时也能 Esc 收起
  if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    close(false)
    return
  }

  if (mod && !event.altKey && !event.shiftKey && key === 'n') {
    event.preventDefault()
    createSession()
    return
  }
  if (mod && !event.altKey && !event.shiftKey && key === 'b') {
    event.preventDefault()
    toggleSidebar()
    return
  }
  if (mod && !event.altKey && !event.shiftKey && key === ',') {
    event.preventDefault()
    emit('navigate', 'settings')
    return
  }
  if (mod && !event.altKey && !event.shiftKey && key === 'r') {
    event.preventDefault()
    reload()
    return
  }
  if (mod && !event.altKey && (event.key === '=' || event.key === '+')) {
    event.preventDefault()
    setZoom(zoom.value + 0.1)
    return
  }
  if (mod && !event.altKey && event.key === '-') {
    event.preventDefault()
    setZoom(zoom.value - 0.1)
    return
  }
  if (mod && !event.altKey && event.key === '0') {
    event.preventDefault()
    setZoom(1)
    return
  }
  if (event.key === 'F11') {
    event.preventDefault()
    void toggleFullscreen()
  }
}

// 切页面时把菜单收掉，别让菜单悬在别的视图上
watch(
  () => props.view,
  () => close(false),
)

let unlistenResized: (() => void) | undefined

onMounted(async () => {
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('pointerdown', onPointerDown, true)
  unlistenResized = await win.onResized(() => {
    void refreshWindowState()
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('pointerdown', onPointerDown, true)
  unlistenResized?.()
})
</script>

<template>
  <div
    class="app-menu"
    ref="root"
    @keydown="onMenuKeydown"
    @focusout="onFocusOut"
    @pointermove="onPointerMove"
  >
    <ChromeButton
      icon="menu"
      title="菜单"
      :active="open"
      :size="17"
      :box="34"
      tooltip
      aria-haspopup="menu"
      :aria-expanded="open"
      @mousedown.prevent
      @activate="toggleMenu"
    />

    <!-- 一级菜单：点 ☰ 后从按钮右侧横向铺开 -->
    <div v-if="open" class="menu-bar" role="menubar" aria-label="主菜单" @mousedown.prevent>
      <div v-for="group in groups" :key="group.name" class="menu-cell">
        <button
          type="button"
          class="menu-title"
          :class="{ active: activeGroup === group.name }"
          :data-group="group.name"
          role="menuitem"
          :aria-expanded="activeGroup === group.name"
          aria-haspopup="menu"
          @mousedown.prevent
          @click="openGroup(group.name)"
          @mouseenter="onGroupEnter(group.name, $event)"
          @focus="onTitleFocus(group.name)"
        >
          {{ group.title }}
        </button>

        <!-- 二级菜单：挂在一级标题下方 -->
        <div
          v-if="activeGroup === group.name"
          class="menu-dropdown"
          role="menu"
          :aria-label="group.title"
          @mousedown.prevent
        >
          <template v-for="(item, index) in group.items" :key="index">
            <div v-if="item.separator" class="separator" role="separator" />
            <button
              v-else
              type="button"
              role="menuitem"
              class="menu-item"
              :disabled="item.disabled"
              @mousedown.prevent
              @click="runItem(item)"
            >
              <span>{{ item.label }}</span>
              <span v-if="item.hint" class="item-hint">{{ item.hint }}</span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app-menu {
  position: relative;
  display: flex;
  align-items: center;
}

/* 横向菜单栏：浮在顶栏上，不挤压右侧的后退/前进与标题 */
.menu-bar {
  position: absolute;
  left: calc(100% + 4px);
  top: 50%;
  z-index: 120;
  display: flex;
  align-items: center;
  gap: 1px;
  height: 36px;
  padding: 0 4px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 10px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 16px 40px rgba(0, 0, 0, 0.2);
  transform: translateY(-50%);
  animation: bar-in 140ms ease both;
}

.menu-cell {
  position: relative;
}

.menu-title {
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 13px;
  line-height: 1;
  white-space: nowrap;
  cursor: var(--cursor-default);
  transition: background 120ms ease, color 120ms ease;
}

.menu-title:hover,
.menu-title.active,
.menu-title:focus-visible {
  background: var(--inset);
  color: var(--text-1);
  /* 焦点落在浮层边缘时，浏览器默认的外描边会被裁掉一半，改用背景表示焦点 */
  outline: none;
}

/* 二级菜单：跟着自己的一级标题向下展开 */
.menu-dropdown {
  position: absolute;
  top: calc(100% + 10px);
  left: -4px;
  z-index: 121;
  min-width: 232px;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 12px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 16px 40px rgba(0, 0, 0, 0.2);
  animation: menu-in 120ms ease both;
}

/* 一级标题与二级菜单之间的透明悬停桥，斜着往下走不会断 */
.menu-dropdown::before {
  content: '';
  position: absolute;
  top: -10px;
  left: 0;
  width: 100%;
  height: 10px;
}

.menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  height: 32px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: var(--cursor-default);
  transition: background 120ms ease;
}

.menu-item:hover:not(:disabled),
.menu-item:focus-visible {
  background: var(--inset);
  outline: none;
}

.menu-item:disabled {
  color: var(--text-3);
  opacity: 0.55;
}

.item-hint {
  color: var(--text-3);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
}

.separator {
  height: 1px;
  margin: 4px 6px;
  background: var(--stroke);
}

@keyframes bar-in {
  from {
    opacity: 0;
    transform: translate(-6px, -50%);
  }
  to {
    opacity: 1;
    transform: translate(0, -50%);
  }
}

@keyframes menu-in {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
