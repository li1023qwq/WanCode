<script setup lang="ts">
// 服务密钥对话框：给模型服务商填 API Key。
//
// 引擎的集成列表可能有几十家，密钥由引擎自己保管 —— 这里只负责收集和提交，
// 提交完就清空输入框，不在本地留副本。
import { computed, ref, watch } from 'vue'
import Icon from './Icon.vue'
import { useIntegrations, type IntegrationInfo } from '../composables/integrations'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const { loading, error, busy, keyIntegrations, isConnected, load, connectKey } = useIntegrations()

/** 每个服务商一个输入框：按 id 存。 */
const drafts = ref<Record<string, string>>({})
const query = ref('')

/** 能用密钥接的服务商，按搜索词过滤。 */
const rows = computed<IntegrationInfo[]>(() => {
  const all = keyIntegrations()
  const q = query.value.trim().toLowerCase()
  if (!q) return all
  return all.filter((item) => item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q))
})

/** 已接上密钥的服务商数量：标题上给个概览。 */
const connectedCount = computed(() => keyIntegrations().filter(isConnected).length)

async function submit(item: IntegrationInfo) {
  const ok = await connectKey(item.id, drafts.value[item.id] ?? '')
  if (ok) {
    // 提交过了就把输入框清空：密钥不留在这儿
    drafts.value = { ...drafts.value, [item.id]: '' }
  }
}

function close() {
  drafts.value = {}
  query.value = ''
  emit('close')
}

// 打开时才读列表：引擎未必已经启动，提前读只会拿到一句「引擎尚未启动」。
watch(
  () => props.open,
  (open) => {
    if (open) void load()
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
      aria-label="服务密钥"
      @click.self="close"
    >
      <div class="dialog">
        <header class="head">
          <div class="head-text">
            <h3 class="title">服务密钥</h3>
            <p class="sub">
              给模型服务商填 API Key，密钥由引擎保管，本地不留副本。
              <template v-if="connectedCount">已接 {{ connectedCount }} 家。</template>
            </p>
          </div>
          <button class="icon-btn" title="关闭" @click="close">
            <Icon name="close" :size="14" />
          </button>
        </header>

        <div class="body">
          <div class="toolbar">
            <input
              v-model="query"
              class="control"
              type="search"
              placeholder="搜索服务商"
              aria-label="搜索服务商"
            />
            <button class="btn" :disabled="loading" title="重新读取列表" @click="load">
              <Icon name="refresh" :size="12" />
              刷新
            </button>
          </div>

          <p v-if="error" class="error">{{ error }}</p>
          <p v-else-if="loading" class="empty">正在读取服务商列表…</p>
          <p v-else-if="!rows.length" class="empty">
            {{ query ? '没有匹配的服务商。' : '引擎没有返回可用密钥的服务商。' }}
          </p>

          <ul v-else class="list">
            <li v-for="item in rows" :key="item.id" class="row">
              <div class="row-head">
                <span class="name">{{ item.name }}</span>
                <span v-if="isConnected(item)" class="badge on">
                  <Icon name="check" :size="11" />
                  已连接
                </span>
              </div>
              <div class="row-form">
                <input
                  v-model="drafts[item.id]"
                  class="control"
                  type="password"
                  :placeholder="isConnected(item) ? '换成新密钥' : '粘贴 API Key'"
                  :disabled="busy === item.id"
                  spellcheck="false"
                  @keyup.enter="submit(item)"
                />
                <button
                  class="btn primary"
                  :disabled="busy === item.id || !(drafts[item.id] ?? '').trim()"
                  @click="submit(item)"
                >
                  <Icon v-if="busy === item.id" name="loader" :size="12" />
                  {{ busy === item.id ? '提交中' : '连接' }}
                </button>
              </div>
            </li>
          </ul>
        </div>

        <footer class="foot">
          <button class="btn" @click="close">关闭</button>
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
  max-width: 520px;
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
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.toolbar {
  display: flex;
  gap: 8px;
  align-items: center;
}
.toolbar .control { flex: 1; }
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

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--inset);
}
.row-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-1);
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--card);
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-3);
}
.badge.on { color: var(--success); }
.row-form {
  display: flex;
  gap: 6px;
}
.row-form .control { flex: 1; }

.empty {
  font-size: 12.5px;
  color: var(--text-3);
}
.error {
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
