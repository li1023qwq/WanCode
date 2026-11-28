<script setup lang="ts">
// 图标只有一处来源：pane 注册表里的 icon 名 → react-useanimations 的 lottie 数据。
// 加新 pane 时在这里补一行映射，标签条、功能键、启动卡片、菜单项就都能拿到同一个图标。
import { computed } from "vue"
import type { PaneIcon } from "../panes/registry"
import LottieIcon, { type LottieSource } from "./LottieIcon.vue"
import folder from "react-useanimations/lib/folder"
import visibility from "react-useanimations/lib/visibility"
import terminal from "react-useanimations/lib/terminal"
import globe from "react-useanimations/lib/globe"

const props = withDefaults(defineProps<{ name: PaneIcon; size?: number; playKey?: number }>(), {
  size: 16,
  playKey: 0,
})

const SOURCES: Record<PaneIcon, LottieSource> = {
  folder,
  visibility,
  terminal,
  globe,
}

const source = computed(() => SOURCES[props.name])
</script>

<template>
  <LottieIcon class="pane-icon" :source="source" :size="size" trigger="hover" :play-key="playKey" />
</template>

<style scoped>
.pane-icon {
  color: inherit;
  display: inline-flex;
  flex: none;
}
</style>
