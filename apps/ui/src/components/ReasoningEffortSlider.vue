<script setup lang="ts">
// 思考强度滑杆：档位、说明全部来自当前模型的真实 variants。
// 六档时沿用官方命名 low / medium / high / xhigh / max / Ultra，
// 最高一档（Ultra）进入 Galaxy：轨道变紫蓝像素网格、脑形放大发光、
// 方形粒子沿射线外扩、卡片短促震动。其余档位只让脑沟逐层增加。
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue"
import type { EffortOption } from "../composables/effort"

const props = withDefaults(
  defineProps<{ options: EffortOption[]; modelValue: number; disabled?: boolean }>(),
  { disabled: false },
)
const emit = defineEmits<{
  (e: "update:modelValue", value: number): void
  (e: "change", value: number): void
}>()

const count = computed(() => props.options.length)
const maxIndex = computed(() => Math.max(0, count.value - 1))
const clampIndex = (value: number) => Math.max(0, Math.min(maxIndex.value, Math.round(value)))

const tiers = computed(() =>
  props.options.map((option) => ({
    name: option.label,
    description: option.description,
  })),
)

const control = ref<HTMLElement | null>(null)
const trackElement = ref<HTMLElement | null>(null)
const trackCanvas = ref<HTMLCanvasElement | null>(null)
const particleCanvas = ref<HTMLCanvasElement | null>(null)
/** 脑形用 <use> 镜像复用，id 必须唯一，否则多实例会串形 */
const brainId = `effort-brain-${useId()}`

const dragging = ref(false)
const position = ref(clampIndex(props.modelValue))
let pointerId: number | null = null
let startLevel = 0
let velocity = 0
let target = position.value
let frame = 0
let clock = 0
let galaxyEnteredAt = -100
const trackObservers: ResizeObserver[] = []

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)")

const level = computed(() => clampIndex(position.value))
const active = computed(() => tiers.value[level.value])
/** 只有 Ultra 档才进入 Galaxy 形态：像素轨道、发光、射线粒子、卡片震动 */
const isGalaxy = computed(() => active.value?.name === "Ultra")
const fillPercent = computed(() => (maxIndex.value ? (position.value / maxIndex.value) * 100 : 0))
/** 轨道上各档刻度的位置（0~100） */
const tickPositions = computed(() =>
  props.options.map((_, index) => (maxIndex.value ? (index / maxIndex.value) * 100 : 0)),
)

/** 脑沟按相对进度逐层浮现：支沟 → 细褶 → 更细褶 → 极细褶 */
const foldReveal = computed(() => {
  const scaled = maxIndex.value ? (position.value / maxIndex.value) * 5 : 0
  return [1, 2, 3, 4, 5].map((tier) => {
    const amount = Math.max(0, Math.min(1, (scaled - tier + 0.85) / 0.7))
    return amount * amount * (3 - 2 * amount)
  })
})

const particleColors = ["#80d5d8", "#dc8cd5", "#b3a3e8", "#7061b5", "#f4c1eb", "#6656a0"]
const hash = (value: number) => {
  const result = Math.sin(value * 127.1 + 311.7) * 43758.5453
  return result - Math.floor(result)
}

function drawPixels() {
  const canvas = trackCanvas.value
  if (!canvas) return
  const context = canvas.getContext("2d")
  if (!context) return
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (!width || !height) return
  const ratio = window.devicePixelRatio || 1
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, width, height)
  if (!isGalaxy.value) return

  const columns = Math.ceil(width / 8)
  const rows = Math.ceil(height / 8)
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const seed = hash(row * 97 + column)
      const wave = 0.5 + 0.5 * Math.sin(clock * (2 + seed * 3) + (row * columns + column) * 1.618)
      const density = 0.14 + 0.78 * Math.pow(column / Math.max(1, columns - 1), 1.6)
      if (seed > density + 0.16 * Math.sin(clock * 1.8 + column * 0.2)) continue
      context.globalAlpha = (0.18 + 0.72 * wave) * (0.22 + 0.78 * (column / Math.max(1, columns - 1)))
      context.fillStyle = particleColors[Math.floor(hash(row * columns + column + 211) * particleColors.length)]
      const size = seed > 0.74 ? 5.6 : 5
      context.beginPath()
      context.roundRect(column * 8 + 1, row * 8 + 0.5, size, size, 1.3)
      context.fill()
    }
  }
  context.globalAlpha = 1
}

