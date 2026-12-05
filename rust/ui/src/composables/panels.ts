// 右侧停靠面板：标签实例、分屏 / 整屏、面板快捷键。
//
// 面板标签是「实例」：同一种面板可以重复新建（终端 1 / 终端 2），
// 有重复时标题自动带序号。
//
// 面板内容用 v-show 常驻：切标签只是隐藏，不销毁 ——
// 终端的 PTY 生命周期必须跟着「标签关闭」而不是「切走」，
// 否则看一眼文件就会把正在跑的命令杀掉。
//
// 关到没有标签就等于关掉整块面板：下次从功能键进来时重新开一个。
//
// 键名与 Electron 版分开存：两个应用的面板清单不一样，共用一个键会互相覆盖。

import { computed, reactive, ref, watch } from 'vue'
import { useWorkspaces } from './workspaces'
import { useEngine } from './engine'

export type PaneKey = 'files' | 'diff' | 'terminal'

/** 一个面板标签。 */
export interface PanelTab {
  id: string
  key: PaneKey
}

/** 面板可用性要看当前上下文（有没有工作区目录、有没有会话）。 */
export interface PaneContext {
  directory: string
  /** 当前会话 id：改动面板要有会话才有对比基线。 */
  sessionId: string | null
}

/** 快捷键：键名 + 修饰键。 */
export interface PaneShortcut {
  /** 菜单与提示里展示的键位文案 */
  label: string
  key: string
  ctrl?: boolean
  alt?: boolean
  shift?: boolean
}

/** 面板定义：叫什么、什么图标、哪个键能开。 */
export interface PaneDef {
  key: PaneKey
  /** 标签条上的标题 */
  title: string
  /** 副标题：说清这个面板里到底装什么 */
  hint: string
  icon: string
  shortcut?: PaneShortcut
  /** 此刻能不能开 */
  available: (ctx: PaneContext) => boolean
}

/**
 * 能打开的面板清单：全工程只有这一份。
 *
 * 标签条、功能键、快捷键都从这张表派生，
 * 所以界面上不可能出现点了没反应的入口。
 */
export const PANES: PaneDef[] = [
  {
    key: 'files',
    title: '工作区文件',
    hint: '浏览工作区目录，看这次会话的改动',
    icon: 'folder',
    shortcut: { label: 'Ctrl Alt E', key: 'e', ctrl: true, alt: true },
    available: (ctx) => Boolean(ctx.directory),
  },
  {
    key: 'diff',
    title: '改动文件',
    hint: '本次会话相对 Git 基线改过的文件与增删行',
    icon: 'history',
    shortcut: { label: 'Ctrl Alt D', key: 'd', ctrl: true, alt: true },
    available: (ctx) => Boolean(ctx.sessionId),
  },
  {
    key: 'terminal',
    title: '终端',
    hint: '在工作区目录里开一个交互终端',
    icon: 'terminal',
    shortcut: { label: 'Ctrl Shift J', key: 'j', ctrl: true, shift: true },
    available: (ctx) => Boolean(ctx.directory),
  },
]

/** 按类型取定义；清单里没有的类型返回 undefined。 */
export function paneDef(key: PaneKey): PaneDef | undefined {
  return PANES.find((pane) => pane.key === key)
}

/** 快捷键是否命中。 */
export function matchesShortcut(event: KeyboardEvent, shortcut: PaneShortcut): boolean {
  return (
    event.key.toLowerCase() === shortcut.key &&
    Boolean(event.ctrlKey || event.metaKey) === Boolean(shortcut.ctrl) &&
    Boolean(event.altKey) === Boolean(shortcut.alt) &&
    Boolean(event.shiftKey) === Boolean(shortcut.shift)
  )
}

/** 面板状态记在本机，重启后保持。 */
const STORAGE_KEY = 'wancode.sidePanels'

