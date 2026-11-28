<script setup lang="ts">
// 思考区：参考 DeepSeek / Claude / Codex 的做法，收成一行可折叠的标题。
// 展开后是模型真实的推理原文；工具调用由时间线里的工具卡片负责，这里不重复。
// 没有编出来的五阶段清单，也没有 5/5 之类的假进度。
import { computed } from "vue"
import MarkdownView from "./MarkdownView.vue"
import type { ThinkingActivity } from "./thinking"

const props = defineProps<{
  activities: ThinkingActivity[]
  expanded: boolean
  running: boolean
  elapsedMs: number
  reasoning?: string
}>()

const emit = defineEmits<{ "update:expanded": [value: boolean] }>()

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}分${String(seconds % 60).padStart(2, "0")}秒`
}

const duration = computed(() => formatDuration(props.elapsedMs))
const title = computed(() => (props.running ? "思考中" : "已思考"))
const hasReasoning = computed(() => Boolean(props.reasoning?.trim()))

// 推理原文已经在下面铺开时就不需要状态行；还没有推理时，用最近一次真实动作顶上，
// 让人知道模型正在干什么，而不是显示一个编出来的阶段名。
const liveStatus = computed(() => {
  if (!props.running || hasReasoning.value) return ""
  const activity = props.activities.at(-1)
  if (!activity) return "等待模型响应…"
  return activity.target ? `${activity.label} · ${activity.target}` : activity.label
})

function toggle() {
  emit("update:expanded", !props.expanded)
}
</script>

<template>
  <section
    class="thinking-process"
    :class="{ expanded, running }"
    :data-state="running ? 'thinking' : 'thought'"
  >
    <button
      type="button"
      class="tp-head"
      :aria-expanded="expanded"
      :title="expanded ? '收起思考过程' : '展开思考过程'"
      @click="toggle"
    >
      <span class="tp-glyph" aria-hidden="true">
        <svg
          v-if="running"
          class="tp-spinner"
          viewBox="0 0 16 16"
          width="13"
          height="13"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
        >
          <path d="M8 1.9a6.1 6.1 0 0 1 6.1 6.1" />
          <path d="M8 14.1A6.1 6.1 0 0 1 1.9 8" opacity=".28" />
        </svg>
        <svg
          v-else
          viewBox="0 0 16 16"
          width="13"
          height="13"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="m3.6 8.3 2.9 2.9 5.9-6.4" />
        </svg>
      </span>
      <span class="tp-title">{{ title }}</span>
      <span class="tp-time">{{ duration }}</span>
      <span class="tp-chevron" aria-hidden="true">
        <svg
          viewBox="0 0 16 16"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </span>
    </button>

    <div class="tp-body" :class="{ open: expanded }">
      <div class="tp-body-inner" :inert="!expanded">
        <p v-if="liveStatus" class="tp-status">{{ liveStatus }}</p>

        <div v-if="hasReasoning" class="tp-reasoning">
          <MarkdownView :text="reasoning ?? ''" />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.thinking-process {
  position: relative;
  flex: 0 0 auto;
}

/* 标题行只有一行小字，没有卡片也没有描边：Codex / Claude 收起时都是这个样子。 */
.tp-head {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  width: fit-content;
  margin-left: -4px;
  padding: 3px 4px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-faint);
  font: inherit;
  font-size: var(--fs-caption);
  cursor: pointer;
  transition: color var(--dur-1) var(--ease);
}

.tp-head:hover {
  color: var(--text-dim);
}

.tp-head:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.tp-glyph {
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  flex: none;
}

.tp-spinner {
  animation: tp-rotate 1.15s linear infinite;
}

@keyframes tp-rotate {
  to {
    transform: rotate(360deg);
  }
}

.thinking-process.running .tp-glyph {
  color: var(--accent);
}

.tp-title {
  font-weight: 550;
  color: var(--text-dim);
}

.tp-time {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
}

.tp-chevron {
  display: grid;
  place-items: center;
  opacity: 0.55;
  transition: transform var(--dur-2) var(--ease), opacity var(--dur-1) var(--ease);
}

.thinking-process.expanded .tp-chevron {
  transform: rotate(180deg);
}

.tp-head:hover .tp-chevron {
  opacity: 1;
}

/* 展开用 grid 行高过渡，收起时内容不留痕也不可聚焦。 */
.tp-body {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--dur-3) var(--ease);
}

.tp-body.open {
  grid-template-rows: 1fr;
}

.tp-body-inner {
  overflow: hidden;
  min-height: 0;
  /* 竖线与标题左侧的图标对齐，正文与"思考中"对齐，整块读下来是一列。 */
  margin-left: 0;
  padding-left: 20px;
  border-left: 1px solid var(--border);
  opacity: 0;
  transition: opacity var(--dur-2) var(--ease);
}

.tp-body.open .tp-body-inner {
  opacity: 1;
}

.tp-status {
  margin: 9px 0 2px;
  color: var(--text-faint);
  font-size: var(--fs-caption);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tp-reasoning {
  max-height: 340px;
  margin: 9px 0 2px;
  overflow-y: auto;
  color: var(--text-dim);
  font-size: var(--fs-ui);
  line-height: 1.75;
}

.tp-reasoning :deep(.markdown) {
  color: var(--text-dim);
  font-size: var(--fs-ui);
}

.tp-reasoning :deep(.markdown p) {
  margin-bottom: 6px;
}

.tp-reasoning :deep(.markdown ul),
.tp-reasoning :deep(.markdown ol) {
  margin-bottom: 6px;
  padding-left: var(--sp-4);
}

.tp-reasoning :deep(.markdown code:not(pre code)) {
  font-size: var(--fs-micro);
}

.tp-reasoning :deep(.markdown pre) {
  margin: 0 0 6px;
  padding: var(--sp-2);
}
</style>
