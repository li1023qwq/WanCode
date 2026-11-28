<script setup lang="ts">
import { computed } from "vue"
import type { ToolState } from "../api/types"
import { toolLabel } from "./tools"

const props = defineProps<{ name: string; state?: ToolState }>()

const label = computed(() => toolLabel(props.name))

const input = computed<Record<string, unknown>>(() => props.state?.input ?? {})

const summary = computed(() => {
  const keys = ["command", "path", "filePath", "pattern", "url", "query", "description", "prompt"]
  for (const key of keys) {
    const value = input.value[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
})

const output = computed(() =>
  (props.state?.content ?? [])
    .filter((item) => item.type === "text" && item.text)
    .map((item) => item.text)
    .join("\n")
    .trim(),
)

const status = computed(() => props.state?.status ?? "completed")

const statusLabel = computed(() => {
  const map: Record<string, string> = {
    completed: "完成",
    running: "进行中",
    pending: "等待",
    error: "失败",
    failed: "失败",
    cancelled: "已取消",
  }
  return map[status.value] ?? status.value
})

const tagTheme = computed(() => {
  if (status.value === "error" || status.value === "failed") return "danger"
  if (status.value === "running" || status.value === "pending") return "primary"
  if (status.value === "cancelled") return "warning"
  return "success"
})
</script>

<template>
  <div class="tool-card" :class="status">
    <div class="tool-head">
      <span class="tool-kind">{{ label }}</span>
      <code class="tool-name">{{ name }}</code>
      <t-tag size="small" variant="light" :theme="tagTheme">{{ statusLabel }}</t-tag>
    </div>
    <div v-if="summary" class="tool-summary" :title="summary">{{ summary }}</div>
    <details v-if="Object.keys(input).length || output" class="tool-details">
      <summary>详情</summary>
      <div v-if="Object.keys(input).length" class="tool-block">
        <div class="tool-block-title">输入</div>
        <pre>{{ JSON.stringify(input, null, 2) }}</pre>
      </div>
      <div v-if="output" class="tool-block">
        <div class="tool-block-title">输出</div>
        <pre>{{ output }}</pre>
      </div>
    </details>
  </div>
</template>
