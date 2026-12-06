<script setup lang="ts">
// 引擎/命令报错的提示条。
//
// 以前错误只写进 engine.ts 的 lastError，没有任何组件读它，
// 引擎起不来时界面看着一切正常，用户只会以为应用卡住了。
import { useEngine } from '../composables/engine'
import Icon from './Icon.vue'

const { lastError, phase, clearError, boot } = useEngine()

/** 引擎没起来时给一次重试的机会：多半是端口占用或 CLI 路径不对。 */
async function retry() {
  await boot()
}
</script>

<template>
  <div v-if="lastError" class="banner" role="alert">
    <span class="mark" aria-hidden="true">!</span>
    <span class="text">{{ lastError }}</span>
    <button v-if="phase === 'error'" class="act" @click="retry">重试</button>
    <button class="act ghost" title="关闭" aria-label="关闭提示" @click="clearError()">
      <Icon name="close" :size="12" />
    </button>
  </div>
</template>

<style scoped>
.banner {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px 9px 12px;
  border: 1px solid rgba(201, 63, 56, 0.35);
  border-radius: var(--radius-sm);
  background: rgba(201, 63, 56, 0.08);
  color: var(--danger);
  font-size: 12.5px;
  line-height: 1.6;
}
.mark {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 1px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--danger);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}
.text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
  user-select: text;
}
.act {
  flex: none;
  height: 22px;
  padding: 0 8px;
  border: 1px solid currentColor;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: var(--cursor-default);
  opacity: 0.85;
  transition: opacity 120ms ease;
}
.act:hover { opacity: 1; }
.act.ghost {
  width: 22px;
  padding: 0;
  display: grid;
  place-items: center;
  border-color: transparent;
}
</style>
