<script setup lang="ts">
// 会话 ⋯ 菜单：贴在会话标题右边，跟着标题走，不再孤零零待在顶栏最右。
//
// 顶栏整条是 drag 区，这颗按钮和弹层都必须显式 no-drag，否则 Windows 上点不动。
// 类名用 title-menu 而不是 session-menu：后者是侧栏会话行里那颗 hover 才显形的小按钮，
// 全局样式里它是 visibility: hidden，撞名会把顶栏这颗一起藏掉。
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { useSessionsStore } from "../stores/sessions"
import { usePanelsStore } from "../stores/panels"

const store = useSessionsStore()
const panels = usePanelsStore()

const shell = computed(() => (typeof window !== "undefined" ? window.wancodeShell : undefined))
const directory = computed(() => store.current?.location.directory ?? "")

const open = ref(false)
const copied = ref(false)
const trigger = ref<HTMLButtonElement | null>(null)

async function copyPath() {
  try {
    await navigator.clipboard.writeText(directory.value)
    copied.value = true
    setTimeout(() => (copied.value = false), 1600)
  } catch {
    console.warn("wancode: 剪贴板不可用")
  }
}

async function revealInFolder() {
  const res = await shell.value?.openDirectory(directory.value)
  if (res && !res.ok) console.warn("wancode: 打开工作区文件夹失败", res.reason)
}

function close() {
  open.value = false
}

function onPointerDown(event: PointerEvent) {
  const el = event.target as HTMLElement | null
  if (open.value && !el?.closest?.(".title-menu")) close()
}

function onKeydown(event: KeyboardEvent) {
  if (!open.value || event.key !== "Escape") return
  close()
  // 焦点在菜单里就还给触发键，保持键盘路径闭环
  if ((document.activeElement as HTMLElement | null)?.closest?.(".title-menu")) trigger.value?.focus()
  event.stopPropagation()
}

onMounted(() => {
  document.addEventListener("pointerdown", onPointerDown, true)
  window.addEventListener("keydown", onKeydown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onPointerDown, true)
  window.removeEventListener("keydown", onKeydown, true)
})
</script>

<template>
  <div class="title-menu">
    <button
      ref="trigger"
      type="button"
      class="icon-btn icon-btn-ghost title-menu-btn"
      :class="{ 'is-open': open }"
      title="会话"
      aria-label="会话菜单"
      :aria-expanded="open"
      aria-haspopup="menu"
      @mousedown.prevent
      @click="open = !open"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="3.5" cy="8" r=".75" />
        <circle cx="8" cy="8" r=".75" />
        <circle cx="12.5" cy="8" r=".75" />
      </svg>
    </button>

    <div v-if="open" class="pop-menu title-menu-pop" role="menu" aria-label="会话菜单">
      <button type="button" class="pop-item" role="menuitem" @mousedown.prevent @click="copyPath(); close()">
        <span>{{ copied ? "已复制路径" : "复制工作区路径" }}</span>
      </button>
      <button
        v-if="shell"
        type="button"
        class="pop-item"
        role="menuitem"
        @mousedown.prevent
        @click="revealInFolder(); close()"
      >
        在资源管理器中打开
      </button>
      <button
        v-if="panels.sideOpen && panels.activeKey === 'files'"
        type="button"
        class="pop-item"
        role="menuitem"
        @mousedown.prevent
        @click="panels.requestRefresh('files'); close()"
      >
        刷新目录
      </button>
      <button
        type="button"
        class="pop-item pop-danger"
        role="menuitem"
        @mousedown.prevent
        @click="store.closeCurrent(); close()"
      >
        关闭当前会话
      </button>
    </div>
  </div>
</template>

<style scoped>
.title-menu {
  position: relative;
  display: flex;
  align-items: center;
  flex: none;
  /* 顶栏是 drag 区，这里要能点 */
  -webkit-app-region: no-drag;
}

.title-menu-btn {
  width: 24px;
  height: 24px;
}

.title-menu-btn svg {
  fill: currentColor;
  stroke: none;
}

/* 弹层贴着按钮左对齐往下落，不往右甩到屏幕边 */
.title-menu-pop {
  top: calc(100% + 6px);
  right: auto;
  left: 0;
}
</style>