function drawParticles() {
  const canvas = particleCanvas.value
  if (!canvas) return
  const context = canvas.getContext("2d")
  if (!context) return
  const size = canvas.clientWidth || 240
  const ratio = window.devicePixelRatio || 1
  if (canvas.width !== Math.round(size * ratio) || canvas.height !== Math.round(size * ratio)) {
    canvas.width = Math.round(size * ratio)
    canvas.height = Math.round(size * ratio)
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, size, size)
  if (!isGalaxy.value) return

  const age = Math.max(0, clock - galaxyEnteredAt)
  const burst = Math.exp(-age * 5)
  const center = size / 2
  for (let ray = 0; ray < 26; ray += 1) {
    const angle = ray * 2.399963
    const seed = hash(ray + 94)
    const speed = 15 + seed * 24
    for (let dot = 0; dot < 7; dot += 1) {
      const radius = 27 + ((dot * 13 + clock * speed + seed * 40) % 87) + burst * dot * 3
      const fade = Math.pow(1 - Math.max(0, Math.min(1, (radius - 27) / 110)), 1.6)
      const pulse = 0.45 + 0.55 * Math.sin(clock * 4 + ray + dot) ** 2
      context.globalAlpha = fade * pulse * (0.4 + burst * 0.35)
      context.fillStyle = particleColors[(ray + dot) % particleColors.length]
      context.fillRect(
        center + Math.cos(angle) * radius,
        center + Math.sin(angle) * radius,
        seed > 0.65 ? 3 : 2,
        2,
      )
    }
  }
  context.globalAlpha = 1
}

function settle() {
  position.value = target
  velocity = 0
  drawPixels()
  drawParticles()
}

function tick() {
  frame = 0
  const delta = 1 / 60
  clock += delta
  let moving = false
  for (let step = 0; step < 3; step += 1) {
    velocity += ((target - position.value) * 420 - velocity * 32) * (delta / 3)
    position.value += velocity * (delta / 3)
    if (Math.abs(target - position.value) > 0.0015 || Math.abs(velocity) > 0.02) moving = true
  }
  if (!moving) {
    position.value = target
    velocity = 0
  }
  drawPixels()
  drawParticles()
  if (moving || dragging.value || isGalaxy.value) frame = requestAnimationFrame(tick)
}

function wake() {
  if (reduceMotion.matches) {
    settle()
    return
  }
  if (!frame) frame = requestAnimationFrame(tick)
}

watch(
  () => props.modelValue,
  (value) => {
    if (dragging.value) return
    target = clampIndex(value)
    wake()
  },
)

watch(isGalaxy, (galaxy) => {
  if (galaxy) galaxyEnteredAt = clock
  wake()
})

watch(level, (value) => {
  if (dragging.value) emit("update:modelValue", value)
})

onMounted(() => {
  target = clampIndex(props.modelValue)
  position.value = target
  wake()
  const track = trackElement.value
  if (!track) return
  const applyWidth = () => {
    control.value?.style.setProperty("--track-w", `${track.clientWidth}px`)
  }
  applyWidth()
  const observer = new ResizeObserver(applyWidth)
  observer.observe(track)
  trackObservers.push(observer)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  frame = 0
  trackObservers.forEach((observer) => observer.disconnect())
  trackObservers.length = 0
})

function pointerLevel(event: PointerEvent) {
  const range = control.value?.querySelector<HTMLElement>(".effort-range")
  if (!range || !maxIndex.value) return level.value
  const bounds = range.getBoundingClientRect()
  const inset = 18
  const travel = Math.max(1, bounds.width - inset * 2)
  const offset = Math.max(0, Math.min(travel, event.clientX - bounds.left - inset))
  return (offset / travel) * maxIndex.value
}

function onPointerDown(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || pointerId !== null) return
  event.preventDefault()
  control.value?.focus()
  pointerId = event.pointerId
  startLevel = level.value
  dragging.value = true
  control.value?.setPointerCapture(event.pointerId)
  target = pointerLevel(event)
  wake()
}

function onPointerMove(event: PointerEvent) {
  if (event.pointerId !== pointerId) return
  target = pointerLevel(event)
  wake()
}

function release(event: PointerEvent, cancelled = false) {
  if (event.pointerId !== pointerId) return
  pointerId = null
  dragging.value = false
  const next = cancelled ? startLevel : clampIndex(target)
  target = next
  emit("update:modelValue", next)
  emit("change", next)
  wake()
  if (control.value?.hasPointerCapture(event.pointerId)) control.value.releasePointerCapture(event.pointerId)
}

function onKeydown(event: KeyboardEvent) {
  if (props.disabled || !maxIndex.value) return
  let next = level.value
  if (event.key === "ArrowRight" || event.key === "ArrowUp") next += 1
  else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next -= 1
  else if (event.key === "Home") next = 0
  else if (event.key === "End") next = maxIndex.value
  else if (event.key === "PageUp") next += 2
  else if (event.key === "PageDown") next -= 2
  else return
  event.preventDefault()
  event.stopPropagation()
  const clamped = clampIndex(next)
  target = clamped
  position.value = clamped
  velocity = 0
  emit("update:modelValue", clamped)
  emit("change", clamped)
}
</script>

