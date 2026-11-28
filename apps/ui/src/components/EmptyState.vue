<script setup lang="ts">
import { computed } from "vue"

const props = withDefaults(
  defineProps<{
    title: string
    description?: string
    /** 图形符号：prompt=提示符 / diff=增删 / folder=目录 / spark=星芒 */
    icon?: "prompt" | "diff" | "folder" | "spark"
  }>(),
  { icon: "spark" },
)

// 图标一律用内联 SVG，不依赖 TDesign 图标名，避免名字写错时静默空白
const paths = computed(() => {
  switch (props.icon) {
    case "prompt":
      return ["M4 5 L8.5 9.5 L4 14", "M11.5 15 H20"]
    case "diff":
      // 加号 + 减号，一眼能读出"增删"；竖线拉太长会被看成匕首符号
      return ["M4 6 H10", "M7 3 V9", "M14 18 H21"]
    case "folder":
      return ["M3 7.5 A2 2 0 0 1 5 5.5 H9 L11 8 H19 A2 2 0 0 1 21 10 V17 A2 2 0 0 1 19 19 H5 A2 2 0 0 1 3 17 Z"]
    default:
      return ["M12 3 L13.9 9.1 L20 11 L13.9 12.9 L12 19 L10.1 12.9 L4 11 L10.1 9.1 Z"]
  }
})
</script>

<template>
  <div class="empty-state">
    <div class="empty-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path v-for="(d, i) in paths" :key="i" :d="d" />
      </svg>
    </div>
    <div class="empty-title">{{ title }}</div>
    <p v-if="description" class="empty-desc">{{ description }}</p>
    <div v-if="$slots.actions" class="empty-actions">
      <slot name="actions" />
    </div>
    <slot />
  </div>
</template>
