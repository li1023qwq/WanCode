<script setup lang="ts">
// 新建会话弹窗：目录、标题、模型都能选。
//
// 目录写错引擎也会照建：会话建出来了，但权限、表单、技能全 404 ——
// 是个用不了的半截会话。所以提交前先探一次目录（fs/list 对不存在的目录回 404）。
import { computed, nextTick, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { useModels } from '../composables/models'
import { useEngine } from '../composables/engine'
import { useWorkspaces } from '../composables/workspaces'
import Icon from './Icon.vue'
import SelectMenu from './SelectMenu.vue'

const props = withDefaults(defineProps<{ open: boolean; directory?: string }>(), {
  directory: '',
})
const emit = defineEmits<{ close: []; created: [directory: string] }>()

const { labeledModels, defaultModel, refreshCatalog } = useModels()
const { newSession } = useEngine()
const { active, defaultPath } = useWorkspaces()

const dir = ref('')
const title = ref('')
/** 选中的模型：`providerID/id`；空串表示用引擎默认。 */
const modelKey = ref('')
const busy = ref(false)
const error = ref('')
const dirInput = ref<HTMLInputElement | null>(null)

const modelOptions = computed(() =>
  labeledModels.value.map(m => ({
    key: `${m.providerID}/${m.id}`,
    label: m.label,
    providerID: m.providerID,
    id: m.id,
  })),
)

// SelectMenu 要 { value, label }，这里把 key 映射成 value，头部加默认项。
const modelSelectOptions = computed(() => [
  { label: '默认模型', value: '' },
  ...modelOptions.value.map(m => ({ label: m.label, value: m.key })),
])

watch(
  () => props.open,
  async open => {
    if (!open) return
    dir.value = props.directory || defaultPath.value || ''
    title.value = ''
    error.value = ''
    modelKey.value = defaultModel.value
      ? `${defaultModel.value.providerID}/${defaultModel.value.id}`
      : ''
    // 模型目录可能还没拉过（比如引擎刚起来）
    void refreshCatalog()
    await nextTick()
    dirInput.value?.focus()
  },
)

/** 选目录：走系统选择框，不让人手打路径。 */
async function pickDirectory() {
  const picked = await invoke<string[]>('pick_paths', { mode: 'directory' }).catch(() => [] as string[])
  if (picked.length) dir.value = picked[0]
}

function close() {
  if (busy.value) return
  emit('close')
}

async function submit() {
  if (busy.value) return
  const target = dir.value.trim()
  if (!target) {
    error.value = '请填写项目目录'
    return
  }
  busy.value = true
  error.value = ''
  try {
    // 目录不存在时引擎照样建会话，之后权限/表单/技能全 404 —— 先探一次挡住
    await invoke('list_files', { directory: target, path: null })
    const picked = modelOptions.value.find(m => m.key === modelKey.value)
    // 先切工作区再建会话：否则工作区切换的清理会把刚建好的会话又收掉
    if (active.value !== target) {
      active.value = target
      await nextTick()
    }
    const id = await newSession({
      directory: target,
      title: title.value.trim(),
      model: picked ? { id: picked.id, providerID: picked.providerID } : undefined,
    })
    if (!id) {
      error.value = '创建会话失败，请重试'
      return
    }
    emit('created', target)
  } catch {
    error.value = '这个目录不存在或无法访问，请重新选择'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="props.open"
      class="overlay"
      role="dialog"
      aria-modal="true"
      aria-label="新建会话"
      @click.self="close"
      @keydown.esc="close"
    >
      <div class="dialog">
        <header class="head">
          <div class="head-text">
            <h3 class="title">新建会话</h3>
            <p class="sub">会话会归到所选目录下，之后侧边栏按目录分组显示。</p>
          </div>
          <button class="icon-btn" title="关闭" @click="close">
            <Icon name="close" :size="14" />
          </button>
        </header>

        <div class="body">
          <label class="label" for="ns-dir">项目目录</label>
          <div class="dir-row">
            <input
              id="ns-dir"
              ref="dirInput"
              v-model="dir"
              class="control"
              type="text"
              placeholder="例如 D:\projects\my-app"
              spellcheck="false"
              @keyup.enter="submit"
            />
            <button class="btn" :disabled="busy" @click="pickDirectory">选择…</button>
          </div>

          <label class="label" for="ns-title">标题（可选）</label>
          <input
            id="ns-title"
            v-model="title"
            class="control"
            type="text"
            placeholder="给这次会话起个名字"
            @keyup.enter="submit"
          />

          <label class="label" for="ns-model">模型</label>
          <SelectMenu
            v-model="modelKey"
            :options="modelSelectOptions"
            label="模型"
            placeholder="默认模型"
          />

          <p v-if="error" class="error">{{ error }}</p>
        </div>

        <footer class="foot">
          <button class="btn" :disabled="busy" @click="close">取消</button>
          <button class="btn primary" :disabled="busy" @click="submit">
            <Icon v-if="busy" name="loader" :size="12" />
            {{ busy ? '创建中' : '创建' }}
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
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 32%);
  animation: fade 140ms ease;
}
.dialog {
  width: 100%;
  max-width: 460px;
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
  align-items: flex-start;
  gap: 12px;
  padding: 16px 18px 12px;
  border-bottom: 1px solid var(--stroke);
}
.head-text { flex: 1; min-width: 0; }
.title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-1);
}
.sub {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-3);
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: var(--cursor-pointer);
}
.icon-btn:hover { background: var(--inset); color: var(--text-1); }

.body {
  padding: 14px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.label {
  margin-top: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-3);
}
.dir-row {
  display: flex;
  gap: 6px;
}
.dir-row .control { flex: 1; min-width: 0; }
.control {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  user-select: text;
  outline: none;
  transition: border-color 120ms ease;
}
.control:focus { border-color: var(--accent); }
select.control {
  cursor: var(--cursor-pointer);
  appearance: none;
}
.error {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--danger);
}

.foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 18px 14px;
  border-top: 1px solid var(--stroke);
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