<template>
  <div class="reasoning-effort-slider" :class="{ 'is-galaxy': isGalaxy, 'is-dragging': dragging }">
    <div class="effort-heading">
      <span class="effort-caption">思考强度</span>
      <strong :key="active?.name" class="effort-level">{{ active?.name }}</strong>
    </div>
    <p class="effort-description">{{ active?.description }}</p>

    <div class="effort-ends" aria-hidden="true"><span>更快</span><span>更深入</span></div>

    <div
      ref="control"
      class="effort-control"
      role="slider"
      tabindex="0"
      aria-label="思考强度"
      aria-orientation="horizontal"
      aria-valuemin="0"
      :aria-valuemax="maxIndex"
      :aria-valuenow="level"
      :aria-valuetext="active ? `${active.name}：${active.description}` : ''"
      :aria-disabled="disabled"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="release($event)"
      @pointercancel="release($event, true)"
      @lostpointercapture="release($event, true)"
      @keydown="onKeydown"
    >
      <div class="effort-range">
        <div ref="trackElement" class="effort-track" aria-hidden="true">
          <div
            class="effort-fill"
            :style="{ '--fill-pct': fillPercent }"
          />
          <canvas ref="trackCanvas" class="effort-pixels" />
        </div>
        <span
          v-for="(left, index) in tickPositions"
          :key="index"
          class="effort-tick"
          :style="{ left: `calc(18px + (var(--track-w, 100%) - 36px) * ${left / 100})` }"
          aria-hidden="true"
        />
        <div class="effort-thumb" :style="{ '--thumb-pos': fillPercent }" aria-hidden="true">
          <svg class="effort-brain" viewBox="0 0 64 64">
            <defs>
              <g :id="brainId">
                <path
                  class="brain-shell"
                  d="M30 14C30 5 20 4 16 12C9 11 5 20 9 26C2 30 3 39 10 43C6 50 11 59 19 57C24 63 30 58 30 52Z"
                />
                <path class="brain-fold" d="M30 27Q28 35 22 35M10 43Q15 44 17 48M16 12Q13 17 16 20" />
                <g
                  v-for="(reveal, index) in foldReveal"
                  :key="index"
                  class="brain-fold-layer"
                  :style="{ opacity: reveal, '--fold-hidden': 1 - reveal }"
                >
                  <path
                    v-if="index === 0"
                    class="brain-fold brain-fold--detail"
                    pathLength="1"
                    d="M29 25Q28 21 24 21C20 21 18 17 21 14"
                  />
                  <path
                    v-else-if="index === 1"
                    class="brain-fold brain-fold--detail"
                    pathLength="1"
                    d="M28 42C23 39 19 41 20 45Q21 48 25 47"
                  />
                  <path
                    v-else-if="index === 2"
                    class="brain-fold brain-fold--detail"
                    pathLength="1"
                    d="M12 28C15 25 19 26 20 29Q21 33 17 34"
                  />
                  <g v-else-if="index === 3">
                    <path class="brain-fold brain-fold--detail" pathLength="1" d="M21 21Q18 19 15 22" />
                    <path class="brain-fold brain-fold--detail" pathLength="1" d="M20 53Q24 55 27 51" />
                  </g>
                  <g v-else>
                    <path class="brain-fold brain-fold--detail" pathLength="1" d="M10 36Q13 34 16 37" />
                    <path class="brain-fold brain-fold--detail" pathLength="1" d="M24 35Q27 37 25 40" />
                  </g>
                </g>
              </g>
            </defs>
            <use :href="`#${brainId}`" />
            <use :href="`#${brainId}`" transform="translate(64 0) scale(-1 1)" />
          </svg>
          <canvas ref="particleCanvas" class="effort-particles" />
        </div>
      </div>
    </div>

  </div>
</template>

<style scoped>
.reasoning-effort-slider {
  --brain-fill: #ff92ce;
  --brain-edge: #650e3c;
  --track-color: #232430;
  width: 100%;
  padding: 14px 16px 12px;
  color: var(--text);
  user-select: none;
}

.reasoning-effort-slider.is-galaxy {
  --brain-fill: #aa96f5;
  --brain-edge: #381089;
  /* 进入 Galaxy 时卡片短促震动一次 */
  animation: galaxy-burst 240ms var(--ease) 1;
}

.effort-heading {
  display: flex;
  align-items: baseline;
  gap: 12px;
  font-size: var(--fs-title);
  line-height: 1.4;
}

.effort-caption {
  color: var(--text-dim);
}

