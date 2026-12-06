<script setup lang="ts">
// 思考强度滑块：三档（简单 / 中度 / 深度）。
//
// 外形照 leibox 原版的 deep agent composer：药丸形轨道 + 白色圆钮，
// 每一档下面写名字，选中的那档用强调色。
// 颜色全部走主题 token，白色 / 深色主题自动跟随。
// 支持拖动、点击轨道、方向键、Home/End；也能直接点下面的档位名。
import { computed, ref } from 'vue'
import type { StrengthLevel } from '../composables/effort'

const props = defineProps<{
  levels: StrengthLevel[]
  /** 当前档位下标 */
  modelValue: number
}>()

const emit = defineEmits<{ 'update:modelValue': [value: number] }>()

const track = ref<HTMLElement | null>(null)
const dragging = ref(false)

/** 只有一档时没有可滑的范围，直接显示那一档。 */
const single = computed(() => props.levels.length <= 1)

/** 当前档位（越界时兜到中间）。 */
const index = computed(() => {
  if (!props.levels.length) return -1
  return Math.min(Math.max(props.modelValue, 0), props.levels.length - 1)
})

/** 滑块位置：0-1。 */
const ratio = computed(() => {
  if (single.value || index.value < 0) return 0
  return index.value / (props.levels.length - 1)
})

/** 末档在 1，档数少时也按同样公式算位置。 */
function ratioAt(i: number): number {
  if (props.levels.length <= 1) return 0
  return i / (props.levels.length - 1)
}

/**
 * 填充裁到圆钮右边。
 *
 * 轨道两端各留 3px 给圆钮（圆钮 26px，比 32px 的行程短），
 * 所以填充右边界是 (100% - 32px) * (1 - 比例)。
 */
const fillStyle = computed(() => ({
  clipPath: `inset(0 calc((100% - 32px) * ${1 - ratio.value}) 0 0 round 999px)`,
}))

/** 圆钮位置：3px + (轨道宽 - 32px) * 比例。 */
const thumbStyle = computed(() => ({
  left: `calc(3px + (100% - 32px) * ${ratio.value})`,
}))

/** 档位小圆点：位置跟圆钮一致，滑到哪档就压住哪个点。 */
function dotStyle(i: number): { left: string } {
  return { left: `calc(3px + (100% - 32px) * ${ratioAt(i)})` }
}

const current = computed(() => (index.value >= 0 ? props.levels[index.value] : null))

function pick(next: number) {
  if (next < 0 || next >= props.levels.length) return
  if (next === props.modelValue) return
  emit('update:modelValue', next)
}

/** 按轨道上的横坐标换算成档位下标。 */
function pickFromPointer(event: PointerEvent) {
  const el = track.value
  if (!el || single.value) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const offset = Math.min(Math.max(event.clientX - rect.left, 0), rect.width)
  const next = Math.round((offset / rect.width) * (props.levels.length - 1))
  pick(next)
}

function onPointerDown(event: PointerEvent) {
  if (single.value) return
  dragging.value = true
  pickFromPointer(event)
  try {
    track.value?.setPointerCapture(event.pointerId)
  } catch {
    // 拿不到指针捕获就靠下面的 pointermove 兜着
  }
  event.preventDefault()
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value) return
  pickFromPointer(event)
}

function onPointerUp(event: PointerEvent) {
  if (!dragging.value) return
  dragging.value = false
  try {
    if (track.value?.hasPointerCapture(event.pointerId)) {
      track.value.releasePointerCapture(event.pointerId)
    }
  } catch {
    // 没捕获到就不用还了
  }
}

function onKeydown(event: KeyboardEvent) {
  if (single.value || index.value < 0) return
  let next = index.value
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      next = index.value - 1
      break
    case 'ArrowRight':
    case 'ArrowUp':
      next = index.value + 1
      break
    case 'Home':
      next = 0
      break
    case 'End':
      next = props.levels.length - 1
      break
    default:
      return
  }
  event.preventDefault()
  pick(next)
}
</script>

<template>
  <div class="strength">
    <!-- 轨道 -->
    <div
      v-if="!single"
      ref="track"
      class="track"
      role="slider"
      tabindex="0"
      :data-dragging="dragging || undefined"
      :aria-valuemin="1"
      :aria-valuemax="levels.length"
      :aria-valuenow="index + 1"
      :aria-valuetext="current?.label"
      :aria-label="`思考强度：${current?.label}`"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @keydown="onKeydown"
    >
      <span class="fill" :style="fillStyle" aria-hidden="true" />
      <span class="dots" aria-hidden="true">
        <span
          v-for="(level, i) in levels"
          :key="level.key"
          class="dot"
          :style="dotStyle(i)"
        />
      </span>
      <span class="thumb" :style="thumbStyle" aria-hidden="true" />
    </div>

    <!-- 档位名 -->
    <div class="levels" :class="{ single }">
      <button
        v-for="(level, i) in levels"
        :key="level.key"
        class="level"
        :class="{ on: i === index }"
        :aria-pressed="i === index"
        :title="level.description"
        @click="pick(i)"
      >
        {{ level.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.strength {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* 药丸轨道 */
.track {
  position: relative;
  height: 30px;
  border-radius: 999px;
  background: var(--inset);
  cursor: var(--cursor-pointer);
  touch-action: none;
}
.fill {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--accent) 65%, transparent),
    var(--accent)
  );
  pointer-events: none;
}
.dots {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.dot {
  position: absolute;
  top: 50%;
  width: 4px;
  height: 4px;
  margin: -2px 0 0 -2px;
  border-radius: 50%;
  background: var(--stroke-strong);
}
.thumb {
  position: absolute;
  top: 2px;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--card);
  border: 1px solid var(--stroke-strong);
  box-shadow: 0 1px 3px rgb(0 0 0 / 18%);
  pointer-events: none;
  transition: left 140ms ease;
}
.track[data-dragging] .thumb {
  transition: none;
  box-shadow: 0 2px 5px rgb(0 0 0 / 22%);
}
.track:focus-visible {
  outline: none;
}
.track:focus-visible .thumb {
  box-shadow: 0 0 0 3px var(--accent-soft);
}

/* 档位名：简单 / 中度 / 深度 */
.levels {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
}
.levels.single {
  display: flex;
}
.level {
  padding: 3px 2px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-3);
  font-family: inherit;
  font-size: 11px;
  cursor: var(--cursor-default);
  transition: color 120ms ease;
}
.levels:not(.single) .level:first-child {
  justify-self: start;
}
.levels:not(.single) .level:last-child {
  justify-self: end;
}
.level:hover {
  color: var(--text-2);
}
.level.on {
  color: var(--accent);
  font-weight: 600;
}
</style>
