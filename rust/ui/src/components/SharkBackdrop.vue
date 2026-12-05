<script setup lang="ts">
// 游鱼背景：原版 ASCII 鱼群彩蛋。这里去掉输入框，并把底色改透明，
// 让它能垫在 WanCode 界面之下。
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mountAsciiSharks, type AsciiSharksOptions } from './leibox/ascii-sharks/AsciiSharksEngine.js'
import { useTheme } from '../composables/theme'

const host = ref<HTMLDivElement | null>(null)
const { resolved } = useTheme()
let controller: ReturnType<typeof mountAsciiSharks> | undefined
let resizeObserver: ResizeObserver | undefined

function overrideTheme(root: ShadowRoot) {
  const style = document.createElement('style')
  // 颜色全部指回 light DOM 的 token，自定义属性会继承进 shadow root，切主题时自动跟着走。
  style.textContent = `
    .motion-body, .ao-scene { background: transparent !important; }
    .ao-scene { --ao-bg: transparent; --ao-fg: var(--text-2); --ao-line: var(--accent); }
    .ao-haze { opacity: .5; }
    .ao-form, .ao-history, .ao-history-panel { display: none !important; }
  `
  root.appendChild(style)
}

function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function baseOptions(height: number): AsciiSharksOptions {
  return {
    theme: resolved.value,
    showComposer: false,
    speed: 0.6,
    fishCount: 26,
    height,
    paused: document.hidden || reducedMotion(),
  }
}

// 画布的 --motion-height 是挂载时定死的，窗口拉高/最大化不会自己跟着涨，
// 底部就会露出一条没有鱼的空带。高度一律取底图自己的盒子，
// 尺寸变化（拖窗口、最大化、还原）由 ResizeObserver 重新喂给引擎。
function syncOptions() {
  const el = host.value
  if (!el || !controller) return
  controller.update(baseOptions(Math.max(1, Math.round(el.clientHeight))))
}

onMounted(() => {
  if (!host.value) return
  controller = mountAsciiSharks(host.value, baseOptions(Math.max(1, Math.round(host.value.clientHeight))))
  overrideTheme(controller.root)

  document.addEventListener('visibilitychange', syncOptions)
  resizeObserver = new ResizeObserver(syncOptions)
  resizeObserver.observe(host.value)
})

watch(resolved, () => syncOptions())

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', syncOptions)
  resizeObserver?.disconnect()
  resizeObserver = undefined
  controller?.destroy()
  controller = undefined
})
</script>

<template>
  <div ref="host" class="shark-backdrop" :class="`is-${resolved}`" aria-hidden="true" />
</template>

<style scoped>
.shark-backdrop {
  position: absolute;
  inset: 0;
  /* app-shell 内的层级：聊天实底底板 -2 → 字母鱼 -1 → 正常文档流正文 */
  z-index: -1;
  pointer-events: none;
  /* 0.5 实测会压过正文与空状态文案，垫底就够 */
  opacity: 0.22;
  overflow: hidden;
}

/* 浅色底下同样的字符会显得更重，再降一档 */
.shark-backdrop.is-light {
  opacity: 0.14;
}
</style>