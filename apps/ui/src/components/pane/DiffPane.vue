<script setup lang="ts">
// 右侧停靠面板里的「改动文件」页。原来是 760px 的 t-drawer，现在收进面板当标签，
// 所以抽屉那层壳没了，只留内容：刷新 + LeiBox 叠放列表 + 单文件补丁。
//
// 数据在 sessions store 里，这里只负责"什么时候拉"：挂上来时、切会话后、点刷新时。
// 会话切换会把 store.diff 清空，所以判断条件是"空且不在加载"，避免来回切标签重复请求。
import { onMounted, watch } from "vue"
import { useSessionsStore } from "../../stores/sessions"
import EmptyState from "../EmptyState.vue"
import DiffFileList from "../DiffFileList.vue"

const store = useSessionsStore()

function sync() {
  if (!store.currentId) return
  if (store.diff.length || store.diffLoading) return
  void store.reloadDiff()
}

onMounted(sync)
watch(() => store.currentId, sync)
</script>

<template>
  <div class="diff-pane">
    <div class="pane-toolbar">
      <span class="pane-toolbar-title">{{ store.currentId ? `${store.diff.length} 个文件有改动` : "没有进行中的会话" }}</span>
      <t-button size="small" variant="outline" :loading="store.diffLoading" :disabled="!store.currentId" @click="store.reloadDiff()">
        刷新
      </t-button>
    </div>

    <EmptyState
      v-if="!store.currentId"
      icon="diff"
      title="还没有打开会话"
      description="改动文件对比的是当前会话所在工作区与 Git 基线，先打开一个会话。"
    />

    <EmptyState
      v-else-if="!store.diff.length && store.diffLoading"
      icon="diff"
      title="正在读取改动"
      description="对比工作区与 Git 基线，稍等。"
    />

    <EmptyState
      v-else-if="!store.diff.length"
      icon="diff"
      title="还没有产生文件改动"
      description="Agent 修改过的文件会带增删行数显示在这里。"
    />

    <DiffFileList v-else />
  </div>
</template>

<style scoped>
.diff-pane {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  min-height: 0;
  padding: var(--sp-3) var(--sp-4) var(--sp-4);
  overflow: auto;
}

.pane-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
}

.pane-toolbar-title {
  color: var(--text-dim);
  font-size: var(--fs-caption);
}
</style>
