<script setup lang="ts">
// 工作区页：未选择工作区时显示空态引导，选择后进入会话页
import { useWorkspaces } from '../composables/workspaces'
import { useSessions } from '../composables/sessions'
import Timeline from './Timeline.vue'
import Composer from './Composer.vue'
import Icon from './Icon.vue'
import ChromeButton from './ChromeButton.vue'

const { active, adding, add, selectDefault, displayName } = useWorkspaces()
const { current } = useSessions()

function useDefaultWorkspace() {
  void selectDefault()
}
</script>

<template>
  <div class="workspace">
    <!-- 已选择工作区：会话页 -->
    <template v-if="active !== null">
      <header class="session-head">
        <ChromeButton icon="back" title="返回工作区" @activate="active = null" />
        <span class="ws-name">{{ current()?.title || displayName(active) }}</span>
      </header>
      <div class="session">
        <div class="chat">
          <Timeline />
          <div class="composer-slot">
            <Composer />
          </div>
        </div>
      </div>
    </template>

    <!-- 未选择：空态引导 -->
    <div v-else class="hero">
      <img class="hero-logo" src="/logo.png" alt="WanCode" />
      <h2>工作区</h2>
      <p class="desc">从侧边栏中选择一个工作区开始，或添加新的项目文件夹。</p>
      <div class="actions">
        <button class="btn primary" :disabled="adding" @click="add">
          <Icon name="plus" :size="14" />
          添加项目
        </button>
        <button class="btn" @click="useDefaultWorkspace">
          <Icon name="spark" :size="14" />
          使用默认目录
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.session-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.ws-name {
  margin-right: auto;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-1);
}
.session {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 12px;
}
.chat {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/* 输入卡与消息流同宽居中，像参考设计那样悬浮在底部 */
.composer-slot {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  flex-shrink: 0;
}
.hero {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  max-width: 420px;
}
.hero-logo {
  width: 72px;
  height: 72px;
  border-radius: 18px;
  margin-bottom: 8px;
  box-shadow: 0 0 0 1px var(--stroke);
}
h2 {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-1);
  margin: 0;
  letter-spacing: 0.5px;
}
.desc {
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.6;
}
.actions {
  display: flex;
  gap: 10px;
  margin-top: 12px;
}
.btn {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 16px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-1);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: var(--cursor-default);
  transition: background 120ms ease;
}
.btn:hover { background: var(--inset); }
.btn.primary {
  border-color: transparent;
  background: var(--accent);
  color: #fff;
}
.btn.primary:hover { opacity: 0.9; }
.btn:disabled { opacity: 0.6; }
</style>