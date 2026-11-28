<script setup lang="ts">
// 顶栏右簇：pane 快捷键 + "+" 新标签，排在窗口三键左边。
//
// 分栏 / 整屏两种尺寸形态在右侧面板头部右上角，这里不再重复；
// 会话 ⋯ 在会话标题右边（SessionMenu），这里也不再留一份。
// pane 快捷键是"聚焦/收合"语义（同类型有多个实例时取最近一个）；
// "+" 菜单每次都新建一个实例，所以同一种 pane 可以重复新建。
// 按能力过滤：没有会话就整簇不出现，欢迎页只剩窗口三键。
import { onBeforeUnmount, onMounted, ref } from "vue"
import { useSessionsStore } from "../stores/sessions"
import { usePanelsStore } from "../stores/panels"
import { usePanes } from "../panes/use-panes"
import PaneIcon from "./PaneIcon.vue"

const store = useSessionsStore()
const panels = usePanelsStore()
const { available, toggle, open } = usePanes()

const addOpen = ref(false)

function isActive(key: string) {
  return panels.sideOpen && panels.activeKey === key
}

function onDocPointerDown(event: PointerEvent) {
  const el = event.target as HTMLElement | null
  if (addOpen.value && !el?.closest?.(".top-add")) addOpen.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (!addOpen.value) return
  if (event.key === "Escape") {
    addOpen.value = false
    event.stopPropagation()
  }
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown, true)
  window.addEventListener("keydown", onKeydown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true)
  window.removeEventListener("keydown", onKeydown, true)
})
</script>

<template>
  <div v-if="store.currentId" class="top-actions">
    <button
      v-for="pane in available"
      :key="pane.key"
      type="button"
      class="icon-btn icon-btn-ghost"
      :class="{ 'is-active': isActive(pane.key) }"
      :title="pane.shortcut ? `${pane.title} · ${pane.shortcut.label}` : pane.title"
      :aria-label="pane.title"
      :aria-pressed="isActive(pane.key)"
      @mousedown.prevent
      @click="toggle(pane.key)"
    >
      <PaneIcon :name="pane.icon" :size="16" />
    </button>

    <div class="top-add">
      <button
        type="button"
        class="icon-btn icon-btn-ghost"
        :disabled="!available.length"
        title="新建标签"
        aria-label="新建标签"
        aria-haspopup="menu"
        :aria-expanded="addOpen"
        @mousedown.prevent
        @click="addOpen = !addOpen"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5 V12.5 M3.5 8 H12.5" /></svg>
      </button>
      <div v-if="addOpen && available.length" class="pop-menu" role="menu" aria-label="可打开的面板">
        <button
          v-for="pane in available"
          :key="pane.key"
          type="button"
          class="pop-item"
          role="menuitem"
          @mousedown.prevent
          @click="addOpen = false; open(pane.key)"
        >
          <span>{{ pane.title }}</span>
          <span v-if="pane.shortcut" class="pop-hint">{{ pane.shortcut.label }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.top-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  -webkit-app-region: no-drag;
}

.top-add {
  position: relative;
  display: flex;
  align-items: center;
}

</style>