/**
 * 读回上次的面板标签。
 *
 * 老数据存的是面板类型（每种只有一个），统一升成实例数组并保证 id 唯一。
 * 陌生类型直接丢掉：清单里没有的面板没法渲染，留着只会是空标签。
 */
function normalizeTabs(raw: unknown): PanelTab[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: PanelTab[] = []
  let legacy = 0
  for (const item of raw) {
    let tab: PanelTab | null = null
    if (typeof item === 'string') {
      if (paneDef(item as PaneKey)) tab = { id: `${item}-${++legacy}`, key: item as PaneKey }
    } else if (item && typeof item === 'object') {
      const value = item as { id?: unknown; key?: unknown }
      if (
        typeof value.id === 'string' &&
        typeof value.key === 'string' &&
        paneDef(value.key as PaneKey)
      ) {
        tab = { id: value.id, key: value.key as PaneKey }
      }
    }
    if (!tab || seen.has(tab.id)) continue
    seen.add(tab.id)
    out.push(tab)
  }
  return out
}

/** 读回上次的面板状态。 */
function load(): { open: boolean; full: boolean; tabs: PanelTab[]; active: string | null } {
  const empty = { open: false, full: false, tabs: [] as PanelTab[], active: null }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return empty
    const saved = JSON.parse(raw) as {
      open?: unknown
      full?: unknown
      tabs?: unknown
      active?: unknown
    }
    const restored = normalizeTabs(saved.tabs)
    // active 既可能是新 id，也可能是老的面板类型
    const activeId =
      typeof saved.active === 'string'
        ? (restored.find((tab) => tab.id === saved.active)?.id ??
          restored.find((tab) => tab.key === saved.active)?.id ??
          restored[0]?.id ??
          null)
        : (restored[0]?.id ?? null)
    return {
      open: Boolean(saved.open) && restored.length > 0,
      full: Boolean(saved.full),
      tabs: restored,
      active: activeId,
    }
  } catch {
    return empty
  }
}

const saved = load()

const tabs = ref<PanelTab[]>(saved.tabs)
const active = ref<string | null>(saved.active)
/** 面板区域是否展开。 */
const sideOpen = ref(saved.open)
/** 整屏（true）还是分栏（false）：面板的两种尺寸形态。 */
const full = ref(saved.full)

// 实例序号只增不减；从已存 id 里恢复，刷新后不会撞号
let seq = tabs.value.reduce((max, tab) => {
  const value = Number(tab.id.slice(tab.id.lastIndexOf('-') + 1))
  return Number.isFinite(value) && value > max ? value : max
}, 0)

watch(
  [sideOpen, full, tabs, active],
  () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        open: sideOpen.value,
        full: full.value,
        tabs: tabs.value,
        active: active.value,
      }),
    )
  },
  { deep: true },
)

/** 当前标签。 */
const activeTab = computed(() => tabs.value.find((tab) => tab.id === active.value) ?? null)

/** 当前标签的面板类型。 */
const activeKey = computed<PaneKey | null>(() => activeTab.value?.key ?? null)

/** 面板上下文：当前工作区目录 + 当前会话。 */
const context = computed<PaneContext>(() => ({
  directory: useWorkspaces().active.value ?? '',
  sessionId: useEngine().sessionId.value ?? null,
}))

/** 此刻真的能打开的面板。 */
const available = computed(() => PANES.filter((pane) => pane.available(context.value)))

/** 同类型出现多次时补序号；只有一份时保持原味标题。 */
const tabTitles = computed(() => {
  const totals = new Map<PaneKey, number>()
  for (const tab of tabs.value) totals.set(tab.key, (totals.get(tab.key) ?? 0) + 1)
  const seen = new Map<PaneKey, number>()
  const titles = new Map<string, string>()
  for (const tab of tabs.value) {
    const index = (seen.get(tab.key) ?? 0) + 1
    seen.set(tab.key, index)
    const title = paneDef(tab.key)?.title ?? tab.key
    titles.set(tab.id, (totals.get(tab.key) ?? 0) > 1 ? `${title} ${index}` : title)
  }
  return titles
})

