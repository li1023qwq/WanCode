import { computed, ref, watch } from "vue"
import { defineStore } from "pinia"
import type { PaneKey } from "../panes/registry"

/**
 * 右侧停靠面板的状态：开合、整屏、开了哪些标签、当前看哪个。
 *
 * 这里只管状态，不管"能不能开"——pane 的可用性由 panes/registry 判定，
 * 界面（功能键、标签条、启动卡片、视图菜单、快捷键）都从那张表派生，
 * 所以 store 里不会凭空多出一个点不动的标签。
 *
 * 关到没有标签就等于关掉整个区域，和参考实现一致：下次从功能键进来时重新开一个。
 */
const STORAGE_KEY = "wancode.side"

export interface PanelTab {
  id: string
  key: PaneKey
}

interface SavedSide {
  open: boolean
  full: boolean
  tabs: PanelTab[]
  active: string | null
}

/**
 * 旧版本存的是 PaneKey[]（每种 pane 只可能有一个标签）。
 * 这里统一升成实例数组，并保证 id 唯一；active 既可能是新 id，也可能是旧 key。
 */
function normalizeTabs(raw: unknown): PanelTab[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: PanelTab[] = []
  let legacy = 0
  for (const item of raw) {
    let tab: PanelTab | null = null
    if (typeof item === "string") tab = { id: `${item}-${++legacy}`, key: item as PaneKey }
    else if (item && typeof item === "object") {
      const value = item as { id?: unknown; key?: unknown }
      if (typeof value.id === "string" && typeof value.key === "string") {
        tab = { id: value.id, key: value.key as PaneKey }
      }
    }
    if (!tab || seen.has(tab.id)) continue
    seen.add(tab.id)
    out.push(tab)
  }
  return out
}

function load(): SavedSide {
  const empty: SavedSide = { open: false, full: false, tabs: [], active: null }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return empty
    const saved = JSON.parse(raw) as { open?: unknown; full?: unknown; tabs?: unknown; active?: unknown }
    const tabs = normalizeTabs(saved.tabs)
    const active =
      typeof saved.active === "string"
        ? (tabs.find((tab) => tab.id === saved.active)?.id ??
          tabs.find((tab) => tab.key === saved.active)?.id ??
          tabs[0]?.id ??
          null)
        : (tabs[0]?.id ?? null)
    return { open: Boolean(saved.open) && tabs.length > 0, full: Boolean(saved.full), tabs, active }
  } catch {
    return empty
  }
}

export const usePanelsStore = defineStore("panels", () => {
  const saved = load()
  const sideOpen = ref(saved.open)
  const full = ref(saved.full)
  const tabs = ref<PanelTab[]>(saved.tabs)
  const active = ref<string | null>(saved.active)

  // 实例序号只增不减；从已存 id 里恢复，刷新后不会撞号
  let seq = tabs.value.reduce((max, tab) => {
    const value = Number(tab.id.slice(tab.id.lastIndexOf("-") + 1))
    return Number.isFinite(value) && value > max ? value : max
  }, 0)

  const activeTab = computed(() => tabs.value.find((tab) => tab.id === active.value) ?? null)
  const activeKey = computed<PaneKey | null>(() => activeTab.value?.key ?? null)

  function persist() {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ open: sideOpen.value, full: full.value, tabs: tabs.value, active: active.value }),
    )
  }

  watch([sideOpen, full, tabs, active], persist, { deep: true })

  /** 新建一个实例标签并把面板打开；同类型可以重复调用 */
  function openPane(key: PaneKey) {
    const id = `${key}-${++seq}`
    tabs.value = [...tabs.value, { id, key }]
    active.value = id
    sideOpen.value = true
    return id
  }

  /** 按类型聚焦：优先最近一次打开的实例 */
  function focusPane(key: PaneKey) {
    const matches = tabs.value.filter((tab) => tab.key === key)
    if (!matches.length) return false
    active.value = matches[matches.length - 1].id
    sideOpen.value = true
    return true
  }

  /** 功能键的语义：正看着这个类型的标签就收起整块区域，否则聚焦（没有就新建） */
  function togglePane(key: PaneKey) {
    if (sideOpen.value && activeKey.value === key) closeSide()
    else if (!focusPane(key)) openPane(key)
  }

  function closeTab(id: string) {
    const index = tabs.value.findIndex((tab) => tab.id === id)
    if (index < 0) return
    const next = tabs.value.filter((tab) => tab.id !== id)
    tabs.value = next
    if (!next.length) {
      active.value = null
      sideOpen.value = false
      return
    }
    // 关掉的是当前标签时，落点取右边邻居，末尾就往前退一个
    if (active.value === id) active.value = next[Math.min(index, next.length - 1)]?.id ?? null
  }

  function select(id: string) {
    if (tabs.value.some((tab) => tab.id === id)) active.value = id
  }

  function setSide(value: boolean) {
    sideOpen.value = value
  }

  function closeSide() {
    sideOpen.value = false
    // 整屏只是面板的一种尺寸形态，收起时一并退出，下次打开回到分栏
    full.value = false
  }

  /** 分栏 / 整屏是明确的两种尺寸形态，按钮各管一头 */
  function setFull(value: boolean) {
    full.value = value
    if (value) sideOpen.value = true
  }

  /**
   * 刷新信号：顶栏会话 ⋯ 里的"刷新目录"要重拉文件树，但缓存与展开状态都在
   * pane 组件自己手里，跨组件调用不干净。这里只发一个按 pane 键计数的一次性信号，
   * pane watch 到就自己刷新。
   */
  const refreshes = ref<Record<string, number>>({})

  function requestRefresh(key: PaneKey) {
    refreshes.value = { ...refreshes.value, [key]: (refreshes.value[key] ?? 0) + 1 }
  }

  /** 会话切换 / 关闭后由界面调用：把此刻打不开的标签摘掉 */
  function prune(allowed: PaneKey[]) {
    const next = tabs.value.filter((tab) => allowed.includes(tab.key))
    if (next.length !== tabs.value.length) tabs.value = next
    if (active.value && !next.some((tab) => tab.id === active.value)) active.value = next[0]?.id ?? null
    if (!next.length) sideOpen.value = false
  }

  return {
    sideOpen,
    full,
    tabs,
    active,
    activeTab,
    activeKey,
    refreshes,
    openPane,
    focusPane,
    togglePane,
    closeTab,
    select,
    setSide,
    closeSide,
    setFull,
    requestRefresh,
    prune,
  }
})
