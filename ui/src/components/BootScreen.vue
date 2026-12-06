<script setup lang="ts">
// 启动画面：引擎还在起来的路上，或者彻底起不来。
//
// 这两种状态以前都没有画面：界面看着一切正常，用户只会以为应用卡住了。
// 所以在这里各占满内容区，一块 logo 加一句话，把「在等」和「等不到」说清楚。
import { useEngine } from '../composables/engine'
import { useWorkspaces } from '../composables/workspaces'

const props = defineProps<{ mode: 'booting' | 'offline' }>()

const emit = defineEmits<{ (e: 'settings'): void }>()

const { boot } = useEngine()
const { active } = useWorkspaces()

/** 再试一次：多半是端口占用或者 CLI 路径不对。 */
async function retry() {
  await boot(active.value ?? undefined)
}
</script>

<template>
  <div class="boot" :class="props.mode">
    <img class="logo" src="/logo.png" alt="" />
    <div class="title">
      {{ props.mode === 'booting' ? '正在准备本地服务…' : '暂时连不上本地服务' }}
    </div>
    <p v-if="props.mode === 'offline'" class="hint">
      多半是端口被占，或者引擎的 CLI 路径不对。可以先重试，不行就到设置页「引擎」分区里看一眼。
    </p>
    <div v-if="props.mode === 'offline'" class="acts">
      <button type="button" class="act" @click="retry">重试</button>
      <button type="button" class="act ghost" @click="emit('settings')">打开引擎设置</button>
    </div>
  </div>
</template>

<style scoped>
.boot {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
}
.logo {
  width: 56px;
  height: 56px;
  object-fit: contain;
  border-radius: 14px;
}
.title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-1);
}
.hint {
  max-width: 380px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--text-3);
}
.acts {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}
.act {
  height: 28px;
  padding: 0 14px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: var(--cursor-default);
}
.act:hover { border-color: var(--accent); color: var(--accent); }
.act.ghost {
  background: transparent;
  color: var(--text-2);
}
</style>
