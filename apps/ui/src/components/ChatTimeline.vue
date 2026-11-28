<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { useSessionsStore } from "../stores/sessions"
import MarkdownView from "./MarkdownView.vue"
import ToolCallCard from "./ToolCallCard.vue"
import EmptyState from "./EmptyState.vue"
import ThinkingProcess from "./ThinkingProcess.vue"
import type { AssistantBlock } from "../api/types"
import type { ThinkingActivity } from "./thinking"
import { toolLabel, toolTarget } from "./tools"

const store = useSessionsStore()
const scroller = ref<HTMLElement | null>(null)

type UserItem = { kind: "user"; id: string; text: string; time?: number }
type AssistantItem = { kind: "assistant"; id: string; agent?: string; blocks: AssistantBlock[]; time?: number }
type StatusItem = { kind: "status"; id: string; level: "error" | "info"; text: string }

const items = computed<(UserItem | AssistantItem | StatusItem)[]>(() => {
  const result: (UserItem | AssistantItem | StatusItem)[] = []
  for (const message of store.orderedMessages) {
    if (message.type === "user") {
      result.push({ kind: "user", id: message.id, text: message.text, time: message.time?.created })
    } else if (message.type === "assistant") {
      if (!message.content?.length) continue
      result.push({ kind: "assistant", id: message.id, agent: message.agent, blocks: message.content, time: message.time?.created })
    } else if (message.type === "idle" && message.outcome === "failed") {
      result.push({ kind: "status", id: message.id, level: "error", text: "本轮执行失败，请确认所选模型可用。" })
    } else if (message.type === "idle" && (message.outcome === "interrupted" || message.outcome === "cancelled")) {
      result.push({ kind: "status", id: message.id, level: "info", text: "本轮执行已停止。" })
    }
  }
  return result
})

const lastUserIndex = computed(() => {
  for (let index = items.value.length - 1; index >= 0; index--) {
    if (items.value[index].kind === "user") return index
  }
  return -1
})

const lastUserItem = computed(() => {
  const index = lastUserIndex.value
  return index >= 0 ? (items.value[index] as UserItem) : null
})

// 新一轮开始时用户消息可能还没落库。用时间线截断把上一轮的回答挡在“当前轮”之外，
// 否则新请求刚发出的一瞬会把上一轮正文当成流式内容重播。
const activeCutoff = ref(0)

// 当前一轮 = 最后一条用户消息之后的助手消息。思考面板的数据全部从这些真实块
// 和尚未落库的 liveParts 推导，不靠计时器猜进度。
const activeAssistantItems = computed(() =>
  items.value
    .slice(Math.max(0, lastUserIndex.value + 1))
    .filter(
      (item): item is AssistantItem =>
        item.kind === "assistant" && (!activeCutoff.value || !item.time || item.time >= activeCutoff.value),
    ),
)

function timeLabel(ms?: number) {
  if (!ms) return ""
  return new Date(ms).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
}

// 流式缓冲拼成一条临时 assistant 消息，落库后自动被上面的 items 取代。
const liveItem = computed<AssistantItem | null>(() => {
  const parts = store.liveParts
  if (!parts.length) return null
  const blocks: AssistantBlock[] = parts
    .slice()
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((part) => ({ type: part.kind, text: part.text }) as AssistantBlock)
  return { kind: "assistant", id: parts[0].messageID, agent: store.current?.agent ?? undefined, blocks }
})

const livePartsSorted = computed(() => [...store.liveParts].sort((a, b) => a.ordinal - b.ordinal))
const liveTextLength = computed(() => store.liveParts.reduce((sum, part) => sum + part.text.length, 0))

const reasoningText = computed(() => {
  const segments: string[] = []
  for (const item of activeAssistantItems.value) {
    for (const block of item.blocks) {
      if (block.type === "reasoning" && block.text.trim()) segments.push(block.text.trim())
    }
  }
  for (const part of livePartsSorted.value) {
    if (part.kind === "reasoning" && part.text.trim()) segments.push(part.text.trim())
  }
  return segments.join("\n\n")
})

