// 视图历史：后退 / 前进。
//
// 快照只记「在哪个页面、开哪个设置分区、看哪个会话、右侧信息栏与停靠面板开没开」，
// 不记 DOM 和滚动位置 —— 那些是一次性状态，进历史只会让后退跳到奇怪的地方。
//
// 回放期间（applying）不记录：否则后退自己会写回一条新历史，形成回环。

import { computed, reactive, ref } from 'vue'

export type ViewName = 'home' | 'workspace' | 'settings'

/** 一个视图快照。 */
export interface ViewSnapshot {
  /** 当前页面。 */
  view: ViewName
  /** 设置页的分区（只有设置页用得上）。 */
  section: string
  /** 当前会话；null = 没开会话。 */
  sessionId: string | null
  /** 右侧面板是否展开。 */
  inspector: boolean
  /** 右侧停靠面板：开没开、当前看着哪个标签。 */
  panel: { open: boolean; active: string | null }
}

/** 历史最多留这么多步。 */
const MAX_ENTRIES = 80

/** 起始那一步：首页。 */
const INITIAL: ViewSnapshot = {
  view: 'home',
  section: 'general',
  sessionId: null,
  inspector: false,
  panel: { open: false, active: null },
}

const stack = ref<ViewSnapshot[]>([{ ...INITIAL }])
const index = ref(0)

/** 当前所在的那一步。 */
const current = computed<ViewSnapshot>(() => stack.value[index.value] ?? { ...INITIAL })

/** 能不能后退。 */
const canBack = computed(() => index.value > 0)

/** 能不能前进。 */
const canForward = computed(() => index.value < stack.value.length - 1)

/** 两个快照是不是同一个视图。 */
function same(a: ViewSnapshot, b: ViewSnapshot): boolean {
  return (
    a.view === b.view &&
    a.section === b.section &&
    a.sessionId === b.sessionId &&
    a.inspector === b.inspector &&
    a.panel.open === b.panel.open &&
    a.panel.active === b.panel.active
  )
}

/**
 * 记一步历史。
 *
 * `applying` 是「正在回放」的标记：回放期间不记录，
 * 否则后退会把自己写回历史，形成回环。
 */
export function recordHistory(next: ViewSnapshot, applying: () => boolean): void {
  if (applying()) return
  if (same(current.value, next)) return
  const trimmed = stack.value.slice(0, index.value + 1)
  trimmed.push(next)
  if (trimmed.length > MAX_ENTRIES) trimmed.splice(0, trimmed.length - MAX_ENTRIES)
  stack.value = trimmed
  index.value = trimmed.length - 1
}

/** 后退一步；不能后退时返回 null。 */
export function historyBack(): ViewSnapshot | null {
  if (!canBack.value) return null
  index.value -= 1
  return current.value
}

/** 前进一步；不能前进时返回 null。 */
export function historyForward(): ViewSnapshot | null {
  if (!canForward.value) return null
  index.value += 1
  return current.value
}

export function useHistory() {
  // reactive：模板里直接写 history.canBack 就能拿到布尔值，不用 .value
  return reactive({
    canBack,
    canForward,
    current,
    record: recordHistory,
    back: historyBack,
    forward: historyForward,
  })
}
