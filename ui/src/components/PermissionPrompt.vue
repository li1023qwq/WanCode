<script setup lang="ts">
import { ref } from 'vue'
import Icon from './Icon.vue'
import { useEngine, type PermissionDecision } from '../composables/engine'

const { pendingPermission, replyPermission } = useEngine()
const busy = ref(false)

async function reply(decision: PermissionDecision) {
  const request = pendingPermission.value
  if (!request || busy.value) return
  busy.value = true
  try {
    await replyPermission(request.id, decision)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section v-if="pendingPermission" class="prompt" aria-live="polite">
    <header class="head">
      <span class="badge"><Icon name="tool" /> 需要你的授权</span>
    </header>

    <p class="action">
      Agent 请求执行：<code>{{ pendingPermission.action || '未知动作' }}</code>
    </p>
    <p v-if="pendingPermission.message" class="message">{{ pendingPermission.message }}</p>

    <div v-if="pendingPermission.resources.length" class="resources">
      <div class="label">涉及资源</div>
      <ul>
        <li v-for="item in pendingPermission.resources" :key="item"><code>{{ item }}</code></li>
      </ul>
    </div>

    <div class="actions">
      <button class="btn" :disabled="busy" @click="reply('reject')">拒绝</button>
      <button class="btn" :disabled="busy" @click="reply('once')">允许一次</button>
      <button class="btn primary" :disabled="busy" @click="reply('always')">总是允许</button>
    </div>
  </section>
</template>

<style scoped>
.prompt {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  background: var(--card);
  border: 1px solid var(--accent);
  border-radius: var(--radius-card);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.head { display: flex; align-items: center; }
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--accent);
}
.badge :deep(svg) { width: 13px; height: 13px; }
.action {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-1);
}
.action code,
.resources code {
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--inset);
  color: var(--text-1);
  word-break: break-all;
}
.message {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-2);
  white-space: pre-wrap;
}
.label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--text-3);
  margin-bottom: 4px;
}
.resources ul {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.actions {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}
.btn {
  padding: 6px 12px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
  background: transparent;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  cursor: var(--cursor-pointer);
  transition: border-color 120ms ease, color 120ms ease, opacity 120ms ease;
}
.btn:hover:not(:disabled) { color: var(--text-1); border-color: var(--text-3); }
.btn:disabled { opacity: 0.5; cursor: var(--cursor-default); }
.btn.primary {
  color: #fff;
  background: var(--accent);
  border-color: transparent;
}
.btn.primary:hover:not(:disabled) { color: #fff; opacity: 0.9; }
</style>
