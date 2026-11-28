<script setup lang="ts">
import { computed } from "vue"

const props = defineProps<{ size?: number }>()

const px = computed(() => props.size ?? 28)
</script>

<template>
  <svg
    class="brand-mark"
    :width="px"
    :height="px"
    viewBox="0 0 256 256"
    role="img"
    aria-label="WanCode"
  >
    <defs>
      <linearGradient :id="`wancode-plate-${px}`" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#16202f" />
        <stop offset="0.55" stop-color="#0c1119" />
        <stop offset="1" stop-color="#070a0f" />
      </linearGradient>
      <linearGradient :id="`wancode-mark-${px}`" x1="0.12" y1="0" x2="0.88" y2="1">
        <stop offset="0" stop-color="#eaf1ff" />
        <stop offset="0.5" stop-color="#a8c4ff" />
        <stop offset="1" stop-color="#5f83e6" />
      </linearGradient>
    </defs>
    <rect width="256" height="256" rx="58" :fill="`url(#wancode-plate-${px})`" />
    <rect
      x="5"
      y="5"
      width="246"
      height="246"
      rx="53"
      fill="none"
      stroke="#7aa2f7"
      stroke-opacity="0.24"
      stroke-width="3"
    />
    <path
      d="M34 38 L52 52 L34 66"
      fill="none"
      stroke="#7ad3a5"
      stroke-width="9"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M58 80 L99 188 L128 126 L157 188 L198 80"
      fill="none"
      :stroke="`url(#wancode-mark-${px})`"
      stroke-width="25"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <rect x="104" y="202" width="48" height="13" rx="6.5" fill="#7aa2f7" fill-opacity="0.92" />
  </svg>
</template>
