<script setup lang="ts">
// 右侧文件面板：工作区文件树 + 会话改动
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from './Icon.vue'
import FileTreeNode from './FileTreeNode.vue'
import { REASON_TEXT, useFiles } from '../composables/files'

const props = defineProps<{ directory: string; sessionId: string | null }>()

type Tab = 'files' | 'diffs'

const tab = ref<Tab>('files')
const query = ref('')
const {
  roots, loading, error, previewPath, preview, previewLoading,
  diffs, results, searching,
  load, openPath, search, loadDiffs, collapseAll, createAtRoot,
} = useFiles()

/** 当前展开看的改动：显示的是引擎给的补丁，不是文件内容。 */
const selectedDiff = ref<string | null>(null)
const selectedPatch = computed(() => {
  if (!selectedDiff.value) return null
  return diffs.value.find((d) => d.file === selectedDiff.value) ?? null
})

onMounted(() => {
  void load(props.directory)
  void loadDiffs(props.sessionId)
})

// 换工作区就重拉树，换会话就重拉改动
watch(
  () => props.directory,
  (dir) => {
    if (dir) void load(dir)
  },
)
watch(
  () => props.sessionId,
  (id) => {
    selectedDiff.value = null
    void loadDiffs(id)
  },
)

let searchTimer: ReturnType<typeof setTimeout> | null = null
function onSearch(value: string) {
  query.value = value
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void search(value), 200)
}

function refresh() {
  if (props.directory) void load(props.directory)
  void loadDiffs(props.sessionId)
}

/** 看某个改动的补丁。 */
function showDiff(file: string) {
  selectedDiff.value = file
}

/** 预览区：改动看补丁，文件看内容。 */
const previewTitle = computed(() => selectedPatch.value?.file ?? previewPath.value ?? '')
const previewVisible = computed(() => Boolean(selectedPatch.value) || Boolean(previewPath.value))

function closePreview() {
  selectedDiff.value = null
  previewPath.value = null
}
// 根级新建：文件与文件夹共用正式对话框，不走浏览器 prompt。
const creating = ref<'file' | 'directory' | null>(null)
const newName = ref('')
const createError = ref('')
const createBusy = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

function beginCreate(kind: 'file' | 'directory') {
  creating.value = kind
  newName.value = ''
  createError.value = ''
  void nextTick(() => nameInput.value?.focus())
}

function cancelCreate() {
  if (createBusy.value) return
  creating.value = null
  newName.value = ''
  createError.value = ''
}

async function submitCreate() {
  if (createBusy.value || !creating.value) return
  const kind = creating.value
  const name = newName.value.trim()
  if (!name) {
    createError.value = '先起个名字'
    return
  }
  createBusy.value = true
  createError.value = ''
  try {
    const res = await createAtRoot(name, kind)
    if (!res.ok) {
      createError.value = REASON_TEXT[res.reason ?? ''] ?? '创建失败'
      return
    }
    creating.value = null
    newName.value = ''
    if (kind === 'file' && res.path) void openPath(res.path)
  } finally {
    createBusy.value = false
  }
}

onBeforeUnmount(() => {
  cancelCreate()
})
</script>

