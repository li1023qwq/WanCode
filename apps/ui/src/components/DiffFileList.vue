<script setup lang="ts">
// LeiBox `stacked-metadata` 用在改动列表：760px 抽屉正好是它设计宽度（列表 min(700px, 100%-60px)）的落点，
// 侧栏 264px 塞不下它的标签叠放。引擎没有 onSelect 回调，但每一行本身就是 <button class="sm-row" data-index>，
// 所以在 shadow root 上做事件委托，不改它的源码。
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { useSessionsStore } from "../stores/sessions"
import { useThemeStore } from "../stores/theme"
import type { FileDiff } from "../api/types"
import { mountStackedMetadata, type StackedMetadataOptions } from "./leibox/stacked-metadata/StackedMetadataEngine.js"

const store = useSessionsStore()
const theme = useThemeStore()
const host = ref<HTMLDivElement | null>(null)
const expanded = ref(0)
let controller: ReturnType<typeof mountStackedMetadata> | undefined
let onClick: ((event: Event) => void) | undefined

const diff = computed(() => store.diff)

const fileName = (path: string) => path.split(/[/\\]/).pop() || path
/** 根目录文件的目录段是 "."，直接显示会像个错别字，退回用工作区目录名 */
const dirName = (path: string) => {
  const parts = path.split(/[/\\]/)
  const dir = parts.length > 1 ? parts.slice(0, -1).join("/") : ""
  if (dir && dir !== ".") return dir
  const root = store.current?.location.directory?.replaceAll("\\", "/") ?? ""
  const segments = root.split("/").filter(Boolean)
  return segments.length ? segments[segments.length - 1] : "工作区"
}
const statusLabel = (file: FileDiff) =>
  ({ added: "新增", deleted: "删除", modified: "修改" })[file.status as "added" | "deleted" | "modified"] ?? file.status

function lineClass(line: string) {
  if (line.startsWith("+++") || line.startsWith("---")) return "meta"
  if (line.startsWith("@@")) return "hunk"
  if (line.startsWith("+")) return "add"
  if (line.startsWith("-")) return "del"
  return ""
}

function buildOptions(): StackedMetadataOptions {
  return {
    heading: `${diff.value.length} 个文件有改动`,
    theme: theme.resolved,
    expanded: expanded.value,
    items: diff.value.slice(0, 12).map((file) => ({
      title: fileName(file.file),
      priority: statusLabel(file),
      date: `+${file.additions} −${file.deletions}`,
      assignee: dirName(file.file),
    })),
  }
}

const active = computed(() => diff.value[expanded.value])

function mount() {
  if (!host.value || controller) return
  controller = mountStackedMetadata(host.value, buildOptions())
  onClick = (event) => {
    const row = (event.target as HTMLElement).closest?.(".sm-row") as HTMLElement | null
    if (!row) return
    const index = Number(row.dataset.index)
    if (Number.isInteger(index)) expanded.value = index
  }
  controller.root.addEventListener("click", onClick)
}

onMounted(mount)

watch(diff, () => {
  if (!controller) mount()
  else controller.update(buildOptions())
  if (expanded.value >= diff.value.length) expanded.value = 0
})

watch([expanded, () => diff.value.length, () => theme.resolved], () => controller?.update(buildOptions()))

onBeforeUnmount(() => {
  if (onClick) controller?.root.removeEventListener("click", onClick)
  controller?.destroy()
  controller = undefined
})
</script>

<template>
  <div class="diff-files">
    <div ref="host" class="diff-files-stack" />
    <div v-if="active" :key="active.file" class="diff-file">
      <div class="diff-file-head">
        <span class="diff-status" :class="active.status">{{ statusLabel(active) }}</span>
        <code class="diff-path">{{ active.file }}</code>
        <span class="diff-stat">
          <span class="add">+{{ active.additions }}</span> <span class="del">-{{ active.deletions }}</span>
        </span>
      </div>
      <div class="diff-patch">
        <div v-for="(line, index) in active.patch.split('\n')" :key="index" :class="lineClass(line)">{{ line }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-files {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}

.diff-files-stack {
  width: 100%;
  min-height: 220px;
}
</style>
