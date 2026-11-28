import { computed } from "vue"
import { useSessionsStore } from "../stores/sessions"
import { usePanelsStore } from "../stores/panels"
import { matchesShortcut, openablePanes, paneDef, type PaneDef, type PaneKey, type PaneShortcut } from "./registry"

/**
 * 把"此刻能开哪些 pane"和 panels store 的开关动作包在一起。
 * 功能键、标签条、视图菜单、快捷键都走这里，
 * 于是可用性判定全工程只有一份。
 *
 * 三种动作要分清：
 * - open：总是新建一个实例（顶栏 + 菜单用它，所以可以重复新建）
 * - focus：按类型聚焦已有实例，没有就新建（恢复视图历史用它）
 * - toggle：功能键语义——正看着这个类型就收合，否则聚焦
 */
export function usePanes() {
  const sessions = useSessionsStore()
  const panels = usePanelsStore()

  const context = computed(() => ({
    directory: sessions.current?.location.directory ?? "",
    sessionId: sessions.currentId || null,
  }))

  const available = computed(() => openablePanes(context.value))
  const availableKeys = computed(() => available.value.map((pane) => pane.key))

  /** 标签条：按打开顺序取实例；定义拿不到（老数据里的陌生键）就不显示 */
  const openTabs = computed(() =>
    panels.tabs
      .map((tab) => {
        const def = paneDef(tab.key)
        return def ? { id: tab.id, key: tab.key, def } : null
      })
      .filter((tab): tab is { id: string; key: PaneKey; def: PaneDef } => Boolean(tab)),
  )

  const activeKey = computed(() => panels.activeKey)

  function canOpen(key: PaneKey) {
    return availableKeys.value.includes(key)
  }

  /** 新建一个实例；同一种 pane 可以重复新建 */
  function open(key: PaneKey) {
    if (!canOpen(key)) return false
    panels.openPane(key)
    return true
  }

  /** 聚焦已有实例，没有就新建 */
  function focus(key: PaneKey) {
    if (!canOpen(key)) return false
    if (panels.focusPane(key)) return true
    return open(key)
  }

  function toggle(key: PaneKey) {
    if (panels.sideOpen && panels.activeKey === key) {
      panels.closeSide()
      return true
    }
    return focus(key)
  }

  /** 分栏 / 整屏：面板关着时先开一个标签，再切到目标形态 */
  function setFull(value: boolean) {
    if (!panels.sideOpen) {
      const first = available.value[0]
      if (!first) return false
      focus(first.key)
    }
    panels.setFull(value)
    return true
  }

  /** 快捷键命中就开对应 pane；返回是否处理，方便上层决定要不要 preventDefault */
  function runShortcut(event: KeyboardEvent): boolean {
    for (const pane of available.value) {
      if (!pane.shortcut || !matchesShortcut(event, pane.shortcut)) continue
      toggle(pane.key)
      return true
    }
    return false
  }

  function shortcutLabel(key: PaneKey): string | undefined {
    return (paneDef(key)?.shortcut as PaneShortcut | undefined)?.label
  }

  return {
    context,
    available,
    availableKeys,
    openTabs,
    activeKey,
    canOpen,
    open,
    focus,
    toggle,
    setFull,
    runShortcut,
    shortcutLabel,
  }
}
