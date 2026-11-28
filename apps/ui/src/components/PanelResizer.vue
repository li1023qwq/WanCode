<script setup lang="ts">
// LeiBox `elastic-panel-resize` 的手感移植：弹簧跟随 + 越界橡皮筋 + 随拖速弯曲的描边。
// 原组件拖的是它自己的演示面板，这里拖的是真实面板宽度，并落 localStorage。
// 侧栏和右侧停靠面板共用这一个手柄，各自指定要写的 CSS 变量与记忆键。
import { onBeforeUnmount, onMounted, ref } from "vue"

const props = withDefaults(
  defineProps<{
    min?: number
    max?: number
    storageKey?: string
    /** 拖完写回哪个 CSS 变量：侧栏是 --sidebar-w，停靠面板是 --side-w */
    cssVar?: string
    /** 没有记忆值时的起始宽度 */
    fallback?: number
    /** 手柄贴在哪一侧 */
    edge?: "right" | "left"
    label?: string
  }>(),
  {
    min: 200,
    max: 420,
    storageKey: "wancode.sidebarWidth",
    cssVar: "--sidebar-w",
    fallback: 264,
    edge: "right",
    label: "调节侧栏宽度",
  },
)

const handle = ref<HTMLButtonElement | null>(null)
const ink = ref<SVGPathElement | null>(null)
const outline = ref<SVGPathElement | null>(null)
const ariaNow = ref(props.fallback)

let width = Number(localStorage.getItem(props.storageKey)) || props.fallback
let position = width
let velocity = 0
let bend = 0
let bendVelocity = 0
let raf = 0
let last = 0
let drag: { pointer: number; raw: number; speed: number; time: number } | null = null
let reveal = 0
let revealTarget = 0
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const legal = (v: number) => clamp(v, props.min, props.max)
// 手柄贴右缘（左侧栏）时指针右移 = 变宽；贴左缘（右侧停靠面板）时指针左移 = 变宽。
// 所有位移都必须过这一层方向，否则右侧面板会越拖越窄。
const direction = () => (props.edge === "left" ? -1 : 1)
// 只在越过边界的那一段才给阻力，边界内跟手
const rubber = (v: number) => {
  const bounded = legal(v)
  const excess = v - bounded
  return bounded + Math.sign(excess) * 15 * (1 - Math.exp(-Math.abs(excess) / 35))
}

function apply() {
  const px = Math.round(position)
  document.documentElement.style.setProperty(props.cssVar, `${px}px`)
  if (ariaNow.value !== px) ariaNow.value = px
}

function draw() {
  const offset = drag ? clamp((drag.speed || 0) / 60, -1, 1) * 9 : 0
  const x = 4 + offset
  const bendAmount = drag ? clamp((drag.speed || 0) / 60, -1, 1) * 4.5 : 0
  const length = 60 + (drag ? 30 : 0)
  const d = `M${x} ${80 - length / 2} Q${x + bendAmount * 2} 80 ${x} ${80 + length / 2}`
  for (const node of [ink.value, outline.value]) {
    if (!node) continue
    node.setAttribute("d", d)
  }
  if (ink.value) ink.value.style.strokeWidth = String(2 - Math.min(1, Math.abs(bendAmount) / 5))
  if (outline.value) outline.value.style.strokeWidth = String(2 + 2 * reveal)
  apply()
}

function tick(now: number) {
  raf = 0
  const dt = Math.min((now - last) / 1000 || 1 / 60, 1 / 30)
  last = now
  if (reduced()) {
    position = drag ? legal(drag.raw) : width
    velocity = 0
    bend = 0
    reveal = revealTarget
    draw()
    return
  }
  for (let i = 0; i < 4; i++) {
    const step = dt / 4
    // 拖拽时位置直接跟手（带橡皮筋），松手后才用弹簧回弹到合法区间
    if (!drag) {
      velocity += ((width - position) * 400 - velocity * 26) * step
      position += velocity * step
    }
    const bendTarget = drag ? clamp((drag.speed || 0) / 60, -1, 1) * 4.5 : 0
    bendVelocity += ((bendTarget - bend) * 680 - bendVelocity * 34) * step
    bend += bendVelocity * step
  }
  const amount = 1 - Math.exp(-32 * dt)
  reveal += (revealTarget - reveal) * amount
  draw()
  const settling = Math.abs(width - position) > 0.1 || Math.abs(velocity) > 0.05 || Math.abs(bendTargetNow()) > 0.1
  if (settling || drag) {
    raf = requestAnimationFrame(tick)
  }
}

