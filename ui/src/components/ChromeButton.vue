<script setup lang="ts">
// 通用小按钮：默认 32px 方块 + Lucide 图标，也可以用 slot 塞任意内容。
import Icon from './Icon.vue'

const props = withDefaults(
  defineProps<{
    /** 图标名；用 slot 传自定义内容时可省略 */
    icon?: string
    /** 无障碍名称；tooltip 开启时也作为提示文案 */
    title: string
    /** 选中态 */
    active?: boolean
    /** 不可用（如后退/前进没有历史可走） */
    disabled?: boolean
    /** 图标像素尺寸 */
    size?: number
    /** 按钮方块边长 */
    box?: number
    /** 自定义浮层提示（替代系统 title，悬停即出） */
    tooltip?: boolean
  }>(),
  { size: 16, box: 32 },
)

const emit = defineEmits<{ activate: [e: MouseEvent] }>()
</script>

<template>
  <button
    type="button"
    class="chrome-btn ui-tip-host"
    :class="{ active }"
    :style="{ '--btn-size': props.box + 'px' }"
    :title="tooltip ? undefined : title"
    :aria-label="title"
    :disabled="disabled"
    @click="emit('activate', $event)"
  >
    <slot>
      <Icon v-if="icon" :name="icon" :size="size" />
    </slot>
    <span v-if="tooltip" class="ui-tip" role="tooltip">{{ title }}</span>
  </button>
</template>

<style scoped>
.chrome-btn {
  width: var(--btn-size, 32px);
  height: var(--btn-size, 32px);
  display: grid;
  place-items: center;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text-2);
  cursor: var(--cursor-default);
  transition: background 140ms ease, color 140ms ease;
}
.chrome-btn:hover:not(:disabled) {
  background: var(--inset);
  color: var(--text-1);
}
.chrome-btn.active {
  background: var(--accent-soft);
  color: var(--accent);
}
.chrome-btn.close:hover:not(:disabled) {
  background: var(--danger);
  color: #fff;
}
.chrome-btn:disabled {
  color: var(--text-3);
  opacity: 0.45;
}
.chrome-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
