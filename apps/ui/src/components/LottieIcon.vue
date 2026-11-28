<script setup lang="ts">
// useanimations 的图标数据（react-useanimations/lib/<name>.mjs 是零 import 的纯 Lottie JSON）
// 配 lottie-web 的 SVG 渲染器使用，这样图标不再需要 React。
import { onBeforeUnmount, onMounted, ref, watch } from "vue"
import lottie from "lottie-web/build/player/lottie_svg"
import type { AnimationItem } from "lottie-web"

export type LottieSource = { animationData: unknown; interaction?: string }

const props = withDefaults(
  defineProps<{
    source: LottieSource
    size?: number
    /** hover：进入正放、离开倒放；click：由父级递增 playKey 触发；none：只画第一帧 */
    trigger?: "hover" | "click" | "none"
    /** 每次变化播一次。放在这里而不是组件内监听 click，是因为触发点通常是外层按钮，
     *  图标只有 17px，点在文字上不该没反应。 */
    playKey?: number
  }>(),
  { size: 18, trigger: "hover", playKey: 0 },
)

const el = ref<HTMLSpanElement | null>(null)
let anim: AnimationItem | undefined

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

function playForward() {
  if (!anim || reduced()) return
  anim.setDirection(1)
  anim.goToAndPlay(0, true)
}

function playBackward() {
  if (!anim || reduced()) return
  anim.setDirection(-1)
  anim.play()
}

function onEnter() {
  if (props.trigger === "hover") playForward()
}

function onLeave() {
  if (props.trigger === "hover") playBackward()
}

onMounted(() => {
  if (!el.value) return
  anim = lottie.loadAnimation({
    container: el.value,
    renderer: "svg",
    // 减弱动态时不循环也不自动播，只静止显示首帧
    loop: false,
    autoplay: false,
    animationData: props.source.animationData,
  })
  anim.addEventListener("DOMLoaded", () => {
    loaded = true
    anim?.goToAndStop(0, true)
    if (pending && props.trigger === "click") {
      pending = false
      playForward()
    }
  })
})

onBeforeUnmount(() => {
  anim?.destroy()
  anim = undefined
})

// 外层按钮被点击时由父级递增 playKey；动画可能还没 DOMLoaded，loaded 后补播一次
let pending = false
let loaded = false

watch(
  () => props.playKey,
  () => {
    if (props.trigger !== "click") return
    if (loaded) playForward()
    else pending = true
  },
)

defineExpose({ play: playForward, playBackward })
</script>

<template>
  <span
    ref="el"
    class="lottie-icon"
    :style="{ width: `${size}px`, height: `${size}px` }"
    aria-hidden="true"
    @mouseenter="onEnter"
    @mouseleave="onLeave"
  />
</template>

<style>
/* lottie-web 把描边色写成属性/内联样式，这里用 !important 抢回来，
   这样图标颜色继续由元素的 color 决定，切主题不用重新加载动画。 */
.lottie-icon svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.lottie-icon :is(path, g, rect, circle) {
  stroke: currentColor !important;
}
</style>