function bendTargetNow() {
  return drag ? clamp((drag.speed || 0) / 60, -1, 1) * 4.5 : 0
}

function ensureFrame() {
  if (!raf) {
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }
}

function onPointerDown(event: PointerEvent) {
  handle.value?.setPointerCapture(event.pointerId)
  drag = { pointer: event.clientX, raw: position, speed: 0, time: performance.now() }
  revealTarget = 1
  ensureFrame()
}

function onPointerMove(event: PointerEvent) {
  if (!drag) return
  const now = performance.now()
  const next = clamp(drag.raw + direction() * (event.clientX - drag.pointer), props.min - 40, props.max + 40)
  const dt = Math.max((now - drag.time) / 1000, 1 / 240)
  // speed 记的是指针方向（不是宽度方向），描边弯曲才会跟着手走
  drag.speed = ((next - rubber(drag.raw)) / dt) * direction()
  drag.raw = rubber(next)
  drag.pointer = event.clientX
  drag.time = now
  position = drag.raw
  ensureFrame()
}

function onPointerUp() {
  if (!drag) return
  drag = null
  width = legal(position)
  localStorage.setItem(props.storageKey, String(Math.round(width)))
  revealTarget = 0
  ensureFrame()
}

function onKeyDown(event: KeyboardEvent) {
  const step = event.shiftKey ? 32 : 12
  if (event.key === "ArrowLeft") width = legal(width - step * direction())
  else if (event.key === "ArrowRight") width = legal(width + step * direction())
  else return
  event.preventDefault()
  localStorage.setItem(props.storageKey, String(Math.round(width)))
  ensureFrame()
}

onMounted(() => {
  position = width
  apply()
  window.addEventListener("resize", ensureFrame)
})

onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
  window.removeEventListener("resize", ensureFrame)
})
</script>

<template>
  <button
    ref="handle"
    class="panel-resizer"
    :class="{ 'is-left': props.edge === 'left' }"
    type="button"
    role="separator"
    aria-orientation="vertical"
    :aria-label="props.label"
    :aria-valuenow="ariaNow"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @keydown="onKeyDown"
  >
    <svg viewBox="0 0 8 160" aria-hidden="true">
      <path ref="outline" class="pr-outline" />
      <path ref="ink" class="pr-ink" />
    </svg>
  </button>
</template>

<style scoped>
.panel-resizer {
  position: absolute;
  top: 0;
  right: -5px;
  width: 10px;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: col-resize;
  z-index: 12;
  touch-action: none;
}

/* 拖停靠面板时手柄挂在面板左缘 */
.panel-resizer.is-left {
  right: auto;
  left: -5px;
}

.panel-resizer svg {
  position: absolute;
  top: 50%;
  left: 0;
  width: 8px;
  height: 160px;
  transform: translateY(-50%);
  overflow: visible;
}

.pr-outline,
.pr-ink {
  fill: none;
  stroke-linecap: round;
}

.pr-outline {
  stroke: var(--bg-elevated);
  stroke-width: 0;
  opacity: 0;
}

.pr-ink {
  stroke: var(--border-strong);
  stroke-width: 2;
  transition: stroke var(--dur-2) var(--ease);
}

.panel-resizer:hover .pr-ink,
.panel-resizer:focus-visible .pr-ink {
  stroke: var(--accent);
}

.panel-resizer:focus-visible {
  outline: none;
}
</style>
