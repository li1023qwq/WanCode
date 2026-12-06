<script setup lang="ts">
// 右侧停靠面板：标签条 + 当前面板内容。
//
// 标签是实例：同一种面板可以重复新建，有重复时标题自动带序号（终端 1 / 终端 2）。
// 面板自己的两种尺寸形态（分栏 / 整屏）放在头部右上角。
//
// 面板内容用 v-show 常驻：切标签只是隐藏，不销毁。终端的 PTY 生命周期必须跟着
// 「标签关闭」而不是「切走」，否则看一眼文件就会把正在跑的命令杀掉。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { paneDef, usePanels, type PaneKey } from '../composables/panels'
import { useWorkspaces } from '../composables/workspaces'
import { useEngine } from '../composables/engine'
import FilesPane from './FilesPane.vue'
import DiffPane from './DiffPane.vue'
import TerminalPane from './TerminalPane.vue'
import PanelResizer from './PanelResizer.vue'
import Icon from './Icon.vue'

const panels = usePanels()
const { active: workspace } = useWorkspaces()
const { sessionId } = useEngine()

/** 文件面板看的是当前工作区目录。 */
const directory = computed(() => workspace.value ?? '')

/** 新建面板的菜单：列出此刻能开的面板。 */
const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)

/** 点击别处就把菜单收起来。 */
function onDocClick(e: MouseEvent) {
  if (!menuOpen.value) return
  if (menuRoot.value?.contains(e.target as Node)) return
  menuOpen.value = false
}

function onDocKey(e: KeyboardEvent) {
  if (e.key === 'Escape') menuOpen.value = false
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onDocKey)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onDocKey)
})

/** 从菜单里加一个面板实例。 */
function addTab(key: PaneKey) {
  panels.open(key)
  menuOpen.value = false
}

/** 标签条上每个标签的说明文字。 */
function hint(key: PaneKey): string {
  return paneDef(key)?.hint ?? ''
}
</script>

<template>
  <aside class="side-panel" :class="{ 'is-full': panels.full }" aria-label="工作面板">
    <!-- 手柄贴在面板左缘：往左拖 = 面板变宽 -->
    <PanelResizer
      v-if="!panels.full"
      edge="left"
      :min="320"
      :max="900"
      :fallback="420"
      storage-key="wancode.sideWidth"
      css-var="--side-w"
      label="调节面板宽度"
    />

    <header class="panel-head">
      <div class="panel-tabs" role="tablist" aria-label="面板标签">
        <div v-for="tab in panels.tabs" :key="tab.id" class="tab-wrap">
          <button
            type="button"
            role="tab"
            class="tab"
            :class="{ on: panels.active === tab.id }"
            :aria-selected="panels.active === tab.id"
            :title="hint(tab.key)"
            @click="panels.select(tab.id)"
          >
            <Icon :name="paneDef(tab.key)?.icon ?? 'spark'" :size="13" />
            <span>{{ panels.tabTitles.get(tab.id) }}</span>
          </button>
          <button
            type="button"
            class="tab-close"
            :aria-label="`关闭${panels.tabTitles.get(tab.id)}`"
            title="关闭标签"
            @click="panels.closeTab(tab.id)"
          >
            <Icon name="close" :size="10" />
          </button>
        </div>
      </div>

      <div class="panel-tools">
        <!-- 新建面板 -->
        <div ref="menuRoot" class="menu-root">
          <button
            type="button"
            class="tool"
            title="新建面板"
            aria-label="新建面板"
            :aria-expanded="menuOpen"
            @click.stop="menuOpen = !menuOpen"
          >
            <Icon name="plus" :size="13" />
          </button>
          <div v-if="menuOpen" class="menu" role="menu">
            <button
              v-for="pane in panels.available"
              :key="pane.key"
              type="button"
              role="menuitem"
              class="menu-item"
              :title="pane.hint"
              @click="addTab(pane.key)"
            >
              <Icon :name="pane.icon" :size="13" />
              <span>{{ pane.title }}</span>
              <span v-if="pane.shortcut" class="key">{{ pane.shortcut.label }}</span>
            </button>
          </div>
        </div>

        <!-- 分屏 / 整屏 -->
        <button
          type="button"
          class="tool"
          :class="{ on: !panels.full }"
          title="分栏面板"
          aria-label="分栏显示面板"
          :aria-pressed="!panels.full"
          @click="panels.setMode(false)"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="1.8" y="3" width="12.4" height="10" rx="2" />
            <path d="M10 3 V13" />
          </svg>
        </button>
        <button
          type="button"
          class="tool"
          :class="{ on: panels.full }"
          title="整屏面板"
          aria-label="整屏显示面板"
          :aria-pressed="panels.full"
          @click="panels.setMode(true)"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="1.8" y="3" width="12.4" height="10" rx="2" />
            <path d="M6.4 3 V13" />
          </svg>
        </button>
      </div>
    </header>

    <!-- 面板内容：v-show 常驻，切标签不销毁终端 -->
    <div class="panel-body">
      <div
        v-for="tab in panels.tabs"
        v-show="panels.active === tab.id"
        :key="tab.id"
        class="panel-pane"
      >
        <FilesPane
          v-if="tab.key === 'files'"
          :directory="directory"
          :session-id="sessionId"
        />
        <DiffPane v-else-if="tab.key === 'diff'" />
        <TerminalPane v-else-if="tab.key === 'terminal'" />
      </div>
    </div>
  </aside>
</template>

<style scoped>
.side-panel {
  position: relative;
  flex: none;
  width: var(--side-w, 420px);
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-left: 1px solid var(--stroke);
  background: var(--canvas);
}
.side-panel.is-full {
  /* 整屏形态接管内容区剩余宽度（画布在 App.vue 里让位） */
  flex: 1 1 auto;
  width: auto;
  border-left: 0;
}

.panel-head {
  flex: none;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  border-bottom: 1px solid var(--stroke);
}
.panel-tabs {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
}
.panel-tools {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.tab-wrap {
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border-radius: var(--radius-sm);
}
.tab-wrap:hover { background: var(--inset); }
.tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: var(--cursor-default);
}
.tab:hover { color: var(--text-1); }
.tab.on {
  background: var(--accent-soft);
  color: var(--accent);
}
.tab-close {
  display: inline-grid;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-3);
  cursor: var(--cursor-default);
  opacity: 0;
}
.tab-wrap:hover .tab-close,
.tab-close:focus-visible { opacity: 1; }
.tab-close:hover { background: var(--stroke); color: var(--text-1); }

.tool {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: var(--cursor-default);
}
.tool:hover { background: var(--accent-soft); color: var(--text-1); }
.tool.on { color: var(--accent); }
.tool svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
}

/* 新建面板的菜单 */
.menu-root { position: relative; }
.menu {
  position: absolute;
  top: 26px;
  right: 0;
  z-index: 30;
  min-width: 168px;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: var(--cursor-default);
}
.menu-item:hover { background: var(--accent-soft); }
.menu-item .key {
  margin-left: auto;
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 10.5px;
  color: var(--text-3);
}

.panel-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.panel-pane {
  flex: 1;
  min-height: 0;
  display: flex;
}
/* 面板自己管宽度：文件面板与终端面板铺满整块，不再按各自的固定宽度站桩 */
.panel-pane :deep(.pane) {
  width: 100%;
  flex: 1;
  border-left: 0;
}
</style>
