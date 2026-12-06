<script setup lang="ts">
// 工具调用卡片：折叠成一行摘要，点开看输出 —— 不打断对话流
import { computed, ref } from 'vue'
import Icon from './Icon.vue'

const props = defineProps<{
  toolName?: string
  toolSummary?: string
  text?: string
  toolState?: 'pending' | 'running' | 'done' | 'failed'
  /** 工具调用入参的 JSON 对象 */
  toolInput?: Record<string, unknown> | string
}>()

const stateIcon = { pending: 'clock', running: 'loader', done: 'check', failed: 'close' }

/** 有输出或入参才值得展开；纯等待中的调用折叠即可 */
const expandable = computed(() => Boolean(props.text) || Boolean(props.toolInput))
const open = ref(false)

/** 入参的展示形式：对象美化缩进，字符串原样 */
const inputDisplay = computed(() => {
  const v = props.toolInput
  if (!v) return null
  if (typeof v === 'string') return v.trim()
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
})
</script>

<template>
  <article class="tool" :class="toolState">
    <button
      class="head"
      type="button"
      :disabled="!expandable"
      :aria-expanded="expandable ? open : undefined"
      @click="open = !open"
    >
      <Icon v-if="toolState === 'running'" name="loader" class="spin" :size="14" />
      <Icon v-else :name="stateIcon[toolState ?? 'done']" class="state-icon" :size="14" />
      <span class="name">{{ toolName || '工具' }}</span>
      <span v-if="toolSummary" class="summary">{{ toolSummary }}</span>
      <Icon
        v-if="expandable"
        name="chevron"
        class="caret"
        :class="{ open }"
        :size="13"
      />
    </button>
    <pre v-if="open && text" class="output">{{ text }}</pre>
<pre v-if="open && inputDisplay" class="output input-section">{{ inputDisplay }}</pre>
  </article>
</template>

<style scoped>
.tool {
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  background: var(--card);
  overflow: hidden;
  transition: border-color 140ms ease;
}
.tool:hover { border-color: var(--stroke-strong); }
.tool.running { border-color: var(--accent); }
.tool.failed { border-color: var(--danger); }
.head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 9px 12px;
  font-family: inherit;
  text-align: left;
  cursor: var(--cursor-pointer);
  color: var(--text-2);
}
.head:disabled { cursor: var(--cursor-default); }
.head:not(:disabled):hover { background: var(--inset); }
.state-icon { color: var(--text-3); flex-shrink: 0; }
.tool.done .state-icon { color: var(--success); }
.tool.failed .state-icon { color: var(--danger); }
.tool.running .state-icon { color: var(--accent); }
.spin { animation: spin 1.1s linear infinite; color: var(--accent); }
.name {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-1);
  flex-shrink: 0;
}
.summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 11.5px;
  color: var(--text-3);
}
.caret {
  flex-shrink: 0;
  transform: rotate(90deg);
  opacity: 0.6;
  transition: transform 140ms ease;
}
.caret.open { transform: rotate(270deg); }
.output {
  margin: 0;
  padding: 10px 12px;
  border-top: 1px solid var(--stroke);
  background: var(--inset);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 320px;
  overflow: auto;
  animation: open-down 160ms ease-out;
}
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes open-down {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
</style>
