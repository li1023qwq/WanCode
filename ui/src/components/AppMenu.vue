<script setup lang="ts">
// 顶栏左上角主菜单：☰ 打开后是 文件 / 编辑 / 查看 / 窗口 / 帮助 五组，

// vite 热重载：菜单“重新加载”直接刷页面。
const reload = () => window.location.reload()

// 悬停或点击分组在右侧展开二级条目。列出来的每一项都对应真实动作。
//
// 焦点纪律：菜单按钮与条目在 mousedown 时阻止默认行为，保住打开菜单前的焦点。
// 「编辑」里的撤销/复制/粘贴必须作用在原来正在输入的控件上，而不是菜单按钮上。
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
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

const open = ref(false)
const activeGroup = ref('file')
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

const shown = computed(() => groups.value.find((g) => g.name === activeGroup.value) ?? groups.value[0])

/* ---------- 开关 ---------- */

async function refreshWindowState() {
  const [max, full] = await Promise.all([
    win.isMaximized().catch(() => false),
    win.isFullscreen().catch(() => false),
  ])
  maximized.value = max
  fullscreen.value = full
}

async function openMenu(name = 'file') {
  lastFocus.value = (document.activeElement as HTMLElement | null) ?? null
  activeGroup.value = name
  open.value = true
  await refreshWindowState()
  await nextTick()
  groupButtons()[0]?.focus()
}

function toggleMenu() {
  if (open.value) close()
  else void openMenu()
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
  if (restore && inside) restoreFocus()
}

function runItem(item: MenuItem) {
  if (item.disabled || !item.run) return
  // 先还焦点再执行：编辑类动作必须作用在原来的输入框上
  open.value = false
  restoreFocus()
  void item.run()
}

/* ---------- 键盘与外部点击 ---------- */

function groupButtons() {
  return Array.from(root.value?.querySelectorAll<HTMLButtonElement>('.menu-group') ?? [])
}

function itemButtons() {
  return Array.from(
    root.value?.querySelectorAll<HTMLButtonElement>('.submenu .menu-item:not(:disabled)') ?? [],
  )
}

function onMenuKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (!open.value) {
    // 键盘焦点落在菜单按钮上时，↓ 打开菜单
    if (event.key === 'ArrowDown' && target?.classList.contains('chrome-btn')) {
      event.preventDefault()
      void openMenu()
    }
    return
  }
  const inSub = Boolean(target?.closest?.('.submenu'))
  const inGroup = Boolean(target?.closest?.('.menu-group'))
  const buttons = inSub ? itemButtons() : groupButtons()

  if (event.key === 'Escape') {
    if (inSub) {
      const current = groupButtons().find((b) => b.dataset.group === activeGroup.value)
      current?.focus()
      event.preventDefault()
      event.stopPropagation()
      return
    }
    close()
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (event.key === 'ArrowRight' && inGroup) {
    const items = itemButtons()
    if (items.length) {
      items[0]?.focus()
      event.preventDefault()
    }
    return
  }

  if (event.key === 'ArrowLeft' && inSub) {
    const current = groupButtons().find((b) => b.dataset.group === activeGroup.value)
    current?.focus()
    event.preventDefault()
    return
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!buttons.length) return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === 'ArrowDown' ? 1 : -1
    const next = buttons[(index + delta + buttons.length) % buttons.length]
    next?.focus()
    if (inGroup && next?.dataset.group) activeGroup.value = next.dataset.group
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
  <div class="app-menu" ref="root" @keydown="onMenuKeydown" @focusout="onFocusOut">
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

    <div v-if="open && shown" class="menu-pop" role="menu" aria-label="主菜单">
      <div v-for="group in groups" :key="group.name" class="group-row">
        <button
          type="button"
          class="menu-group"
          :class="{ active: shown.name === group.name }"
          :data-group="group.name"
          :aria-expanded="shown.name === group.name"
          aria-haspopup="menu"
          @mousedown.prevent
          @mouseenter="activeGroup = group.name"
          @focus="activeGroup = group.name"
          @click="activeGroup = group.name"
        >
          <span>{{ group.title }}</span>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M4.5 2.5 L8 6 L4.5 9.5" />
          </svg>
        </button>

        <!-- 二级浮层贴着所属分组向右展开；悬停进入浮层时仍算在这个分组里 -->
        <div v-if="shown.name === group.name" class="submenu" role="menu" :aria-label="group.title">
          <template v-for="(item, index) in shown.items" :key="index">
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

.menu-pop {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 120;
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 140px;
  padding: 4px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 12px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 16px 40px rgba(0, 0, 0, 0.2);
  animation: menu-in 120ms ease both;
}

.group-row {
  position: relative;
}

.menu-group {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: default;
  transition: background 120ms ease, color 120ms ease;
}

.menu-group:hover,
.menu-group.active,
.menu-group:focus-visible {
  background: var(--inset);
  color: var(--text-1);
  /* 焦点落在浮层边缘时，浏览器默认的外描边会被裁掉一半，改用背景表示焦点 */
  outline: none;
}

.menu-group svg {
  width: 9px;
  height: 9px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--text-3);
}

/* 二级浮层：与一级分组行同高起步，向右展开；左侧留一条透明悬停桥 */
.submenu {
  position: absolute;
  top: -5px;
  left: calc(100% + 7px);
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

.submenu::before {
  content: '';
  position: absolute;
  top: 0;
  left: -7px;
  width: 7px;
  height: 100%;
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
  cursor: default;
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
