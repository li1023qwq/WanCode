<script setup lang="ts">
// 顶栏：左侧主菜单 + 应用名 + 当前页面，右侧面板功能键 + 窗口控制按钮。
// 中间留一块空白区域负责拖拽与双击最大化。
//
// 会话 ⋯ 菜单：贴在会话标题右边，工作区页开着会话时才出现（跟 Electron 版一个位置）。
// 面板功能键：右簇排在窗口三键左边，点击语义是「聚焦/收合」；
// 「+」弹菜单，每次点击都新建一个面板实例（终端 1 / 终端 2 这样多开）。
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import ChromeButton from './ChromeButton.vue'
import { useEngine } from '../composables/engine'
import { useShortTitle } from '../composables/session-title'

type View = 'home' | 'workspace' | 'settings'

const props = defineProps<{
  current: string
  view?: View
  sidebar?: boolean
  inspector?: boolean
  /** 视图历史里还有更早的一项，可以后退 */
  canBack?: boolean
  /** 退过之后还能再前进 */
  canForward?: boolean
}>()
const emit = defineEmits<{
  navigate: [v: View]
  'update:sidebar': [v: boolean]
  'update:inspector': [v: boolean]
  back: []
  forward: []
  about: []
}>()

const win = getCurrentWindow()

// —— 顶栏 session/会话短标题摘要 ——
const { current: sessionTitle } = useEngine()
const { shortTitle } = useShortTitle(() => sessionTitle()?.title || '')

const maximized = ref(false)


/* ---------- 面板功能键与「新建面板」菜单 ---------- */

/** 新建面板的菜单：列出此刻能开的面板，点击即新开一个实例。 */
const addOpen = ref(false)

/* ---------- 窗口 ---------- */


async function refreshWindowState() {
  maximized.value = await win.isMaximized().catch(() => false)
}

async function maximize() {
  await win.isMaximized().then(m => (m ? win.unmaximize() : win.maximize()))
  await refreshWindowState()
}

const drag = (e: MouseEvent) => {
  // 只响应左键
  if (e.button === 0) void win.startDragging()
}

/* ---------- 两个弹层的外部点击与 Esc ---------- */

function onDocPointerDown(event: PointerEvent) {
  const el = event.target as Element | null
  if (addOpen.value && !el?.closest?.('.add-menu')) addOpen.value = false
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (!addOpen.value) return
  addOpen.value = false
  event.preventDefault()
  event.stopPropagation()
}

// 切页面时把弹层收掉，别让菜单悬在别的视图上
watch(
  () => props.view,
  () => {
    addOpen.value = false
  },
)

let unlistenResized: (() => void) | undefined

onMounted(async () => {
  document.addEventListener('pointerdown', onDocPointerDown, true)
  window.addEventListener('keydown', onGlobalKeydown, true)
  await refreshWindowState()
  unlistenResized = await win.onResized(() => {
    void refreshWindowState()
  })
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown, true)
  window.removeEventListener('keydown', onGlobalKeydown, true)
  unlistenResized?.()
})
</script>

<template>
  <header class="titlebar">
    <div class="left">

      <!-- 设置页的侧边栏固定展开，不提供收起入口 -->
      <ChromeButton
        v-if="view === 'workspace'"
        class="panel-toggle"
        icon="panel"
        :title="sidebar ? '收起侧边栏' : '展开侧边栏'"
        :active="sidebar"
        :size="17"
        :box="34"
        tooltip
        @activate="emit('update:sidebar', !sidebar)"
      />

      <!-- 视图历史：后退 / 前进（Alt+← / Alt+→） -->
      <span class="sep history-sep" />
      <ChromeButton
        icon="back"
        title="后退（Alt+←）"
        :size="17"
        :box="32"
        :disabled="!canBack"
        @activate="emit('back')"
      />
      <ChromeButton
        icon="chevron"
        title="前进（Alt+→）"
        :size="17"
        :box="32"
        :disabled="!canForward"
        @activate="emit('forward')"
      />
      <span
        class="short-title"
        :title="sessionTitle()?.title"
        v-if="shortTitle && view === 'workspace' && current"
      >{{ shortTitle }}</span>
    </div>

    <!-- 中部空白：拖拽 + 双击最大化（避开两侧按钮，防误触） -->
    <div class="drag-area" @mousedown="drag" @dblclick="maximize" />

    <div class="right">
      <template v-if="view !== 'settings'">

        <ChromeButton
          icon="panel-right"
          :title="inspector ? '收起右侧边栏' : '展开右侧边栏'"
          :active="inspector"
          :size="17"
          :box="34"
          tooltip
          @activate="emit('update:inspector', !inspector)"
        />
        <!-- 应用级开关与窗口控制按钮之间隔一条线，避免和「最大化」方形图标混淆 -->
        <span class="sep" />
      </template>
      <ChromeButton icon="min" title="最小化" :size="15" :box="34" @activate="win.minimize()" />
      <ChromeButton
        :icon="maximized ? 'copy' : 'max'"
        :title="maximized ? '向下还原' : '最大化'"
        :size="15"
        :box="34"
        @activate="maximize"
      />
      <ChromeButton icon="close" title="关闭" class="close" :size="15" :box="34" @activate="win.close()" />
    </div>
  </header>
</template>

<style scoped>
.titlebar {
  height: var(--titlebar);
  display: flex;
  align-items: center;
  padding: 0 8px;
  flex-shrink: 0;
}
.left, .right {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

/* 竖分隔线 */
.sep {
  width: 1px;
  height: 14px;
  margin: 0 8px;
  background: var(--stroke);
  flex-shrink: 0;
}

/* 当前页面 */
.page-icon {
  color: var(--text-3);
  margin-right: 6px;
}
.page-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-2);
  white-space: nowrap;
}

/* 会话 ⋯ 菜单：贴在会话标题右边 */
.session-menu {
  position: relative;
  display: flex;
  align-items: center;
  margin-left: 2px;
}
.dots {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-3);
  cursor: default;
  transition: background 140ms ease, color 140ms ease;
}
.dots:hover,
.dots.open {
  background: var(--inset);
  color: var(--text-1);
}
.dots:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.dots svg {
  width: 15px;
  height: 15px;
  fill: currentColor;
}

/* 弹层：会话菜单左对齐下落，新建面板右对齐（贴着右簇边缘） */
.pop {
  position: absolute;
  top: calc(100% + 6px);
  z-index: 120;
  min-width: 176px;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 12px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 16px 40px rgba(0, 0, 0, 0.2);
  animation: menu-in 120ms ease both;
}
.session-pop { left: 0; }
.add-pop {
  right: 0;
  min-width: 200px;
}
.pop-item {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  white-space: nowrap;
  cursor: default;
}
.pop-item:hover,
.pop-item:focus-visible {
  background: var(--inset);
  outline: none;
}
.pop-item.danger { color: var(--danger); }
.pop-item .key {
  margin-left: auto;
  color: var(--text-3);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
}

@keyframes menu-in {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* 新建面板 */
.add-menu {
  position: relative;
  display: flex;
  align-items: center;
}

/* 侧边栏开关：无标题块时保持紧凑 */
.panel-toggle {
  margin-left: 0;
}

/* 视图历史：接在页面标题/侧栏开关后面，左边一条细线隔开 */
.history-sep {
  margin: 0 6px;
}

.drag-area {
  flex: 1;
  align-self: stretch;
  min-width: 16px;
}

.close:hover { background: var(--danger); color: #fff; }
</style>
