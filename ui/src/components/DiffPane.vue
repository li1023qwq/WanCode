<script setup lang="ts">
// 「改动文件」面板：本次会话相对 Git 基线改过的文件与增删行。
//
// 数据来自引擎的 get_diffs（和文件面板里那个「改动」标签同一份）。
// 面板挂上来拉一次，切会话后重拉；选中文件在下方展开补丁，按行着色。
import { computed, onMounted, ref, watch } from 'vue'
import { useEngine } from '../composables/engine'
import { useFiles } from '../composables/files'
import Icon from './Icon.vue'

const { sessionId } = useEngine()
const { diffs, loadDiffs } = useFiles()

/** 正在看哪个文件的补丁。 */
const selected = ref<string | null>(null)

/** 当前展开的补丁。 */
const current = computed(() => diffs.value.find((d) => d.file === selected.value) ?? null)

/** 补丁按行切开，逐行上色。 */
const patchLines = computed(() => (current.value?.patch ?? '').split('\n'))

/** 重新拉一次：切会话、刷新按钮、挂上面板都走这里。 */
function refresh() {
  selected.value = null
  void loadDiffs(sessionId.value)
}

onMounted(refresh)
watch(sessionId, refresh)

/** 状态标签：新增 / 删除 / 修改。 */
function statusLabel(status: string): string {
  return { added: '新增', deleted: '删除', modified: '修改' }[status] ?? status
}

/** 补丁每一行怎么上色：文件头、块头、增行、删行。 */
function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'meta'
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}
</script>

<template>
  <div class="pane">
    <div class="head">
      <span class="head-title">{{ diffs.length ? `${diffs.length} 个文件有改动` : '改动文件' }}</span>
      <button class="icon-btn" title="刷新改动" :disabled="!sessionId" @click="refresh">
        <Icon name="refresh" :size="13" />
      </button>
    </div>

    <div class="body">
      <p v-if="!sessionId" class="hint">还没有打开会话：改动要对比当前会话的工作区与 Git 基线。</p>
      <p v-else-if="!diffs.length" class="hint">这个会话还没有改动文件</p>
      <div v-else class="list">
        <button
          v-for="d in diffs"
          :key="d.file"
          class="hit"
          :class="{ on: selected === d.file }"
          :title="d.file"
          @click="selected = selected === d.file ? null : d.file"
        >
          <span class="status" :class="d.status">{{ statusLabel(d.status) }}</span>
          <span class="name ellipsis">{{ d.file }}</span>
          <span class="stat">
            <span class="add">+{{ d.additions }}</span>
            <span class="del">-{{ d.deletions }}</span>
          </span>
        </button>
      </div>
    </div>

    <!-- 选中的文件：补丁逐行上色 -->
    <div v-if="current" class="patch">
      <div class="patch-head">
        <span class="path ellipsis" :title="current.file">{{ current.file }}</span>
        <button class="icon-btn" title="收起补丁" @click="selected = null">
          <Icon name="close" :size="12" />
        </button>
      </div>
      <div class="patch-body">
        <div v-for="(line, index) in patchLines" :key="index" class="line" :class="lineClass(line)">
          {{ line }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pane {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--canvas);
}
.head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--stroke);
}
.head-title {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-1);
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-2);
  cursor: var(--cursor-default);
}
.icon-btn:hover:not(:disabled) { background: var(--inset); color: var(--text-1); }
.icon-btn:disabled { color: var(--text-3); opacity: 0.5; }
.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
}
.hint {
  margin: 12px 8px;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.7;
}
.list { display: flex; flex-direction: column; gap: 2px; }
.hit {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: var(--cursor-default);
}
.hit:hover { background: var(--inset); color: var(--text-1); }
.hit.on { background: var(--accent-soft); color: var(--text-1); }
.name { flex: 1; min-width: 0; }
.status {
  flex: none;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--inset);
  color: var(--text-2);
  font-size: 11px;
}
.status.added { background: rgba(62, 155, 79, 0.14); color: var(--success); }
.status.deleted { background: rgba(201, 63, 56, 0.14); color: var(--danger); }
.status.modified { background: var(--accent-soft); color: var(--accent); }
.stat {
  flex: none;
  display: flex;
  gap: 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.add { color: var(--success); }
.del { color: var(--danger); }
.ellipsis {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 补丁：整块占住下半屏，逐行着色 */
.patch {
  flex: none;
  max-height: 55%;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--stroke);
}
.patch-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 10px;
  background: var(--inset);
}
.path {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  color: var(--text-2);
}
.patch-body {
  overflow: auto;
  padding: 6px 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.6;
}
.line {
  padding: 0 10px;
  white-space: pre;
  color: var(--text-2);
}
.line.meta { color: var(--text-3); }
.line.hunk { color: var(--accent); background: var(--accent-soft); }
.line.add { color: var(--success); background: rgba(62, 155, 79, 0.08); }
.line.del { color: var(--danger); background: rgba(201, 63, 56, 0.08); }
</style>
