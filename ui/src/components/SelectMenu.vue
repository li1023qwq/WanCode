<script setup lang="ts">
// 自定义下拉：原生 <select> 展开后的选项列表是操作系统渲染的，CSS 美化不了，
// 所以这里自己接管控件的展开 / 选项 / 键盘导航，外观全走主题令牌。
//
// 用法与 <select> 对齐：v-model + options，空串 value 当占位项。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Icon from './Icon.vue'

export interface SelectOption {
  label: string
  value: string
}

const props = defineProps<{
  modelValue: string
  options: SelectOption[]
  label?: string
  placeholder?: string
  disabled?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'change', value: string): void
}>()

const open = ref(false)
const root = ref<HTMLElement | null>(null)

const current = computed(
  () => props.options.find((o) => o.value === props.modelValue)?.label ?? props.placeholder ?? '',
)

function choose(value: string) {
  emit('update:modelValue', value)
  emit('change', value)
  open.value = false
}

function toggle() {
  if (props.disabled) return
  open.value = !open.value
}

function onKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  if (event.key === 'Escape') {
    open.value = false
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  if (!open.value) {
    open.value = true
    return
  }
  const index = props.options.findIndex((o) => o.value === props.modelValue)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const next = props.options[(index + delta + props.options.length) % props.options.length]
  if (next) choose(next.value)
}

function onDocMousedown(event: MouseEvent) {
  if (root.value && !root.value.contains(event.target as Node)) open.value = false
}

watch(open, (isOpen) => {
  if (isOpen) document.addEventListener('mousedown', onDocMousedown)
  else document.removeEventListener('mousedown', onDocMousedown)
})

onBeforeUnmount(() => document.removeEventListener('mousedown', onDocMousedown))
</script>

<template>
  <div
    ref="root"
    class="sselect"
    :class="{ disabled }"
    :aria-expanded="open"
    :aria-label="label"
    tabindex="0"
    role="listbox"
    @keydown="onKeydown"
  >
    <button
      type="button"
      class="sselect-trigger"
      :disabled="disabled"
      aria-haspopup="listbox"
      @click="toggle"
    >
      {{ current }}
      <Icon name="chevron-down" :size="14" class="sselect-caret" />
    </button>
    <ul v-if="open" class="sselect-menu" role="presentation">
      <li
        v-for="opt in options"
        :key="opt.value"
        class="sselect-option"
        :class="{ on: opt.value === modelValue }"
        role="option"
        :aria-selected="opt.value === modelValue"
        @click="choose(opt.value)"
      >
        <span class="sselect-option-label">{{ opt.label }}</span>
        <Icon v-if="opt.value === modelValue" name="check" :size="14" />
      </li>
    </ul>
  </div>
</template>

<style scoped>
.sselect {
  position: relative;
  flex-shrink: 0;
  outline: none;
}
.sselect.disabled {
  opacity: 0.5;
}
.sselect-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-width: 150px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
  outline: none;
  cursor: var(--cursor-pointer);
  transition: border-color 120ms ease, background-color 120ms ease;
}
.sselect-trigger:disabled {
  cursor: not-allowed;
}
.sselect-trigger:hover:not(:disabled) {
  border-color: var(--stroke-strong);
  background-color: color-mix(in srgb, var(--inset) 70%, var(--accent-soft));
}
.sselect:focus-visible .sselect-trigger {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.sselect-caret {
  flex-shrink: 0;
  color: var(--text-2);
  transition: transform 140ms ease;
}
.sselect[aria-expanded='true'] .sselect-caret {
  transform: rotate(180deg);
}
.sselect-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  max-height: 260px;
  min-width: 100%;
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  list-style: none;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
}
.sselect-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 30px;
  padding: 0 10px;
  border-radius: 6px;
  color: var(--text-1);
  font-size: 12.5px;
  cursor: var(--cursor-pointer);
  white-space: nowrap;
}
.sselect-option-label {
  overflow: hidden;
  text-overflow: ellipsis;
}
.sselect-option:hover {
  background: color-mix(in srgb, var(--accent-soft) 80%, transparent);
  color: var(--accent);
}
.sselect-option.on {
  color: var(--accent);
  font-weight: 600;
}
</style>
