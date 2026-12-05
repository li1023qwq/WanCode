<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Icon from './Icon.vue'
import MarkdownView from './MarkdownView.vue'

const props = defineProps<{
  kind: 'user' | 'assistant' | 'thinking' | 'tool'
  text?: string
  toolName?: string
  toolState?: 'pending' | 'running' | 'done' | 'failed'
  /** 这一段开始的时刻（毫秒）：思考时长从这儿起算 */
  startedAt?: number
  /** 这一段结束的时刻；思考还在跑时没有 */
  endedAt?: number
  /** 此刻还在思考 */
  running?: boolean
  /** 实时状态行：模型此刻在干什么 */
  liveStatus?: string
}>()

const roleLabel = { user: '用户', assistant: '助手', thinking: '思考', tool: '' }
const stateLabel = { pending: '等待', running: '运行中', done: '完成', failed: '失败' }
const avatarIcon = { user: 'user', assistant: 'spark', thinking: 'think', tool: 'tool' }

// 思考过程默认收起：内容通常很长，不打断主对话节奏
const thinkingOpen = ref(false)

// 思考时长：一分钟以内报秒，超过报分秒（跟 Electron 版一个说法）
function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}分${String(seconds % 60).padStart(2, '0')}秒`
}

// 还在思考时时长要一秒一秒地长：用一个心跳顶着
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined

function startClock() {
  if (timer) return
  timer = setInterval(() => {
    now.value = Date.now()
  }, 1000)
}

function stopClock() {
  if (!timer) return
  clearInterval(timer)
  timer = undefined
}

watch(
  () => props.running,
  (running) => {
    if (running) startClock()
    else stopClock()
  },
  { immediate: true },
)

onBeforeUnmount(stopClock)

/** 思考时长：结束之后定格，还在跑就跟着心跳长 */
const duration = computed(() => {
  const start = props.startedAt
  if (start === undefined) return ''
  const end = props.endedAt ?? now.value
  return formatDuration(end - start)
})

/** 思考中 / 已思考 */
const thinkTitle = computed(() => (props.running ? '思考中' : '已思考'))
</script>

<template>
  <article class="msg" :class="kind">
    <!-- 用户消息：右对齐的实色气泡，无头像，贴近主流聊天应用 -->
    <div v-if="kind === 'user'" class="user-row">
      <div class="bubble"><MarkdownView v-if="text" :text="text" /></div>
    </div>

    <!-- 其余角色：左侧头像 + 内容列 -->
    <template v-else>
      <div class="avatar">
        <Icon :name="avatarIcon[kind]" />
      </div>
      <div class="body">
        <div class="role">
          <button
            v-if="kind === 'thinking'"
            class="toggle"
            type="button"
            :class="{ running }"
            :aria-expanded="thinkingOpen"
            :aria-label="thinkingOpen ? '收起思考过程' : '展开思考过程'"
            @click="thinkingOpen = !thinkingOpen"
          >
            <Icon name="chevron" :class="{ open: thinkingOpen }" />
            <span v-if="running" class="pulse" aria-hidden="true" />
            <span class="think-title">{{ thinkTitle }}</span>
            <span v-if="duration" class="think-duration">{{ duration }}</span>
            <span class="toggle-hint">{{ thinkingOpen ? '收起' : '展开' }}</span>
          </button>
          <template v-else>{{ toolName || roleLabel[kind] }}</template>
        </div>

        <template v-if="kind === 'thinking'">
          <!-- 实时状态：模型还在跑时顶一行，让人知道它此刻在干什么 -->
          <p v-if="liveStatus" class="live-status">{{ liveStatus }}</p>
          <p v-if="!thinkingOpen && text" class="preview">{{ text }}</p>
          <div v-if="thinkingOpen" class="thinking-body">
            <MarkdownView v-if="text" :text="text" />
          </div>
        </template>

        <template v-else-if="kind === 'tool'">
          <pre v-if="text" class="output">{{ text }}</pre>
          <span class="pill" :class="toolState">
            <i v-if="toolState === 'running'" class="pulse" />
            {{ stateLabel[toolState ?? 'done'] }}
          </span>
        </template>

        <MarkdownView v-else-if="text" :text="text" />
      </div>
    </template>
  </article>
</template>

<style scoped>
.msg {
  display: flex;
  gap: 14px;
}
.user-row {
  display: flex;
  justify-content: flex-end;
  width: 100%;
}
.bubble {
  max-width: 78%;
  padding: 10px 14px;
  background: var(--accent);
  color: #fff;
  border-radius: 16px;
  border-bottom-right-radius: 6px;
  font-size: 13.5px;
  line-height: 1.6;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  animation: rise-in 220ms ease-out;
}
/* 气泡里的 markdown 是纯文本时也要顺色 */
.bubble :deep(p) { margin: 0; }
.bubble :deep(a) { color: #fff; text-decoration: underline; }
.bubble :deep(code) {
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.18);
}

.avatar {
  width: 30px;
  height: 30px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  background: var(--inset);
  color: var(--text-2);
  border: 1px solid var(--stroke);
  margin-top: 2px;
}
.msg.thinking .avatar {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: transparent;
}
.body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 2px;
}
.role {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--text-3);
}
.toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--text-3);
  cursor: pointer;
}
.toggle:hover { color: var(--text-2); }
.toggle :deep(svg) {
  transition: transform 140ms ease;
}
.toggle :deep(svg.open) {
  transform: rotate(90deg);
}
/* 思考标题：还在跑就用强调色，一眼看出模型没停 */
.think-title {
  font-weight: 600;
}
.toggle.running .think-title,
.toggle .pulse {
  color: var(--accent);
}
.toggle .pulse {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1.4s ease-in-out infinite;
}
/* 时长：等宽数字，跳动时不抖 */
.think-duration {
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  color: var(--text-3);
}
/* 展开/收起的提示 */
.toggle-hint {
  font-weight: 500;
  color: var(--text-3);
  opacity: 0.7;
}
/* 实时状态：模型正在干什么 */
.live-status {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-3);
  white-space: pre-wrap;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.thinking-body {
  border-left: 2px solid var(--stroke-strong);
  padding-left: 10px;
  color: var(--text-2);
}
.output {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--inset);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 320px;
  overflow: auto;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  padding: 4px 10px;
  border-radius: 100px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--stroke);
  color: var(--text-2);
}
.pill.running {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
}
.pill.failed {
  border-color: var(--danger);
  color: var(--danger);
}
.pulse {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1.4s ease-in-out infinite;
}
@keyframes pulse {
  50% { opacity: 0.3; }
}
@keyframes rise-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
</style>
