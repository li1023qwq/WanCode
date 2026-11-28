<script setup lang="ts">
// LeiBox `glass-folder` 用在欢迎页的"最近项目"：一个文件夹 = 一个目录，里面的纸片 = 该目录下的会话。
// 对应设计文档 §6.1 里"欢迎/项目选择页：最近目录、选择文件夹"这条一直没做的入口。
// 引擎原本只画三张演示卡片，已按 spike/patch-glass-folder.mjs 打上 folders / onSelect 定制。
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { useSessionsStore } from "../stores/sessions"
import { useThemeStore } from "../stores/theme"
import { mountGlassFolder, type GlassFolderOptions } from "./leibox/glass-folder/GlassFolderEngine.js"

const store = useSessionsStore()
const theme = useThemeStore()
const host = ref<HTMLDivElement | null>(null)
let controller: ReturnType<typeof mountGlassFolder> | undefined

const MAX_FOLDERS = 3
const MAX_SHEETS = 4

function relativeTime(ms: number) {
  const diff = Date.now() - ms
  if (diff < 60_000) return "刚刚"
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Date(ms).toLocaleDateString("zh-CN")
}

function dirName(dir: string) {
  const parts = dir.replaceAll("\\", "/").split("/").filter(Boolean)
  return parts.length ? parts[parts.length - 1] : dir
}

/** 按目录分组，取最近活跃的若干个；每组取最近若干个会话当纸片 */
const folders = computed(() => {
  const byDir = new Map<string, typeof store.sessions>()
  for (const session of store.sessions) {
    const dir = session.location?.directory ?? ""
    if (!dir) continue
    byDir.set(dir, [...(byDir.get(dir) ?? []), session])
  }
  return [...byDir.entries()]
    .map(([dir, list]) => ({
      dir,
      label: dirName(dir),
      recent: [...list].sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0)),
    }))
    .sort((a, b) => (b.recent[0]?.time?.updated ?? 0) - (a.recent[0]?.time?.updated ?? 0))
    .slice(0, MAX_FOLDERS)
    .map((group, index) => ({
      label: group.label,
      // 交替深浅会出一张浅色卡片，在深色界面里像贴了张白纸，统一走 dark
      tone: theme.resolved,
      art: (["aurora", "glacier", "ember"] as const)[index % 3],
      seed: index + 3,
      action: "more" as const,
      files: group.recent.slice(0, MAX_SHEETS).map((session) => ({
        name: session.title || "未命名会话",
        meta: relativeTime(session.time?.updated ?? 0),
        ref: session.id,
      })),
    }))
})

function buildOptions(): GlassFolderOptions {
  return {
    folders: folders.value,
    onSelect: (_folderIndex, file) => {
      if (file.ref) void store.selectSession(file.ref)
    },
  }
}

onMounted(() => {
  if (!host.value || !folders.value.length) return
  controller = mountGlassFolder(host.value, buildOptions())
  // 演示场景自带浅灰底与 600px 最小高度，垫在欢迎页里需要压平
  const style = document.createElement("style")
  style.textContent = `
    .motion-body, .glass-folder-demo { background: transparent !important; }
    .glass-folder-demo { min-height: auto !important; padding: 8px 0 0 !important; gap: 18px !important; }
    .gf-demo-slot { width: 100% !important; padding-top: 0 !important; }
    .gf-feedback { color: var(--text-faint) !important; }
  `
  controller.root.appendChild(style)
})

watch([folders, () => theme.resolved], () => controller?.update(buildOptions()))

onBeforeUnmount(() => {
  controller?.destroy()
  controller = undefined
})
</script>

<template>
  <div v-if="folders.length" class="project-folders">
    <div class="project-folders-title">最近项目</div>
    <div ref="host" class="project-folders-stage" />
  </div>
</template>

<style scoped>
.project-folders {
  width: min(760px, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
}

.project-folders-title {
  font-size: var(--fs-caption);
  color: var(--text-faint);
  letter-spacing: 0.4px;
  padding-left: var(--sp-2);
}

.project-folders-stage {
  width: 100%;
  min-height: 240px;
}
</style>
