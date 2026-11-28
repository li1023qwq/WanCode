<script setup lang="ts">
// 左侧导航栗：一列图标，悬停时右侧浮出一颗小提示气泡。
//
// 这一版是原生重写的。之前挂的是 LeiBox 的 fluid-tooltip（一个 1288x1080 的演示场景，
// 靠六轮字符串补丁改几何），悬停时右侧会滑出一颗会伸缩、裁切文字的大胶囊，气泡太重、
// 会盖住旁边的内容。现在换成安静的小标签：只报名字和键位，不动布局、不遮挡。
//
// 版本号不再占一格：应用版本在「关于 WanCode」弹窗里，导航栗只放能立刻生效的动作。
import { computed } from "vue"
import { useThemeStore } from "../stores/theme"

const emit = defineEmits<{
  (e: "sessions"): void
  (e: "settings"): void
  (e: "about"): void
}>()

const theme = useThemeStore()

interface RailItem {
  id: "theme" | "sessions" | "settings" | "about"
  label: string
  hint?: string
  glyph: string
}

const items = computed<RailItem[]>(() => [
  { id: "theme", label: theme.label, hint: "Ctrl+1", glyph: themeGlyph.value },
  { id: "sessions", label: "会话", hint: "Ctrl+2", glyph: "sessions" },
  { id: "settings", label: "设置", hint: "Ctrl+3", glyph: "settings" },
  { id: "about", label: "关于", glyph: "about" },
])

/** 主题键跟着当前档位换图形：太阳 / 月亮 / 显示器 */
const themeGlyph = computed(() => {
  if (theme.mode === "light") return "sun"
  if (theme.mode === "dark") return "moon"
  return "auto"
})

function run(item: RailItem) {
  if (item.id === "theme") {
    theme.cycle()
    return
  }
  if (item.id === "sessions") emit("sessions")
  if (item.id === "settings") emit("settings")
  if (item.id === "about") emit("about")
}
</script>

<template>
  <nav class="nav-rail" aria-label="主导航">
    <button
      v-for="item in items"
      :key="item.id"
      type="button"
      class="rail-btn"
      :title="item.label"
      :aria-label="item.label"
      @click="run(item)"
    >
      <svg v-if="item.glyph === 'sun'" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="3.4" />
        <path d="M10 2.4v2M10 15.6v2M2.4 10h2M15.6 10h2M4.6 4.6l1.4 1.4M14 14l1.4 1.4M15.4 4.6L14 6M6 14l-1.4 1.4" />
      </svg>
      <svg v-else-if="item.glyph === 'moon'" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M16.4 12.3A7 7 0 0 1 7.7 3.6a7 7 0 1 0 8.7 8.7Z" />
      </svg>
      <svg v-else-if="item.glyph === 'auto'" viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2.8" y="3.6" width="14.4" height="9.6" rx="1.8" />
        <path d="M7 16.4h6M10 13.2v3.2" />
      </svg>
      <svg v-else-if="item.glyph === 'sessions'" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3.2 5.4a2 2 0 0 1 2-2h9.6a2 2 0 0 1 2 2v6.2a2 2 0 0 1-2 2H8.4L4.6 16v-3.1a2 2 0 0 1-1.4-2Z" />
      </svg>
      <svg v-else-if="item.glyph === 'settings'" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="2.6" />
        <path d="M10 3.2v1.6M10 15.2v1.6M3.2 10h1.6M15.2 10h1.6M5.2 5.2l1.1 1.1M13.7 13.7l1.1 1.1M14.8 5.2l-1.1 1.1M6.3 13.7l-1.1 1.1" />
      </svg>
      <svg v-else viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.4" />
        <path d="M10 8.2v5M10 6.2v.6" />
      </svg>

      <span class="rail-tip" role="tooltip">
        <span class="rail-tip-label">{{ item.label }}</span>
        <kbd v-if="item.hint" class="rail-tip-key">{{ item.hint }}</kbd>
      </span>
    </button>
  </nav>
</template>

<style scoped>
.nav-rail {
  flex: none;
  width: 52px;
  position: relative;
  z-index: 22;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding-top: var(--sp-3);
  background: var(--chrome-surface);
  border-right: 1px solid var(--chrome-border);
}

.rail-btn {
  position: relative;
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text-faint);
  cursor: pointer;
  transition:
    color var(--dur-1) var(--ease),
    background var(--dur-1) var(--ease),
    border-color var(--dur-1) var(--ease);
}

.rail-btn svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.25;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.rail-btn:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.rail-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

/* 提示气泡：小标签，浮在右侧，不挤压也不遮挡正文 */
.rail-tip {
  position: absolute;
  left: calc(100% + 10px);
  top: 50%;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-panel) 97%, transparent);
  box-shadow: var(--shadow-pop);
  color: var(--text);
  font-size: var(--fs-caption);
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transform: translate(-4px, -50%);
  transition:
    opacity var(--dur-1) var(--ease),
    transform var(--dur-1) var(--ease);
}

.rail-btn:hover .rail-tip,
.rail-btn:focus-visible .rail-tip {
  opacity: 1;
  transform: translate(0, -50%);
}

.rail-tip-key {
  padding: 1px 5px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface-sunken, transparent);
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  line-height: 1.5;
}
</style>
