<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import CardMessage from './CardMessage.vue'
import ToolCallCard from './ToolCallCard.vue'
import PermissionPrompt from './PermissionPrompt.vue'
import ErrorBanner from './ErrorBanner.vue'
import { useEngine } from '../composables/engine'
import { useJobs } from '../composables/jobs'
import { toolLabel, toolTarget } from '../composables/tool-labels'

const { messages, pendingPermission, busy } = useEngine()
const { imageGenerating } = useJobs()
const scroller = ref<HTMLElement | null>(null)

/** 最新一条思考卡片：实时状态挂在它身上 */
const lastThinkingId = computed(() => {
  for (let i = messages.value.length - 1; i >= 0; i -= 1) {
    if (messages.value[i].kind === 'thinking') return messages.value[i].id
  }
  return null
})

/**
 * 实时状态行：模型还在跑的时候，让人知道它此刻在干什么。
 *
 * 这一轮里最近一次动作是工具调用就报工具，没有就说明在等模型 ——
 * 只报真实发生过的事，不编阶段名。
 */
const liveStatus = computed(() => {
  if (!busy.value) return ''
  for (let i = messages.value.length - 1; i >= 0; i -= 1) {
    const m = messages.value[i]
    if (m.kind === 'user') break
    if (m.kind === 'tool') {
      // 中文标签 + 这一行到底干了什么，保留迁移前的行为语义
      const label = toolLabel(m.toolName) || '工具'
      const target = toolTarget(m.toolInput, 96, m.toolSummary)
      return target ? `${label} · ${target}` : label
    }
  }
  return '等待模型响应…'
})

// 新片段到达时贴底（用户上翻时不打扰：仅当已在底部附近）
watch(
  () => messages.value.length,
  async () => {
    const el = scroller.value
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (!nearBottom) return
    await nextTick()
    el.scrollTop = el.scrollHeight
  },
)

// 授权请求一定要被看见：不管用户是否上翻，都把它带进视野
watch(
  () => pendingPermission.value?.id,
  async () => {
    await nextTick()
    const el = scroller.value
    if (el) el.scrollTop = el.scrollHeight
  },
)
</script>

<template>
  <div ref="scroller" class="timeline">
    <!-- 引擎/命令报错：以前只存在 lastError 里，界面上看不见 -->
    <ErrorBanner />

    <!-- 空态：参考 Deep Agent 的「尽管问…」问候 -->
    <div v-if="messages.length === 0 && !pendingPermission" class="empty">
      <img class="empty-logo" src="/logo.png" alt="" />
      <p class="greet">尽管问…</p>
      <p class="hint">输入消息开始对话，Enter 发送，Shift + Enter 换行</p>
    </div>
    <template v-for="m in messages" :key="m.id">
      <ToolCallCard
        v-if="m.kind === 'tool'"
        :tool-name="toolLabel(m.toolName)"
        :tool-summary="m.toolSummary"
        :tool-input="m.toolInput"
        :text="m.text"
        :tool-state="m.toolState"
      />
      <div
        v-else-if="m.kind === 'status'"
        class="status-line"
        :class="m.status ?? 'error'"
      >
        {{ m.text }}
      </div>
      <CardMessage
        v-else
        :kind="m.kind"
        :text="m.text"
        :tool-name="m.toolName"
        :tool-state="m.toolState"
        :started-at="m.startedAt"
        :ended-at="m.endedAt"
        :running="m.kind === 'thinking' && m.id === lastThinkingId && m.endedAt === undefined"
        :live-status="m.kind === 'thinking' && m.id === lastThinkingId ? liveStatus : ''"
      />
    </template>
    <PermissionPrompt />

    <!-- 图片在后台生成：工具已经返回了，但图还没出来 -->
    <div
      v-if="imageGenerating"
      class="image-generating"
      data-state="image-generating"
      role="status"
    >
      <span class="dot" aria-hidden="true" />
      <span class="text">正在生成图片…</span>
    </div>
  </div>
</template>

<style scoped>
.timeline {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
  padding-bottom: 8px;
}
/* 本轮结论：失败 / 已停止。 */
.status-line {
  padding: 8px 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-2);
  font-size: 12.5px;
  line-height: 1.6;
  animation: rise-in 200ms ease-out;
}
.status-line.error {
  border-color: rgba(201, 63, 56, 0.35);
  background: rgba(201, 63, 56, 0.08);
  color: var(--danger);
}
.empty {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
  animation: rise-in 360ms ease-out;
}
.empty-logo {
  width: 56px;
  height: 56px;
  border-radius: 14px;
  margin-bottom: 10px;
  box-shadow: 0 0 0 1px var(--stroke);
}
.greet {
  font-size: 20px;
  font-weight: 700;
  color: var(--text-1);
}
.hint {
  font-size: 12.5px;
  color: var(--text-3);
}
/* 图片在后台生成：跟着会话走的一行提示 */
.image-generating {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--text-3);
}
.image-generating .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  animation: breathe 1.6s ease-in-out infinite;
}
.image-generating .text {
  animation: breathe 1.6s ease-in-out infinite;
}
@keyframes breathe {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}
@keyframes rise-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
</style>