<template>
  <aside class="pane">
    <div class="tabs">
      <button class="tab" :class="{ on: tab === 'files' }" @click="tab = 'files'">文件</button>
      <button class="tab" :class="{ on: tab === 'diffs' }" @click="tab = 'diffs'">
        改动
        <span v-if="diffs.length" class="count">{{ diffs.length }}</span>
      </button>
      <button class="refresh" title="刷新" @click="refresh">
        <Icon name="refresh" :size="13" />
      </button>
    </div>

    <!-- 文件树 -->
    <template v-if="tab === 'files'">
      <div class="search">
        <input
          :value="query"
          type="search"
          placeholder="搜索文件"
          @input="onSearch(($event.target as HTMLInputElement).value)"
        />
        <button
          v-if="!query.trim() && roots.length > 0"
          class="collapse-all"
          title="折叠全部目录"
          @click="collapseAll"
        >
          <Icon name="collapse" :size="13" />
        </button>
      </div>
      <div class="body">
        <p v-if="loading" class="hint">读取中…</p>
        <p v-else-if="error" class="hint">{{ error }}</p>
        <template v-else-if="query.trim()">
          <p v-if="searching" class="hint">搜索中…</p>
          <p v-else-if="!results.length" class="hint">没有匹配的文件</p>
          <div v-else class="list">
            <button
              v-for="item in results"
              :key="item.path"
              class="hit"
              @click="selectedDiff = null; void openPath(item.path)"
            >
              <Icon name="file" :size="12" />
              <span class="hit-name">{{ item.path }}</span>
            </button>
          </div>
        </template>
        <div v-else class="list">
          <button class="new-at-root" @click="beginCreate('file')">
            <Icon name="plus" :size="12" />
            <span>新建文件…</span>
          </button>
          <button class="new-at-root" @click="beginCreate('directory')">
            <Icon name="plus" :size="12" />
            <span>新建文件夹…</span>
          </button>
          <p v-if="!roots.length" class="hint empty">工作区是空的</p>
          <FileTreeNode v-for="node in roots" :key="node.path" :node="node" />
        </div>
      </div>
    </template>

    <!-- 会话改动 -->
    <template v-else>
      <div class="body">
        <p v-if="!diffs.length" class="hint">这个会话还没有改动文件</p>
        <div v-else class="list">
          <button
            v-for="d in diffs"
            :key="d.file"
            class="hit"
            :class="{ on: selectedDiff === d.file }"
            @click="showDiff(d.file)"
          >
            <span class="hit-name">{{ d.file }}</span>
            <span class="stat">
              <span class="add">+{{ d.additions }}</span>
              <span class="del">-{{ d.deletions }}</span>
            </span>
          </button>
        </div>
      </div>
    </template>

    <!-- 预览 -->
    <div v-if="previewVisible" class="preview">
      <div class="preview-head">
        <span class="preview-name">{{ previewTitle }}</span>
        <button class="preview-close" title="关闭预览" @click="closePreview">
          <Icon name="close" :size="12" />
        </button>
      </div>
      <div class="preview-body">
        <p v-if="previewLoading" class="hint">读取中…</p>
        <p v-else-if="preview?.kind === 'binary'" class="hint">二进制文件，不预览</p>
        <p v-else-if="preview?.kind === 'too-large'" class="hint">文件太大，不预览</p>
        <pre v-else-if="selectedPatch" class="patch"><code>{{ selectedPatch.patch }}</code></pre>
        <pre v-else-if="preview?.kind === 'text'" class="code"><code>{{ preview.text }}</code></pre>
      </div>
    </div>
  </aside>

  <Teleport to="body">
    <div
      v-if="creating"
      class="overlay"
      role="dialog"
      aria-modal="true"
      aria-label="在工作区根目录新建"
      @click.self="cancelCreate"
      @keydown.esc="cancelCreate"
    >
      <div class="dialog">
        <header class="head">
          <span class="mark">
            <Icon :name="creating === 'file' ? 'file' : 'folder'" :size="16" />
          </span>
          <h3 class="title">{{ creating === 'file' ? '新建文件' : '新建文件夹' }}</h3>
        </header>

        <p class="message">在工作区根目录新建</p>

        <div class="field">
          <input
            ref="nameInput"
            v-model="newName"
            type="text"
            aria-label="新建条目名称"
            :aria-invalid="Boolean(createError)"
            :aria-describedby="createError ? 'root-create-error' : undefined"
            placeholder="名称"
            autocomplete="off"
            spellcheck="false"
            @input="createError = ''"
            @keydown.enter.prevent="submitCreate"
          />
        </div>

        <p v-if="createError" id="root-create-error" class="error" role="alert">{{ createError }}</p>

        <footer class="foot">
          <button class="btn" type="button" :disabled="createBusy" @click="cancelCreate">取消</button>
          <button class="btn primary" type="button" :disabled="createBusy" @click="submitCreate">
            <Icon v-if="createBusy" name="loader" :size="12" />
            {{ createBusy ? '创建中' : '创建' }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.pane {
  width: 300px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--stroke);
  background: var(--canvas);
}
.tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--stroke);
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: default;
}
.tab:hover { background: var(--accent-soft); }
.tab.on { background: var(--accent-soft); color: var(--accent); }
.count {
  padding: 0 5px;
  border-radius: 8px;
  background: var(--inset);
  color: var(--text-3);
  font-size: 10.5px;
}
.refresh {
  margin-left: auto;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: default;
}
.refresh:hover { background: var(--accent-soft); color: var(--text-1); }

.search { position: relative; padding: 8px 8px 4px; }
.search input {
  width: 100%;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--stroke);
  border-radius: 8px;
  background: var(--card);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}
.search input:focus { border-color: var(--accent); }
.search input:not(:placeholder-shown) { padding-right: 38px; }
.collapse-all {
  position: absolute;
  top: 50%;
  right: 12px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  transform: translateY(-50%);
  border-radius: 6px;
  color: var(--text-3);
}
.collapse-all:hover,
.collapse-all:focus-visible {
  background: var(--accent-soft);
  color: var(--text-1);
}
.collapse-all:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 4px 8px;
}
.list { display: flex; flex-direction: column; }
.new-at-root {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.new-at-root:hover,
.new-at-root:focus-visible {
  background: var(--accent-soft);
  color: var(--text-1);
}
.new-at-root:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.hint.empty { padding-top: 12px; }
.hit {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: default;
}
.hit:hover { background: var(--accent-soft); color: var(--text-1); }
.hit.on { background: var(--accent-soft); color: var(--text-1); }
.hit-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stat { display: flex; gap: 6px; font-size: 11px; }
.add { color: var(--success); }
.del { color: var(--danger); }
.hint {
  padding: 12px 8px;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
}

/* 根目录新建对话框 */
.overlay {
  position: fixed;
  inset: 0;
  z-index: 310;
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
.field { padding: 12px 18px 0; }
.field input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}
.field input:focus { border-color: var(--accent); }
.field input[aria-invalid='true'] { border-color: var(--danger); }
.error {
  margin: 8px 18px 0;
  font-size: 12px;
  color: var(--danger);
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
  cursor: pointer;
  transition: color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.btn:hover:not(:disabled) { color: var(--text-1); border-color: var(--text-3); }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn.primary {
  color: #fff;
  background: var(--accent);
  border-color: transparent;
}
.btn.primary:hover:not(:disabled) { color: #fff; opacity: 0.9; }

.preview {
  flex-shrink: 0;
  max-height: 45%;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--stroke);
  background: var(--inset);
}
.preview-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
}
.preview-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--text-2);
}
.preview-close {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3);
  cursor: default;
}
.preview-close:hover { background: var(--accent-soft); color: var(--text-1); }
.preview-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 8px 8px;
}
.code,
.patch {
  font-family: 'Cascadia Code', 'JetBrains Mono', Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--text-1);
  white-space: pre;
  user-select: text;
}

@keyframes fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .overlay,
  .dialog { animation: none; }
}
</style>
