<script setup lang="ts">
// 应用自己的右键菜单：替代 WebView2 自带的那份（里面带着「检查」「在新标签页打开」这类
// 调试 / 跳浏览器的入口）。菜单内容在 composables/contextMenu.ts 里按右键落点生成。
//
// 焦点纪律：mousedown 时不收起菜单也不转移焦点，编辑类动作（剪切/复制/粘贴）必须
// 作用在打开菜单之前正被输入的那个控件上。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useContextMenu } from '../composables/contextMenu'

const { state, close, onContextMenu } = useContextMenu()

const root = ref<HTMLElement | null>(null)

/**
 * 菜单贴着指针弹出，出视口时往回收。
 *
 * 高度按「条目 30px / 分隔线 9px（1 高 + 上下各 4 margin）+ 相邻 1px 间隙 +
 * 4px 内边距 + 1px 边框」估。估高只为把菜单别挤到屏幕底下，真正的裁切由 overflow 决定。
 */
const style = computed(() => {
  const width = 200
  const children = state.value.items.length
  const contentHeight = state.value.items.reduce((sum, item) => sum + (item.separator ? 9 : 30), 0)
  const height = contentHeight + Math.max(0, children - 1) + 8 + 2
  const x = Math.max(8, Math.min(state.value.x, window.innerWidth - width - 8))
  const y = Math.max(8, Math.min(state.value.y, window.innerHeight - height - 8))
  return { top: `${y}px`, left: `${x}px` }
})

function runItem(item: { run?: () => void }) {
  if (!item.run) return
  close()
  item.run()
}

function onPointerDown(event: PointerEvent) {
  if ((event.target as Element | null)?.closest?.('.app-ctx')) return
  close()
}

function onKeydown(event: KeyboardEvent) {
  // 挡掉开发者工具快捷键：F12 / Ctrl+Shift+I / Ctrl+Shift+C 会打开 WebView 检查器
  if (
    event.key === 'F12' ||
    (event.ctrlKey && event.shiftKey && (event.key === 'I' || event.key === 'i')) ||
    (event.ctrlKey && event.shiftKey && (event.key === 'C' || event.key === 'c')) ||
    (event.ctrlKey && event.shiftKey && (event.key === 'J' || event.key === 'j'))
  ) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.key === 'Escape') {
    close()
    event.preventDefault()
    return
  }
  // 用 enabledButtons() 而非静态列表：分隔线 / 置灰项天然被 :not(:disabled) 滤掉，
  // 焦点只会落在真正可用的动作上，方向键不会停在分隔线上。
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (keys.includes(event.key)) {
    const items = enabledButtons()
    if (!items.length) return
    const current = document.activeElement as HTMLButtonElement | null
    const index = items.indexOf(current as HTMLButtonElement)
    let next = index
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.length - 1
    else next = (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[Math.max(0, next)]?.focus()
    event.preventDefault()
    return
  }
  // Enter / Space 交给原生 button 的激活行为；这里只确保菜单开着时按键不落到别处。
  if (event.key === 'Enter' || event.key === ' ') {
    const active = document.activeElement
    if (active instanceof HTMLButtonElement && root.value?.contains(active)) {
      event.stopPropagation()
    }
  }
}

/** 菜单里当前可用的动作按钮，按 DOM 顺序。 */
function enabledButtons(): HTMLButtonElement[] {
  return Array.from(root.value?.querySelectorAll<HTMLButtonElement>('.app-ctx-item:not(:disabled)') ?? [])
}

watch(
  () => state.value.open,
  async (open) => {
    if (!open) return
    await nextTick()
    root.value?.querySelector<HTMLButtonElement>('.app-ctx-item:not(:disabled)')?.focus()
  },
)

onMounted(() => {
  // 全局拦截右键：压掉 WebView2 默认菜单，需要动作时才弹自己的
  window.addEventListener('contextmenu', onContextMenu)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('contextmenu', onContextMenu)
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div v-if="state.open" ref="root" class="app-ctx" :style="style" role="menu" aria-label="操作">
      <template v-for="(item, index) in state.items" :key="index">
        <span v-if="item.separator" class="app-ctx-sep" role="separator" />
        <button
          v-else
          type="button"
          class="app-ctx-item"
          role="menuitem"
          :disabled="item.disabled"
          @mousedown.prevent
          @click="runItem(item)"
        >
          <span>{{ item.label }}</span>
          <span v-if="item.hint" class="app-ctx-hint">{{ item.hint }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.app-ctx {
  position: fixed;
  z-index: 200;
  min-width: 200px;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 10px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 16px 40px rgba(0, 0, 0, 0.2);
  animation: app-ctx-in 120ms ease both;
}

.app-ctx-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: var(--cursor-default);
  transition: background 120ms ease;
}

.app-ctx-item:hover:not(:disabled),
.app-ctx-item:focus-visible {
  background: var(--inset);
  outline: none;
}

.app-ctx-item:disabled {
  color: var(--text-3);
  opacity: 0.55;
}

.app-ctx-hint {
  color: var(--text-3);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
}

.app-ctx-sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--stroke);
}

@keyframes app-ctx-in {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
