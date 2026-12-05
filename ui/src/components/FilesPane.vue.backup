<script setup lang="ts">
// 右侧文件面板：工作区文件树 + 会话改动
import { computed, onMounted, ref, watch } from 'vue'
import Icon from './Icon.vue'
import FileTreeNode from './FileTreeNode.vue'
import { useFiles } from '../composables/files'

const props = defineProps<{ directory: string; sessionId: string | null }>()

type Tab = 'files' | 'diffs'

const tab = ref<Tab>('files')
const query = ref('')
const {
  roots,
  loading,
  error,
  previewPath,
  preview,
  previewLoading,
  diffs,
  results,
  searching,
  load,
  openPath,
  search,
  loadDiffs,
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
        <p v-else-if="!roots.length" class="hint">工作区是空的</p>
        <div v-else class="list">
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

.search { padding: 8px 8px 4px; }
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

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 4px 8px;
}
.list { display: flex; flex-direction: column; }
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
</style>