.effort-level {
  color: var(--brain-fill);
  font-weight: 600;
  transition: color var(--dur-2) var(--ease);
  animation: effort-label-in 220ms var(--ease) both;
}

.effort-description {
  margin: 4px 0 16px;
  min-height: 20px;
  color: var(--text-faint);
  font-size: var(--fs-caption);
}

.effort-ends {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-faint);
  font-size: var(--fs-micro);
}

.effort-control {
  height: 74px;
  outline: none;
  cursor: grab;
  touch-action: none;
}

.effort-control.is-dragging {
  cursor: grabbing;
}

.effort-control:focus-visible {
  border-radius: var(--r-md);
  box-shadow: var(--focus-ring);
}

.effort-range {
  position: relative;
  height: 100%;
}

.effort-track {
  position: absolute;
  top: 22px;
  left: 0;
  right: 0;
  height: 34px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--border-strong) 70%, transparent);
  border-radius: 10px;
  background: var(--track-color);
}

.effort-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 16px;
  width: calc(2px + (var(--track-w, 100%) - 36px) * var(--fill-pct) / 100);
  border-radius: inherit;
  /* 渐变锚定在整条轨道上：填充变长时右端自然走到更亮的紫 */
  background-image: linear-gradient(
    90deg,
    #3a2530 0%,
    #56394c 26%,
    #7d4970 52%,
    #a15992 78%,
    #b95fa4 100%
  );
  background-size: calc(var(--track-w, 100%) - 16px) 100%;
  background-position: left center;
  background-repeat: no-repeat;
}

.is-galaxy .effort-fill {
  opacity: 0;
}

.effort-pixels {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  pointer-events: none;
  transition: opacity 260ms var(--ease);
}

.is-galaxy .effort-pixels {
  opacity: 1;
  /* 参考稿里 Galaxy 轨道换成深紫底，再由像素点铺满 */
  background: linear-gradient(90deg, #10091d, #25123f);
}

.effort-tick {
  position: absolute;
  top: 39px;
  width: 5px;
  height: 5px;
  margin-left: -2.5px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.32);
  transform: translateY(-50%);
}

.effort-thumb {
  position: absolute;
  z-index: 3;
  top: 39px;
  left: calc(18px + (var(--track-w, 100%) - 36px) * var(--thumb-pos) / 100);
  width: 48px;
  height: 48px;
  margin: -24px 0 0 -24px;
  pointer-events: none;
  filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.45));
  transition: filter var(--dur-3) var(--ease);
}

.is-galaxy .effort-thumb {
  animation: galaxy-brain-glow 1.6s var(--ease) infinite alternate;
  filter: drop-shadow(0 0 6px #8351ff) drop-shadow(0 0 14px rgba(117, 67, 252, 0.5));
}

.effort-brain {
  display: block;
  width: 48px;
  height: 48px;
  overflow: visible;
}

.brain-shell {
  fill: var(--brain-fill);
  stroke: var(--brain-edge);
  stroke-width: 5;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition:
    fill var(--dur-3) var(--ease),
    stroke var(--dur-3) var(--ease);
}

.brain-fold {
  fill: none;
  stroke: var(--brain-edge);
  stroke-width: 4.2;
  stroke-linecap: round;
}

.brain-fold-layer {
  transition: opacity 160ms var(--ease);
}

.brain-fold--detail {
  stroke-width: 2.4;
  stroke-dasharray: 1;
  stroke-dashoffset: var(--fold-hidden);
  transition: stroke-dashoffset 180ms var(--ease);
}

.effort-particles {
  position: absolute;
  z-index: -1;
  left: 50%;
  top: 50%;
  width: 240px;
  height: 240px;
  transform: translate(-50%, -50%);
  opacity: 0;
  pointer-events: none;
  transition: opacity 200ms var(--ease);
}

.is-galaxy .effort-particles {
  opacity: 1;
}

@keyframes effort-label-in {
  from {
    opacity: 0;
    filter: blur(4px);
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    filter: blur(0);
    transform: none;
  }
}

@keyframes galaxy-brain-glow {
  from {
    transform: scale(1.02);
  }
  to {
    transform: scale(1.14);
  }
}

@keyframes galaxy-burst {
  0% {
    transform: translate(0, 0);
  }
  30% {
    transform: translate(-2px, 1px);
  }
  60% {
    transform: translate(2px, -1px);
  }
  100% {
    transform: translate(0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .effort-level,
  .effort-particles,
  .effort-pixels,
  .brain-fold-layer,
  .brain-fold--detail {
    animation: none !important;
    transition: none !important;
  }

  .reasoning-effort-slider.is-galaxy {
    animation: none !important;
  }
}
</style>
