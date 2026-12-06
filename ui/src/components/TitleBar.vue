<script setup lang="ts">
// 顶栏：左侧主菜单 + 应用名 + 当前页面，右侧面板功能键 + 窗口控制按钮。
// 中间留一块空白区域负责拖拽与双击最大化。
//
// 会话 ⋯ 菜单：贴在会话标题右边，工作区页开着会话时才出现。
// 面板功能键：右簇排在窗口三键左边，点击语义是「聚焦/收合」；
// 「+」弹菜单，每次点击都新建一个面板实例（终端 1 / 终端 2 这样多开）。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import ChromeButton from './ChromeButton.vue'
import AppMenu from './AppMenu.vue'
import Icon from './Icon.vue'
import { useEngine } from '../composables/engine'
import { usePanels } from '../composables/panels'
import { useWorkspaces } from '../composables/workspaces'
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
  about: [payload?: { kind: 'notice' | 'license' }]
}>()

const win = getCurrentWindow()

// —— 顶栏 session/会话短标题摘要 ——
const { current: sessionTitle, closeSession } = useEngine()
const { shortTitle } = useShortTitle(() => sessionTitle()?.title || '')
const panels = usePanels()
const { copyPath, openFolder } = useWorkspaces()

/** 工作区页只有真开着会话才显示标题与 ⋯ 菜单。 */
const hasSession = computed(() => Boolean(sessionTitle()))

const maximized = ref(false)

/* ---------- 会话 ⋯ 菜单 ---------- */

/** 当前会话所在目录：复制路径与打开文件夹都跟着它。 */
const sessionDir = computed(() => sessionTitle()?.location?.directory ?? '')

const sessionOpen = ref(false)
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

async function copyWorkspacePath() {
  sessionOpen.value = false
  const dir = sessionDir.value
  if (!dir) return
  try {
    await copyPath(dir)
    copied.value = true
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => (copied.value = false), 1600)
  } catch {
    // 剪贴板不可用就当没点到，不打断用户
  }
}

async function revealWorkspace() {
  sessionOpen.value = false
  if (!sessionDir.value) return
  await openFolder(sessionDir.value).catch(() => {})
}

function refreshDirectory() {
  sessionOpen.value = false
  panels.requestRefresh('files')
}

/** 「关闭当前会话」= 离开，不是删除；会话数据仍在引擎里。 */
async function closeCurrentSession() {
  sessionOpen.value = false
  await closeSession()
}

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
  if (sessionOpen.value && !el?.closest?.('.session-menu')) sessionOpen.value = false
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (!addOpen.value && !sessionOpen.value) return
  addOpen.value = false
  sessionOpen.value = false
  event.preventDefault()
  event.stopPropagation()
}

// 切页面时把弹层收掉，别让菜单悬在别的视图上
watch(
  () => props.view,
  () => {
    addOpen.value = false
    sessionOpen.value = false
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
  clearTimeout(copiedTimer)
  unlistenResized?.()
})
</script>

<template>
  <header class="titlebar">
    <div class="left">
      <!-- 主菜单：☰ 打开 文件 / 编辑 / 查看 / 窗口 / 帮助 -->
      <AppMenu
        v-if="view"
        :view="view"
        :sidebar="sidebar"
        :inspector="inspector"
        @navigate="emit('navigate', $event)"
        @update:sidebar="emit('update:sidebar', $event)"
        @update:inspector="emit('update:inspector', $event)"
        @about="emit('about', $event)"
      />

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
        v-if="shortTitle && view === 'workspace' && hasSession"
      >{{ shortTitle }}</span>

      <!-- 会话 ⋯ 菜单：复制路径 / 打开文件夹 / 刷新目录 / 关闭会话 -->
      <div
        class="session-menu"
        v-if="shortTitle && view === 'workspace' && hasSession"
      >
        <button
          type="button"
          class="dots"
          :class="{ open: sessionOpen }"
          title="会话"
          aria-label="会话菜单"
          :aria-expanded="sessionOpen"
          aria-haspopup="menu"
          @mousedown.prevent
          @click="sessionOpen = !sessionOpen"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="3.5" cy="8" r=".75" />
            <circle cx="8" cy="8" r=".75" />
            <circle cx="12.5" cy="8" r=".75" />
          </svg>
        </button>

        <div v-if="sessionOpen" class="pop session-pop" role="menu" aria-label="会话菜单">
          <button
            type="button"
            class="pop-item"
            role="menuitem"
            @mousedown.prevent
            @click="copyWorkspacePath()"
          >
            {{ copied ? '已复制路径' : '复制工作区路径' }}
          </button>
          <button
            type="button"
            class="pop-item"
            role="menuitem"
            @mousedown.prevent
            @click="revealWorkspace()"
          >
            在资源管理器中打开
          </button>
          <button
            v-if="panels.sideOpen && panels.activeKey === 'files'"
            type="button"
            class="pop-item"
            role="menuitem"
            @mousedown.prevent
            @click="refreshDirectory()"
          >
            刷新目录
          </button>
          <button
            type="button"
            class="pop-item danger"
            role="menuitem"
            @mousedown.prevent
            @click="closeCurrentSession()"
          >
            关闭当前会话
          </button>
        </div>
      </div>
    </div>

    <!-- 中部空白：拖拽 + 双击最大化（避开两侧按钮，防误触） -->
    <div class="drag-area" @mousedown="drag" @dblclick="maximize" />

    <div class="right">
      <!-- 面板功能键：聚焦/收合；「+」每次新建一个面板实例（终端 1 / 终端 2 这样多开）。
           没有会话时整簇不出现，和旧版 TopActions 一致。 -->
      <div v-if="view === 'workspace' && hasSession && panels.available.length" class="add-menu">
        <ChromeButton
          v-for="pane in panels.available"
          :key="pane.key"
          :icon="pane.icon"
          :title="pane.shortcut ? `${pane.title} · ${pane.shortcut.label}` : pane.title"
          :active="panels.sideOpen && panels.activeKey === pane.key"
          :size="16"
          :box="34"
          tooltip
          @activate="panels.toggle(pane.key)"
        />
        <ChromeButton
          icon="plus"
          title="新建面板"
          :size="16"
          :box="34"
          tooltip
          @activate="addOpen = !addOpen"
        />
        <div v-if="addOpen" class="pop add-pop" role="menu" aria-label="新建面板">
          <button
            v-for="pane in panels.available"
            :key="pane.key"
            type="button"
            class="pop-item"
            role="menuitem"
            :title="pane.hint"
            @mousedown.prevent
            @click="addOpen = false; panels.open(pane.key)"
          >
            <Icon :name="pane.icon" :size="13" />
            <span>{{ pane.title }}</span>
            <span v-if="pane.shortcut" class="key">{{ pane.shortcut.label }}</span>
          </button>
        </div>
      </div>

      <!-- 右侧边栏只在工作区页有意义；首页与设置页不显示开关。
           开着会话才有那排面板键与右侧边栏，没会话时整簇不出现 -->
      <template v-if="view === 'workspace' && hasSession">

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

/* 会话短标题：跟着视图历史走，过长省略 */
.short-title {
  margin-left: 6px;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-2);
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
  cursor: var(--cursor-default);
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
  cursor: var(--cursor-default);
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
  gap: 2px;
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
