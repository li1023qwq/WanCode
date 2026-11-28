import { computed, ref } from "vue"
import { defineStore } from "pinia"
import type { PaneKey } from "../panes/registry"

export type OverlayName = "settings" | PaneKey | null

export interface ViewSnapshot {
  sessionId: string | null
  overlay: OverlayName
}

/**
 * 视图历史只记一个覆盖层维度：设置页是整页，压住一切；
 * 右侧面板同时只有一个 active 标签，所以标签名本身就是当前覆盖层，不需要再排优先级。
 */
export function currentOverlay(input: { settings: boolean; sideOpen: boolean; active: PaneKey | null }): OverlayName {
  if (input.settings) return "settings"
  return input.sideOpen && input.active ? input.active : null
}

const MAX_ENTRIES = 80

export const useHistoryStore = defineStore("history", () => {
  const stack = ref<ViewSnapshot[]>([{ sessionId: null, overlay: null }])
  const index = ref(0)

  const current = computed<ViewSnapshot>(() => stack.value[index.value] ?? { sessionId: null, overlay: null })
  const canBack = computed(() => index.value > 0)
  const canForward = computed(() => index.value < stack.value.length - 1)

  const same = (a: ViewSnapshot, b: ViewSnapshot) => a.sessionId === b.sessionId && a.overlay === b.overlay

  /** 由界面状态变化调用。applying 期间不记录，否则 back/forward 会自己写回历史形成回环 */
  function record(next: ViewSnapshot, applying: () => boolean) {
    if (applying()) return
    if (same(current.value, next)) return
    const trimmed = stack.value.slice(0, index.value + 1)
    trimmed.push(next)
    if (trimmed.length > MAX_ENTRIES) trimmed.splice(0, trimmed.length - MAX_ENTRIES)
    stack.value = trimmed
    index.value = trimmed.length - 1
  }

  function back(): ViewSnapshot | null {
    if (!canBack.value) return null
    index.value -= 1
    return current.value
  }

  function forward(): ViewSnapshot | null {
    if (!canForward.value) return null
    index.value += 1
    return current.value
  }

  return { stack, index, current, canBack, canForward, record, back, forward }
})
