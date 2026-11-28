<script setup lang="ts">
// 真实执行记录：行来自 assistant 的 reasoning/tool 块，没有计时器生成的步骤，
// 粒子与“正在思考”旋转动画都不在这里出现。
import { computed } from "vue"
import type { ExecutionEntry } from "./execution"

const props = defineProps<{
  entries: ExecutionEntry[]
  running: boolean
  elapsedMs: number
  expanded: boolean
  showPending: boolean
}>()

const emit = defineEmits<{ "update:expanded": [value: boolean] }>()

function formatDuration(ms: number) {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`
}

const title = computed(() => (props.running ? "正在执行中" : "已执行"))
const count = computed(() => (props.entries.length > 99 ? "99+" : String(props.entries.length)))
</script>

<template>
  <section class="execution-log" :class="{ running, expanded }" :data-state="running ? 'executing' : 'executed'">
    <button
      type="button"
      class="exec-head"
      :aria-expanded="expanded"
      @click="emit('update:expanded', !expanded)"
    >
      <span class="exec-count" aria-hidden="true">{{ count }}</span>
      <span class="exec-title">{{ title }}</span>
      <span class="exec-duration">· {{ formatDuration(elapsedMs) }}</span>
      <span class="exec-chevron" :class="{ open: expanded }" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6">
          <path d="m4 6 4 4 4-4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
    </button>

    <div v-if="expanded" class="exec-body">
      <ol class="exec-list">
        <li
          v-for="entry in entries"
          :key="entry.key"
          class="exec-row"
          :data-status="entry.status"
          :data-kind="entry.kind"
        >
          <span class="exec-mark" aria-hidden="true">
            <svg v-if="entry.status === 'done'" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="m3.5 8.4 3 2.9 6-6.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <b v-else-if="entry.status === 'error'">!</b>
            <span v-else class="exec-ring" />
          </span>
          <span class="exec-label">{{ entry.label }}</span>
          <span v-if="entry.statusText" class="exec-state">{{ entry.statusText }}</span>
          <span v-if="entry.tool && ['shell', 'bash', 'exec'].includes(entry.tool)" class="exec-term" aria-hidden="true">&gt;_</span>
          <code v-if="entry.chip" class="exec-chip" :title="entry.detail">{{ entry.chip }}</code>
          <span v-else-if="entry.detail" class="exec-detail" :title="entry.detail">{{ entry.detail }}</span>
        </li>

        <li v-if="showPending" class="exec-row exec-pending">
          <span class="exec-mark exec-dots" aria-hidden="true"><i v-for="index in 9" :key="index" /></span>
          <span class="exec-pending-text">梳理思路中…</span>
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
.execution-log {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.exec-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  width: 100%;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.exec-head:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
  border-radius: var(--r-sm);
}

.exec-count {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--chat-bg);
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.execution-log.running .exec-count {
  border-color: var(--accent-line);
  color: var(--accent-fg);
}

.exec-title {
  color: var(--text-dim);
  font-size: var(--fs-ui);
  font-weight: 500;
}

.exec-duration {
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
}

.exec-chevron {
  display: grid;
  place-items: center;
  margin-left: auto;
  color: var(--text-faint);
}

.exec-chevron.open {
  transform: rotate(180deg);
}

.exec-head:hover .exec-title,
.exec-head:hover .exec-chevron {
  color: var(--text);
}

.exec-body {
  margin-top: 6px;
  margin-left: 11px;
  padding-left: 20px;
  border-left: 1px solid var(--border);
}

.exec-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.exec-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-height: 27px;
  padding: 2px 0;
  min-width: 0;
}

.exec-mark {
  position: absolute;
  left: -28px;
  top: 6px;
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--chat-bg);
  color: var(--text-faint);
}

.exec-row[data-status="done"] .exec-mark {
  border-color: rgba(var(--green-rgb), 0.34);
  color: var(--green);
}

.exec-row[data-status="running"] .exec-mark {
  border-color: var(--accent-line);
  color: var(--accent);
}

.exec-row[data-status="error"] .exec-mark {
  border-color: rgba(var(--red-rgb), 0.4);
  color: var(--red);
}

.exec-mark b {
  font-size: 9px;
  line-height: 1;
}

.exec-ring {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  border: 1px solid currentColor;
}

.exec-label {
  flex: 0 0 auto;
  color: var(--text-dim);
  font-size: var(--fs-ui);
  line-height: 20px;
}

.exec-row[data-status="done"] .exec-label {
  color: var(--text-faint);
}

.exec-row[data-status="running"] .exec-label {
  color: var(--text);
}

.exec-row[data-status="error"] .exec-label {
  color: var(--red-fg);
}

.exec-state {
  flex: 0 0 auto;
  color: var(--text-faint);
  font-size: var(--fs-micro);
}

.exec-row[data-status="running"] .exec-state {
  color: var(--accent-fg);
}

.exec-row[data-status="error"] .exec-state {
  color: var(--red-fg);
}

.exec-term {
  flex: 0 0 auto;
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(var(--red-rgb), 0.12);
  color: var(--red-fg);
  font-family: var(--mono);
  font-size: 9px;
  line-height: 14px;
  letter-spacing: -0.06em;
}

.exec-chip {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  padding: 1px 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-pill);
  background: var(--bg-elevated);
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.exec-detail {
  overflow: hidden;
  min-width: 0;
  color: var(--text-faint);
  font-size: var(--fs-caption);
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.exec-row[data-status="running"] .exec-detail {
  color: var(--text-dim);
}

.exec-pending {
  min-height: 26px;
}

.exec-dots {
  grid-template-columns: repeat(3, 2px);
  grid-template-rows: repeat(3, 2px);
  gap: 2px;
  border: 0;
  background: var(--chat-bg);
}

.exec-dots i {
  width: 2px;
  height: 2px;
  border-radius: 50%;
  background: var(--text-faint);
}

.exec-pending-text {
  color: var(--text-faint);
  font-size: var(--fs-caption);
}
</style>