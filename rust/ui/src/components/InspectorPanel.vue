<script setup lang="ts">
// 右侧信息面板：当前会话的详情（Electron 那边没有这一栏，是 Rust 侧多出来的）
import { computed, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { useEngine } from '../composables/engine'
import { useModels } from '../composables/models'
import { formatCost, formatTokens, useSession } from '../composables/session'
import Icon from './Icon.vue'

const { sessionId, phase, messages, current } = useEngine()
const { currentLabel, currentAgent } = useModels()
const { currentPreset, usedTokens, contextLimit, contextPercent, cost } = useSession()

const phaseText = computed(
  () =>
    ({ idle: '未启动', starting: '连接中', ready: '已连接', error: '错误' })[phase.value] ??
    '—',
)

/** 当前会话的目录：会话没开就没有。 */
const directory = computed(() => current()?.location?.directory ?? '')

/** 上下文那一行的文案：知道上限就报百分比，不知道就报已用 token。 */
const contextText = computed(() =>
  contextLimit.value ? `${contextPercent.value}%` : formatTokens(usedTokens.value),
)
const contextTitle = computed(() =>
  contextLimit.value
    ? `上下文 ${formatTokens(usedTokens.value)} / ${formatTokens(contextLimit.value)}`
    : `已用 ${formatTokens(usedTokens.value)} token`,
)

/** 面板里的一行：一个名字、一个值，值可以带个悬停提示。 */
interface Row {
  label: string
  value: string
  title?: string
}

const statusRows = computed<Row[]>(() => [
  { label: '引擎', value: phaseText.value },
  { label: '消息数', value: String(messages.value.length) },
  {
    label: '会话 ID',
    value: sessionId.value ? sessionId.value.slice(-8) : '—',
    title: sessionId.value ?? '',
  },
])

const sessionRows = computed<Row[]>(() => {
  const s = current()
  if (!s) return []
  return [
    { label: '模型', value: currentLabel.value || '—' },
    { label: 'Agent', value: currentAgent.value || '—' },
    { label: '权限', value: currentPreset.value.label, title: currentPreset.value.note },
    { label: '上下文', value: contextText.value, title: contextTitle.value },
    { label: '花费', value: cost.value ? formatCost(cost.value) : '—' },
  ]
})

/** 复制目录路径 / 在资源管理器里打开。 */
const copied = ref('')

async function copyDirectory() {
  if (!directory.value) return
  try {
    await invoke('write_clipboard_text', { text: directory.value })
    copied.value = 'copied'
    window.setTimeout(() => (copied.value = ''), 2000)
  } catch {
    copied.value = ''
  }
}

async function openDirectory() {
  if (!directory.value) return
  try {
    await invoke('open_folder', { path: directory.value })
  } catch {
    /* 打不开就算了，不打扰用户 */
  }
}
</script>

<template>
  <aside class="inspector">
    <div class="group-label">状态</div>
    <div class="card">
      <div v-for="s in statusRows" :key="s.label" class="row">
        <span class="k">{{ s.label }}</span>
        <span class="v" :title="s.title ?? s.value">{{ s.value }}</span>
      </div>
    </div>

    <template v-if="sessionRows.length">
      <div class="group-label">当前会话</div>
      <div class="card">
        <template v-for="s in sessionRows" :key="s.label">
          <div class="row">
            <span class="k">{{ s.label }}</span>
            <span class="v" :title="s.title ?? s.value">{{ s.value }}</span>
          </div>
          <!-- 上下文占比的细条：紧跟在「上下文」那一行下面 -->
          <div v-if="s.label === '上下文' && contextLimit" class="meter" :title="contextTitle">
            <div class="meter-fill" :style="{ width: `${contextPercent}%` }" />
          </div>
        </template>
      </div>

      <div class="group-label">工作目录</div>
      <div class="card">
        <p class="path" :title="directory">{{ directory }}</p>
        <div class="actions">
          <button class="mini" :disabled="copied === 'copied'" @click="copyDirectory">
            <Icon name="copy" :size="12" />
            {{ copied === 'copied' ? '已复制' : '复制路径' }}
          </button>
          <button class="mini" @click="openDirectory">
            <Icon name="folder-open" :size="12" />
            打开目录
          </button>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="group-label">当前会话</div>
      <div class="card">
        <p class="hint">
          <Icon name="spark" :size="12" />
          还没有打开会话。开了之后这里会显示模型、权限、上下文占用这些。
        </p>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.inspector {
  width: 220px;
  display: flex;
  flex-direction: column;
  padding: 8px 16px 16px;
  gap: 4px;
  flex-shrink: 0;
  overflow-y: auto;
}
.group-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  margin: 12px 0 4px;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: var(--radius-card);
  background: var(--card);
  border: 1px solid var(--stroke);
}
.row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.k { color: var(--text-3); }
.v {
  color: var(--text-1);
  font-weight: 600;
  max-width: 120px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meter {
  height: 3px;
  border-radius: 999px;
  background: var(--inset);
  overflow: hidden;
}
.meter-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent);
  transition: width 0.2s ease;
}
.path {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-2);
  word-break: break-all;
}
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.mini {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  font-size: 11px;
  border-radius: var(--radius-card);
  border: 1px solid var(--stroke);
  background: transparent;
  color: var(--text-2);
  cursor: pointer;
}
.mini:hover:not(:disabled) {
  background: var(--inset);
  color: var(--text-1);
}
.mini:disabled { opacity: 0.5; cursor: default; }
.hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  margin: 0;
}
</style>
