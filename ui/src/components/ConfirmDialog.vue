<script setup lang="ts">
// 危险操作确认框：删除会话这类动作不可撤销，删之前问一句。
//
// 打开时焦点落在「取消」上：手快按回车也不会删掉东西。
// Esc 等于取消。
import { nextTick, ref, watch } from 'vue'
import Icon from './Icon.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    message?: string
    /** 确认按钮上的字 */
    confirmText?: string
    /** 确认按钮是否用危险色 */
    danger?: boolean
    /** 操作进行中：确认按钮转圈且不可点 */
    busy?: boolean
  }>(),
  {
    title: '确认操作',
    message: '',
    confirmText: '确认',
    danger: true,
    busy: false,
  },
)

const emit = defineEmits<{ confirm: []; close: [] }>()

const cancelBtn = ref<HTMLButtonElement | null>(null)

function close() {
  if (props.busy) return
  emit('close')
}

function confirm() {
  if (props.busy) return
  emit('confirm')
}

// 打开时把焦点挪到「取消」：误按回车不会丢数据
watch(
  () => props.open,
  async open => {
    if (!open) return
    await nextTick()
    cancelBtn.value?.focus()
  },
)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="props.open"
      class="overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="props.title"
      @click.self="close"
      @keydown.esc="close"
    >
      <div class="dialog">
        <header class="head">
          <span class="mark" :class="{ calm: !props.danger }">
            <Icon :name="props.danger ? 'trash' : 'check'" :size="16" />
          </span>
          <h3 class="title">{{ props.title }}</h3>
        </header>

        <p v-if="props.message" class="message">{{ props.message }}</p>

        <footer class="foot">
          <button ref="cancelBtn" class="btn" :disabled="props.busy" @click="close">取消</button>
          <button
            class="btn"
            :class="props.danger ? 'danger' : 'primary'"
            :disabled="props.busy"
            @click="confirm"
          >
            <Icon v-if="props.busy" name="loader" :size="12" />
            {{ props.busy ? '处理中' : props.confirmText }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 210;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 32%);
  animation: fade 140ms ease;
}
.dialog {
  width: 100%;
  max-width: 420px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  box-shadow: 0 16px 48px rgb(0 0 0 / 22%);
  animation: rise 160ms ease;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 18px 0;
}
.mark {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 8px;
  background: rgba(201, 63, 56, 0.12);
  color: var(--danger);
}
.mark.calm {
  background: var(--accent-soft);
  color: var(--accent);
}
.title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-1);
}
.message {
  margin: 10px 18px 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-2);
}
.foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 18px;
}
.btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: var(--cursor-pointer);
  transition: color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.btn:hover:not(:disabled) { color: var(--text-1); border-color: var(--text-3); }
.btn:disabled { opacity: 0.5; cursor: var(--cursor-default); }
.btn.danger {
  color: #fff;
  background: var(--danger);
  border-color: transparent;
}
.btn.danger:hover:not(:disabled) { color: #fff; opacity: 0.9; }
.btn.primary {
  color: #fff;
  background: var(--accent);
  border-color: transparent;
}
.btn.primary:hover:not(:disabled) { color: #fff; opacity: 0.9; }

@keyframes fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
</style>