// —— 思考区内容 ——
// 只收真实事件：推理块变成一段原文，工具块收成"最近一次动作"用于等待期的状态行。
// 不再拼"理解需求 / 推演思路 / ……"这种虚构的阶段清单。
const thinkingActivities = computed<ThinkingActivity[]>(() => {
  const result: ThinkingActivity[] = []
  for (const item of activeAssistantItems.value) {
    for (const block of item.blocks) {
      if (block.type !== "tool") continue
      const status = block.state?.status ?? "completed"
      result.push({
        id: `${item.id}:${block.id}`,
        label: toolLabel(block.name),
        target: toolTarget(block.state),
        status:
          status === "running" || status === "pending"
            ? "running"
            : status === "error" || status === "failed"
              ? "error"
              : "done",
      })
    }
  }
  return result
})

const textSources = computed(() => {
  const sources: { key: string; text: string }[] = []
  for (const item of activeAssistantItems.value) {
    let textIndex = 0
    for (const block of item.blocks) {
      if (block.type !== "text") continue
      sources.push({ key: `${item.id}|text|${textIndex}`, text: block.text })
      textIndex++
    }
  }
  const counts = new Map<string, number>()
  const seen = new Set(sources.map((source) => source.key))
  for (const part of livePartsSorted.value) {
    if (part.kind !== "text") continue
    const index = counts.get(part.messageID) ?? 0
    counts.set(part.messageID, index + 1)
    const key = `${part.messageID}|text|${index}`
    if (seen.has(key)) continue
    seen.add(key)
    sources.push({ key, text: part.text })
  }
  return sources
})

const totalTextLength = computed(() => textSources.value.reduce((sum, source) => sum + source.text.length, 0))

const liveTurnKey = computed(() => lastUserItem.value?.id ?? "")
const observedTurnKey = ref("")

// 运行中总是接管；结束后只保留这一轮的回顾，换到下一轮就退出思考态。
const turnCaptured = computed(() => {
  if (store.running) return true
  if (!observedTurnKey.value) return false
  if (!liveTurnKey.value) return observedTurnKey.value === "__live__"
  return observedTurnKey.value === liveTurnKey.value
})

// 刚点发送、新用户消息还没出现在时间线里时，先别接管上一轮内容。
const awaitingTurnUser = computed(() => {
  if (!store.running) return false
  const user = lastUserItem.value
  if (!user?.time) return false
  return user.time < activeCutoff.value
})

// 本轮真的留下了推理痕迹才留面板：模型直接答了、没有任何推理时不显示空壳。
const hasThinkingReasoning = computed(() => Boolean(reasoningText.value.trim()))

const thinkingVisible = computed(
  () =>
    turnCaptured.value &&
    !store.imageGenerating &&
    !awaitingTurnUser.value &&
    (store.running || hasThinkingReasoning.value),
)

const thinkingExpanded = ref(true)
const thinkingStartedAt = ref(0)
const thinkingEndedAt = ref(0)
const clock = ref(Date.now())
let clockTimer: ReturnType<typeof setInterval> | undefined

const thinkingElapsedMs = computed(() => {
  if (!thinkingStartedAt.value) return 0
  const end = thinkingEndedAt.value || clock.value
  return Math.max(0, end - thinkingStartedAt.value)
})

// —— 回答逐字显示 ——
// 只对当前一轮的真实文字做节奏化揭示；旧消息和落库后的全文都不会重播。
const revealed = ref(0)
const textLayout = computed(() => {
  let total = 0
  const starts = new Map<string, number>()
  for (const source of textSources.value) {
    starts.set(source.key, total)
    total += source.text.length
  }
  return { total, starts }
})

function visibleText(key: string, text: string) {
  if (!thinkingVisible.value || !text) return thinkingVisible.value ? "" : text
  const start = textLayout.value.starts.get(key) ?? 0
  const count = Math.max(0, Math.min(text.length, revealed.value - start))
  return text.slice(0, count)
}

function blockTextKey(item: AssistantItem, blockIndex: number) {
  let textIndex = 0
  for (let index = 0; index < blockIndex; index++) {
    if (item.blocks[index].type === "text") textIndex++
  }
  return `${item.id}|text|${textIndex}`
}

function visibleBlockText(item: AssistantItem, blockIndex: number, text: string) {
  return visibleText(blockTextKey(item, blockIndex), text)
}

