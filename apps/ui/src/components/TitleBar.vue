<script setup lang="ts">
// 无边框外框的顶部条，这一轮把主区的 chrome 全部收上来：
// 左簇 = ☰ 主菜单（文件·编辑·视图·帮助 折成一个悬停子菜单）/ 收缩展开侧栏 / 后退 / 前进，
// 中间拖拽区显示会话标题，右簇 = 面板功能键 + 会话 ⋯，再往右才是窗口三键。
// 会话行（44px）因此整条删掉，主区多出一屏内容的高度。
// 整条 -webkit-app-region: drag，可点的东西一律 no-drag，否则 Windows 上点不动。
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { useHistoryStore } from "../stores/history"
import { useSessionsStore } from "../stores/sessions"
import AppMenu from "./AppMenu.vue"
import SessionMenu from "./SessionMenu.vue"
import TopActions from "./TopActions.vue"

const props = defineProps<{ sidebarOpen: boolean }>()
const emit = defineEmits<{
  (e: "toggle-sidebar"): void
  (e: "new-session"): void
  (e: "back"): void
  (e: "forward"): void
}>()

const history = useHistoryStore()
const store = useSessionsStore()

/** 标题放在拖拽区里，所以它只是文本：不可选中、不抢点击，整条照样能拖 */
const sessionTitle = computed(() => {
  if (!store.currentId) return ""
  return store.current?.title?.trim() || "未命名会话"
})

// 纯 Vite 开发态没有壳，窗口按钮直接不渲染，不留半截能点的空位
const shell = computed(() => (typeof window !== "undefined" ? window.wancodeWindow : undefined))
const maximized = ref(false)
let offMaximized: (() => void) | undefined

onMounted(async () => {
  const bridge = shell.value
  if (!bridge) return
  const state = await bridge.state().catch(() => undefined)
  maximized.value = Boolean(state?.maximized)
  offMaximized = bridge.onMaximized((value) => {
    maximized.value = value
  })
})

watch(maximized, (value) => document.documentElement.classList.toggle("is-maximized", value))

onBeforeUnmount(() => {
  offMaximized?.()
  document.documentElement.classList.remove("is-maximized")
})

async function toggleMaximize() {
  const next = await shell.value?.toggleMaximize()
  if (typeof next === "boolean") maximized.value = next
}
</script>

<template>
  <header class="titlebar">
    <div class="titlebar-left">
      <AppMenu @toggle-sidebar="emit('toggle-sidebar')" @new-session="emit('new-session')" />

      <button
        class="tb-btn tb-icon"
        type="button"
        :title="props.sidebarOpen ? '收起侧栏' : '展开侧栏'"
        aria-label="切换侧栏"
        :aria-pressed="props.sidebarOpen"
        @click="emit('toggle-sidebar')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="2.5" />
          <path :d="props.sidebarOpen ? 'M6 2.5 V13.5' : 'M6.2 8 L9.4 5.2 L6.2 8 L9.4 10.8 L6.2 8 Z'" />
        </svg>
      </button>

      <button
        class="tb-btn tb-icon tb-nav"
        type="button"
        title="后退"
        aria-label="后退"
        :disabled="!history.canBack"
        @click="emit('back')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M10 3.5 L5.5 8 L10 12.5" />
          <path d="M5.5 8 H12.5" />
        </svg>
      </button>

      <button
        class="tb-btn tb-icon tb-nav"
        type="button"
        title="前进"
        aria-label="前进"
        :disabled="!history.canForward"
        @click="emit('forward')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 3.5 L10.5 8 L6 12.5" />
          <path d="M10.5 8 H3.5" />
        </svg>
      </button>
    </div>

    <div class="titlebar-drag">
      <span v-if="sessionTitle" class="tb-session" :title="sessionTitle">{{ sessionTitle }}</span>
      <SessionMenu v-if="sessionTitle" />
    </div>

    <div class="titlebar-right">
      <TopActions />

      <template v-if="shell">
        <button class="tb-btn tb-win" type="button" title="最小化" aria-label="最小化" @click="shell?.minimize()">
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6 H10" /></svg>
        </button>
        <button
          class="tb-btn tb-win"
          type="button"
          :title="maximized ? '还原' : '最大化'"
          :aria-label="maximized ? '还原窗口' : '最大化窗口'"
          @click="toggleMaximize"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <rect v-if="!maximized" x="2.5" y="2.5" width="7" height="7" rx="1.4" />
            <template v-else>
              <rect x="2.5" y="4.2" width="5.3" height="5.3" rx="1.2" />
              <path d="M4.2 4.2 V2.5 H9.5 V7.8 H7.8" />
            </template>
          </svg>
        </button>
        <button class="tb-btn tb-win tb-close" type="button" title="关闭" aria-label="关闭" @click="shell?.close()">
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3 L9 9 M9 3 L3 9" /></svg>
        </button>
      </template>
    </div>
  </header>
</template>
