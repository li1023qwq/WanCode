<script setup lang="ts">
// 右侧停靠面板：标签条 + 当前 pane 的内容。
//
// 标签是实例：同一种 pane 可以重复新建，标题在有重复时自动带序号（终端 1 / 终端 2）。
// 面板自己的两种尺寸形态（分栏 / 整屏）放在头部右上角；没有标签时整块面板不渲染，
// 打开入口全部留在顶栏的 pane 键与 + 菜单，不再给空面板摆三张启动卡。
//
// 面板内容用 v-show 常驻：切标签只是隐藏，不销毁。终端的 PTY 生命周期必须跟着
// 「标签关闭」而不是「切走」，否则看一眼文件就会把正在跑的命令杀掉。
// 关到没有标签就等于关掉整块区域（panels store 里做）。
import { computed } from "vue"
import { usePanelsStore } from "../stores/panels"
import { usePanes } from "../panes/use-panes"
import type { PaneKey } from "../panes/registry"
import PaneIcon from "./PaneIcon.vue"
import PanelResizer from "./PanelResizer.vue"

const panels = usePanelsStore()
const { openTabs } = usePanes()

/** 同类型出现多次时补序号；只有一份时保持原味标题 */
const tabTitles = computed(() => {
  const totals = new Map<PaneKey, number>()
  for (const tab of openTabs.value) totals.set(tab.key, (totals.get(tab.key) ?? 0) + 1)
  const seen = new Map<PaneKey, number>()
  const titles = new Map<string, string>()
  for (const tab of openTabs.value) {
    const index = (seen.get(tab.key) ?? 0) + 1
    seen.set(tab.key, index)
    titles.set(tab.id, (totals.get(tab.key) ?? 0) > 1 ? `${tab.def.title} ${index}` : tab.def.title)
  }
  return titles
})
</script>

<template>
  <aside class="side-panel" :class="{ 'is-full': panels.full }" aria-label="工作面板">
    <PanelResizer
      v-if="!panels.full"
      edge="left"
      :min="380"
      :max="1040"
      :fallback="520"
      storage-key="wancode.sideWidth"
      css-var="--side-w"
      label="调节面板宽度"
    />

    <header class="panel-head">
      <div class="panel-tabs" role="tablist" aria-label="面板标签">
        <div v-for="tab in openTabs" :key="tab.id" class="panel-tab-wrap">
          <button
            type="button"
            role="tab"
            class="panel-tab"
            :class="{ 'is-active': panels.active === tab.id }"
            :aria-selected="panels.active === tab.id"
            :title="tab.def.hint"
            @click="panels.select(tab.id)"
          >
            <PaneIcon :name="tab.def.icon" :size="15" />
            <span>{{ tabTitles.get(tab.id) }}</span>
          </button>
          <button
            type="button"
            class="panel-tab-close"
            :aria-label="`关闭${tabTitles.get(tab.id)}`"
            title="关闭标签"
            @click="panels.closeTab(tab.id)"
          >
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3 L9 9 M9 3 L3 9" /></svg>
          </button>
        </div>
      </div>

      <div class="panel-tools">
        <button
          type="button"
          class="icon-btn icon-btn-ghost"
          :class="{ 'is-active': !panels.full }"
          title="分栏面板"
          aria-label="分栏显示面板"
          :aria-pressed="!panels.full"
          @mousedown.prevent
          @click="panels.setFull(false)"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="10" rx="2" /><path d="M10 3 V13" /></svg>
        </button>
        <button
          type="button"
          class="icon-btn icon-btn-ghost"
          :class="{ 'is-active': panels.full }"
          title="整屏面板"
          aria-label="整屏显示面板"
          :aria-pressed="panels.full"
          @mousedown.prevent
          @click="panels.setFull(true)"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="10" rx="2" /><path d="M6.4 3 V13" /></svg>
        </button>
      </div>
    </header>

    <div class="panel-body">
      <component
        :is="tab.def.component"
        v-for="tab in openTabs"
        v-show="panels.active === tab.id"
        :key="tab.id"
        class="panel-pane"
      />
    </div>
  </aside>
</template>

<style scoped>
.side-panel {
  position: relative;
  flex: none;
  width: var(--side-w, 520px);
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--chrome-border);
  border-radius: var(--r-lg);
  background: var(--chrome-surface);
  z-index: 16;
}

.side-panel.is-full {
  width: 100%;
}

/* 手柄在面板左缘，拖的是 --side-w（PanelResizer 的 edge="left"） */

.panel-head {
  flex: none;
  height: 40px;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 0 var(--sp-2);
  border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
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

.panel-tools .icon-btn {
  width: 24px;
  height: 24px;
}

.panel-tab-wrap {
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border-radius: var(--r-md);
}

.panel-tab-wrap:hover,
.panel-tab-wrap:focus-within {
  background: var(--bg-hover);
}

.panel-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: transparent;
  color: var(--text-dim);
  font-family: inherit;
  font-size: var(--fs-caption);
  padding: 5px var(--sp-2);
  border-radius: var(--r-sm);
  cursor: pointer;
  white-space: nowrap;
}

.panel-tab:hover {
  color: var(--text);
}

.panel-tab.is-active {
  color: var(--text);
  background: color-mix(in srgb, var(--bg-elevated) 80%, transparent);
}

.panel-tab-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-faint);
  cursor: pointer;
  opacity: 0;
}

.panel-tab-wrap:hover .panel-tab-close,
.panel-tab-close:focus-visible {
  opacity: 1;
}

.panel-tab-close svg {
  width: 9px;
  height: 9px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}

.panel-tab-close:hover {
  background: var(--bg-hover);
  color: var(--text);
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
}
</style>