/** 此刻能不能开这一种面板。 */
function canOpen(key: PaneKey): boolean {
  return available.value.some((pane) => pane.key === key)
}

/** 新建一个实例标签并把面板打开；同类型可以重复调用。 */
function openPane(key: PaneKey): string | null {
  if (!canOpen(key)) return null
  const id = `${key}-${++seq}`
  tabs.value = [...tabs.value, { id, key }]
  active.value = id
  sideOpen.value = true
  return id
}

/** 按类型聚焦：优先最近一次打开的实例。 */
function focusPane(key: PaneKey): boolean {
  const matches = tabs.value.filter((tab) => tab.key === key)
  if (!matches.length) return false
  active.value = matches[matches.length - 1].id
  sideOpen.value = true
  return true
}

/**
 * 功能键的语义：正看着这个类型的标签就收起整块面板，
 * 否则聚焦它（没有就新建一个）。
 */
function togglePane(key: PaneKey): boolean {
  if (!canOpen(key)) return false
  if (sideOpen.value && activeKey.value === key) {
    closeSide()
    return true
  }
  if (!focusPane(key)) openPane(key)
  return true
}

/** 关掉一个标签；关到没有标签就等于关掉整块面板。 */
function closeTab(id: string): void {
  const index = tabs.value.findIndex((tab) => tab.id === id)
  if (index < 0) return
  const next = tabs.value.filter((tab) => tab.id !== id)
  tabs.value = next
  if (!next.length) {
    active.value = null
    sideOpen.value = false
    full.value = false
    return
  }
  // 关掉的是当前标签时，落点取右边邻居，末尾就往前退一个
  if (active.value === id) active.value = next[Math.min(index, next.length - 1)]?.id ?? null
}

/** 切到某个标签。 */
function select(id: string): void {
  if (tabs.value.some((tab) => tab.id === id)) active.value = id
}

/** 展开 / 收起面板区域。 */
function setSide(value: boolean): void {
  sideOpen.value = value
}

/** 收起整块面板。整屏只是面板的一种尺寸形态，收起时一并退出。 */
function closeSide(): void {
  sideOpen.value = false
  full.value = false
}

/**
 * 分屏 / 整屏：面板关着时先开一个标签，再切到目标形态。
 *
 * 分屏与整屏是明确的两种尺寸形态，按钮各管一头。
 */
function setMode(fullscreen: boolean): boolean {
  if (!tabs.value.length) {
    const first = available.value[0]
    if (!first) return false
    openPane(first.key)
  }
  full.value = fullscreen
  sideOpen.value = true
  return true
}

/** 快捷键命中就切对应面板；返回是否处理，方便上层决定要不要 preventDefault。 */
function runShortcut(event: KeyboardEvent): boolean {
  for (const pane of available.value) {
    if (!pane.shortcut || !matchesShortcut(event, pane.shortcut)) continue
    togglePane(pane.key)
    return true
  }
  return false
}

/**
 * 面板的刷新请求：谁想刷新谁喊一声，订阅方自己接。
 *
 * 用计数而不是布尔：连着喊两次也能被监听到。
 */
const refreshes = ref<Record<string, number>>({})

/** 叫某个面板刷新一次。 */
function requestRefresh(key: PaneKey) {
  refreshes.value = { ...refreshes.value, [key]: (refreshes.value[key] ?? 0) + 1 }
}

export function usePanels() {
  // reactive：模板里直接写 panels.tabs 就能拿到数组，不用 .value
  return reactive({
    sideOpen,
    full,
    tabs,
    active,
    activeTab,
    activeKey,
    tabTitles,
    available,
    canOpen,
    open: openPane,
    focus: focusPane,
    toggle: togglePane,
    closeTab,
    select,
    setSide,
    closeSide,
    setMode,
    runShortcut,
    refreshes,
    requestRefresh,
  })
}
