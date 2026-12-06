<script setup lang="ts">
// 第三方声明 / OpenCode 许可证的查看器。
//
// 正文由后端随包带出（编译进二进制），不依赖磁盘上还有没有这个文件。
// 打开时现取一次，取完就留着，第二次打开不用再等。
import { ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import Icon from './Icon.vue'
import { friendlyError } from '../composables/errors'

const props = defineProps<{
  open: boolean
  /** notice = 第三方声明，license = OpenCode 许可证 */
  kind: 'notice' | 'license'
}>()

const emit = defineEmits<{ close: [] }>()

const TITLES: Record<'notice' | 'license', string> = {
  notice: '第三方声明',
  license: 'OpenCode 许可证',
}

const text = ref('')
const loading = ref(false)
const failed = ref<string | null>(null)

watch(
  () => [props.open, props.kind] as const,
  async ([open, kind]) => {
    if (!open) return
    loading.value = true
    failed.value = null
    try {
      text.value = await invoke<string>('legal_text', { kind })
    } catch (e) {
      text.value = ''
      failed.value = friendlyError(e, '读取失败')
    } finally {
      loading.value = false
    }
  },
  { immediate: true },
)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="props.open"
      class="overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="TITLES[props.kind]"
      @click.self="emit('close')"
      @keydown.esc="emit('close')"
    >
      <div class="dialog">
        <header class="head">
          <span class="mark"><Icon name="file" :size="16" /></span>
          <h3 class="title">{{ TITLES[props.kind] }}</h3>
          <button class="close" type="button" aria-label="关闭" @click="emit('close')">
            <Icon name="close" :size="14" />
          </button>
        </header>

        <div class="body">
          <p v-if="loading" class="state">正在读取…</p>
          <p v-else-if="failed" class="state error">{{ failed }}</p>
          <pre v-else class="doc">{{ text }}</pre>
        </div>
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
  max-width: 640px;
  max-height: 80vh;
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
  padding: 16px 18px;
  border-bottom: 1px solid var(--stroke);
}
.mark {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
}
.title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-1);
}
.close {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  margin-left: auto;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: var(--cursor-pointer);
}
.close:hover { background: var(--inset); color: var(--text-1); }

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 18px 20px;
}
.state {
  margin: 0;
  font-size: 13px;
  color: var(--text-3);
}
.state.error { color: var(--danger); }
.doc {
  margin: 0;
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.75;
  color: var(--text-2);
  white-space: pre-wrap;
  word-break: break-word;
}

@keyframes fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
</style>