const liveTextKeys = computed(() => {
  const keys: string[] = []
  const counts = new Map<string, number>()
  for (const part of livePartsSorted.value) {
    if (part.kind !== "text") continue
    const index = counts.get(part.messageID) ?? 0
    counts.set(part.messageID, index + 1)
    keys.push(`${part.messageID}|text|${index}`)
  }
  return keys
})

const liveBlockKeys = computed(() => {
  const keys: (string | null)[] = []
  let textIndex = 0
  for (const block of liveItem.value?.blocks ?? []) {
    if (block.type === "text") {
      keys.push(liveTextKeys.value[textIndex] ?? null)
      textIndex++
    } else {
      keys.push(null)
    }
  }
  return keys
})

function visibleLiveText(blockIndex: number, text: string) {
  const key = liveBlockKeys.value[blockIndex]
  return key ? visibleText(key, text) : text
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
let revealFrame = 0
let revealLast = 0

function pumpReveal(now: number) {
  revealFrame = 0
  if (!thinkingVisible.value) return
  const target = totalTextLength.value
  if (revealed.value > target) revealed.value = target
  if (reducedMotion.matches) {
    revealed.value = target
    return
  }
  if (revealed.value < target) {
    if (!revealLast) revealLast = now
    const delta = Math.min(0.12, (now - revealLast) / 1000)
    revealLast = now
    const backlog = target - revealed.value
    const rate = store.running ? Math.min(520, 80 + backlog * 1.8) : 900
    revealed.value = Math.min(target, revealed.value + Math.max(1, Math.round(rate * delta)))
    followScroll()
  }
  if (revealed.value < totalTextLength.value) revealFrame = requestAnimationFrame(pumpReveal)
}

function ensureReveal() {
  if (revealFrame) return
  revealLast = 0
  revealFrame = requestAnimationFrame(pumpReveal)
}

let lastFollow = 0
function followScroll() {
  const now = performance.now()
  if (now - lastFollow < 100) return
  lastFollow = now
  void nextTick(() => {
    const node = scroller.value
    if (!node) return
    const nearBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 240
    if (nearBottom) node.scrollTop = node.scrollHeight
  })
}

function startClock() {
  stopClock()
  clock.value = Date.now()
  clockTimer = setInterval(() => {
    clock.value = Date.now()
  }, 250)
}

function stopClock() {
  if (!clockTimer) return
  clearInterval(clockTimer)
  clockTimer = undefined
}

function beginTurn(replay = false) {
  const now = Date.now()
  const userTime = lastUserItem.value?.time ?? 0
  // 刚发送的新请求：上一轮用户消息可能还在时间线里，用当前时刻截断；
  // 重新打开一个正在运行的会话：以它的用户消息时间为界，直接把已有过程纳入。
  const freshUser = !replay && userTime > 0 && now - userTime < 5000
  activeCutoff.value = replay ? userTime : freshUser ? userTime : now - 1000
  observedTurnKey.value = ""
  thinkingStartedAt.value = replay ? userTime || now : freshUser ? userTime : now
  thinkingEndedAt.value = 0
  thinkingExpanded.value = true
  revealed.value = replay ? totalTextLength.value : 0
  startClock()
  ensureReveal()
}

function finishTurn() {
  thinkingEndedAt.value = Date.now()
  clock.value = thinkingEndedAt.value
  stopClock()
  observedTurnKey.value = liveTurnKey.value || "__live__"
  // 完成后收起成一行；用户之后仍可手动展开回看。
  thinkingExpanded.value = false
  ensureReveal()
}

onMounted(() => {
  if (store.running) beginTurn(true)
})

watch(
  () => store.running,
  (running, previous) => {
    if (running && !previous) beginTurn(false)
    else if (!running && previous) finishTurn()
  },
)

watch(liveTurnKey, () => {
  if (!store.running) return
  const started = lastUserItem.value?.time
  if (started) {
    thinkingStartedAt.value = started
    activeCutoff.value = started
  }
})

watch(
  () => store.imageGenerating,
  (generating) => {
    if (!generating && turnCaptured.value) ensureReveal()
  },
)

watch(totalTextLength, () => {
  if (revealed.value > totalTextLength.value) revealed.value = totalTextLength.value
  if (thinkingVisible.value) ensureReveal()
})

watch(thinkingVisible, (visible) => {
  if (visible) ensureReveal()
  else if (revealFrame) {
    cancelAnimationFrame(revealFrame)
    revealFrame = 0
  }
})

function setThinkingExpanded(value: boolean) {
  thinkingExpanded.value = value
}

watch(
  () => [
    store.orderedMessages,
    store.liveParts.length,
    liveTextLength.value,
    revealed.value,
    thinkingExpanded.value,
    thinkingVisible.value,
  ],
  () => {
    void nextTick(() => {
      const node = scroller.value
      if (!node) return
      const nearBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 240
      if (nearBottom) node.scrollTop = node.scrollHeight
    })
  },
)

onBeforeUnmount(() => {
  stopClock()
  if (revealFrame) cancelAnimationFrame(revealFrame)
  revealFrame = 0
})
</script>

<template>
  <div ref="scroller" class="timeline">
    <EmptyState
      v-if="!items.length && !thinkingVisible"
      icon="prompt"
      title="开始你的第一个任务"
      description="在下方描述需求，WanCode 会读取、修改并验证代码。"
    />

    <template v-for="(item, index) in items" :key="item.id">
      <div v-if="item.kind === 'user'" class="msg-user">
        <div class="bubble">{{ item.text }}</div>
        <div class="msg-time">{{ timeLabel(item.time) }}</div>
      </div>

      <div v-else-if="item.kind === 'status'" class="status-line" :class="item.level">{{ item.text }}</div>

      <div v-else class="msg-assistant">
        <div class="msg-meta">
          <span>{{ item.agent || "agent" }}</span>
          <span v-if="item.time">· {{ timeLabel(item.time) }}</span>
        </div>
        <template v-for="(block, blockIndex) in item.blocks" :key="item.id + '-' + blockIndex">
          <MarkdownView
            v-if="block.type === 'text' && (!thinkingVisible || index <= lastUserIndex || visibleBlockText(item, blockIndex, block.text))"
            :text="thinkingVisible && index > lastUserIndex ? visibleBlockText(item, blockIndex, block.text) : block.text"
            class="assistant-text"
          />
          <details
            v-else-if="block.type === 'reasoning' && !(thinkingVisible && index > lastUserIndex)"
            class="reasoning"
          >
            <summary>思考过程</summary>
            <pre>{{ block.text }}</pre>
          </details>
          <ToolCallCard v-else-if="block.type === 'tool'" :name="block.name" :state="block.state" />
        </template>
      </div>

      <ThinkingProcess
        v-if="thinkingVisible && index === lastUserIndex"
        :activities="thinkingActivities"
        :expanded="thinkingExpanded"
        :running="store.running"
        :elapsed-ms="thinkingElapsedMs"
        :reasoning="reasoningText"
        @update:expanded="setThinkingExpanded"
      />
    </template>

    <ThinkingProcess
      v-if="thinkingVisible && lastUserIndex < 0"
      :activities="thinkingActivities"
      :expanded="thinkingExpanded"
      :running="store.running"
      :elapsed-ms="thinkingElapsedMs"
      :reasoning="reasoningText"
      @update:expanded="setThinkingExpanded"
    />

    <div v-if="liveItem" class="msg-assistant streaming">
      <div class="msg-meta">
        <span>{{ liveItem.agent || "agent" }}</span>
        <span>· 正在输出</span>
      </div>
      <template v-for="(block, index) in liveItem.blocks" :key="liveItem.id + '-' + index">
        <MarkdownView
          v-if="block.type === 'text' && visibleLiveText(index, block.text)"
          :text="visibleLiveText(index, block.text)"
          class="assistant-text"
        />
        <details v-else-if="block.type === 'reasoning' && !thinkingVisible" class="reasoning">
          <summary>思考过程</summary>
          <pre>{{ block.text }}</pre>
        </details>
      </template>
      <span class="stream-caret" />
    </div>

    <div v-if="store.imageGenerating" class="thinking image-generating" data-state="image-generating" role="status">
      <span class="thinking-text">正在生成图片…</span>
    </div>
  </div>
</template>
