<script setup lang="ts">
// 侧栏宽度手柄：拖一下改宽度，记住上次的大小。
//
// 宽度写在 :root 的 CSS 变量上，样式表自己读；localStorage 存一份，
// 下次打开还是这个宽度。手柄能被键盘操作（左右方向键），读屏也能播报。
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    min?: number
    max?: number
    /** 记在 localStorage 里的键 */
    storageKey?: string
    /** 写进哪个 CSS 变量 */
    cssVar?: string
    /** 没有记忆值时的宽度 */
    fallback?: number
    /** 手柄贴在哪一侧：左侧栏贴右缘，右侧停靠面板贴左缘 */
    edge?: 'right' | 'left'
    label?: string
  }>(),
  {
    min: 200,
    max: 420,
    storageKey: 'wancode.sidebarWidth',
    cssVar: '--sidebar-w',
    fallback: 248,
    edge: 'right',
    label: '调节侧栏宽度',
  },
)

const handle = ref<HTMLButtonElement | null>(null)
const width = ref(props.fallback)

/** 拖动中：记下起点，宽度跟着指针走。 */
let drag: { pointer: number; start: number } | null = null

function clamp(v: number): number {
  return Math.max(props.min, Math.min(props.max, v))
}

/**
 * 拖拽方向。
 *
 * 手柄贴右缘（左侧栏）时指针右移 = 变宽；贴左缘（右侧停靠面板）时指针左移 = 变宽。
 * 所有位移都要过这一层方向，否则右侧面板会越拖越窄。
 */
function direction(): number {
  return props.edge === 'left' ? -1 : 1
}

function apply(): void {
  document.documentElement.style.setProperty(props.cssVar, `${Math.round(width.value)}px`)
}

function onPointerDown(e: PointerEvent): void {
  handle.value?.setPointerCapture(e.pointerId)
  drag = { pointer: e.clientX, start: width.value }
}

function onPointerMove(e: PointerEvent): void {
  if (!drag) return
  width.value = clamp(drag.start + direction() * (e.clientX - drag.pointer))
  apply()
}

function onPointerUp(): void {
  if (!drag) return
  drag = null
  localStorage.setItem(props.storageKey, String(Math.round(width.value)))
}

function onKeyDown(e: KeyboardEvent): void {
  const step = e.shiftKey ? 32 : 12
  if (e.key === 'ArrowLeft') width.value = clamp(width.value - step * direction())
  else if (e.key === 'ArrowRight') width.value = clamp(width.value + step * direction())
  else return
  e.preventDefault()
  apply()
  localStorage.setItem(props.storageKey, String(Math.round(width.value)))
}

onMounted(() => {
  const saved = Number(localStorage.getItem(props.storageKey))
  width.value = Number.isFinite(saved) && saved > 0 ? clamp(saved) : props.fallback
  apply()
})

onBeforeUnmount(() => {
  // 组件没了就把变量还回去：别让下次挂载读到脏值
  document.documentElement.style.removeProperty(props.cssVar)
})
</script>

<template>
  <button
    ref="handle"
    class="resizer"
    :class="{ 'is-left': props.edge === 'left' }"
    type="button"
    role="separator"
    aria-orientation="vertical"
    :aria-label="props.label"
    :aria-valuenow="Math.round(width)"
    :aria-valuemin="props.min"
    :aria-valuemax="props.max"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @keydown="onKeyDown"
  >
    <span class="line" aria-hidden="true" />
  </button>
</template>

<style scoped>
.resizer {
  position: absolute;
  top: 0;
  right: -4px;
  width: 8px;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: var(--cursor-col-resize);
  z-index: 12;
  touch-action: none;
}
/* 右侧停靠面板：手柄换到面板左缘 */
.resizer.is-left {
  right: auto;
  left: -4px;
}
.resizer:focus-visible { outline: none; }
.line {
  position: absolute;
  top: 0;
  right: 3px;
  width: 2px;
  height: 100%;
  border-radius: 1px;
  background: transparent;
  transition: background 120ms ease;
}
.resizer.is-left .line {
  right: auto;
  left: 3px;
}
.resizer:hover .line,
.resizer:focus-visible .line {
  background: var(--accent);
}
</style>
