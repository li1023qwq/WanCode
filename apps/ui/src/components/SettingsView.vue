<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { useAppStore } from "../stores/app"
import { PERMISSION_PRESETS, useSettingsStore } from "../stores/settings"

const emit = defineEmits<{ (e: "close"): void }>()

const app = useAppStore()
const settings = useSettingsStore()

const expanded = ref("")
const keyValue = ref("")
const keyFailed = ref(false)

const modelOptions = computed(() => [
  { label: "自动选择（本地优先）", value: "" },
  ...app.models.map((model) => ({
    label: `${model.name ?? model.id}（${model.providerID}）`,
    value: `${model.providerID}/${model.id}`,
  })),
])

const model = computed({
  get: () => settings.modelValue,
  set: (value: string) => void settings.setModel(value || null),
})

const language = computed({
  get: () => settings.languageOn,
  set: (value: boolean) => void settings.setLanguage(value),
})

function pickPreset(key: string | number | boolean) {
  void settings.setPreset(String(key))
}

function isConfigured(id: string) {
  return (settings.integrations.find((item) => item.id === id)?.connections.length ?? 0) > 0
}

async function submitKey(id: string) {
  const value = keyValue.value.trim()
  if (!value) return
  keyFailed.value = false
  const ok = await settings.connectKey(id, value)
  keyValue.value = ""
  if (!ok) keyFailed.value = true
  if (ok) expanded.value = ""
}

onMounted(() => void settings.load())

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") emit("close")
}

onMounted(() => window.addEventListener("keydown", onKeydown))
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown))
</script>

<template>
  <Teleport to="body">
    <div class="settings-backdrop" @click.self="emit('close')">
    <section class="settings settings-dialog" role="dialog" aria-modal="true" aria-label="设置">
      <header class="settings-head">
        <div class="settings-title">设置</div>
        <button type="button" class="settings-close" aria-label="关闭设置" @click="emit('close')">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4 L12 12 M12 4 L4 12" /></svg>
        </button>
      </header>

      <div class="settings-body">
      <p v-if="settings.loading" class="settings-hint">正在读取配置…</p>
      <p v-else-if="settings.broken" class="settings-hint">配置文件格式有误，修正后重新打开设置页即可编辑。</p>

      <section v-if="settings.writable" class="settings-block">
        <div class="block-title">默认模型</div>
        <t-select v-model="model" size="small" :options="modelOptions" filterable class="block-control" />
        <p class="settings-hint">不指定时按 本地模型 → 内置免费模型 自动挑；这里的选择对新建会话生效。</p>
      </section>

      <section v-if="settings.writable" class="settings-block">
        <div class="block-title">权限策略</div>
        <t-radio-group :model-value="settings.preset" @change="pickPreset">
          <t-radio v-for="(item, key) in PERMISSION_PRESETS" :key="key" :value="key">{{ item.label }}</t-radio>
          <t-radio v-if="settings.preset === 'custom'" value="custom">配置文件里的自定义规则</t-radio>
        </t-radio-group>
        <p class="settings-hint">会话内还可以单独设置更严的规则，会话级优先。</p>
      </section>

      <section v-if="settings.writable" class="settings-block">
        <div class="block-title">回复语言</div>
        <div class="block-row">
          <t-switch v-model="language" size="small" />
          <span class="block-label">让智能体始终用简体中文回复</span>
        </div>
        <p class="settings-hint">代码、命令和报错原文保持原文，不翻译。</p>
      </section>

      <section class="settings-block">
        <div class="block-title">服务商密钥</div>
        <t-input v-model="settings.filter" size="small" placeholder="搜索服务商" class="block-control" />
        <ul class="provider-list">
          <li v-for="item in settings.keyIntegrations.slice(0, 60)" :key="item.id" class="provider-row">
            <div class="provider-main">
              <span class="provider-name">{{ item.name }}</span>
              <span class="provider-state" :class="{ ready: isConfigured(item.id) }">
                {{ isConfigured(item.id) ? "已配置" : "未配置" }}
              </span>
            </div>
            <t-button size="small" variant="text" @click="expanded = expanded === item.id ? '' : item.id; keyFailed = false">
              {{ expanded === item.id ? "收起" : "填写密钥" }}
            </t-button>
            <div v-if="expanded === item.id" class="provider-form">
              <t-input
                v-model="keyValue"
                size="small"
                type="password"
                placeholder="粘贴 API Key"
                @enter="submitKey(item.id)"
              />
              <t-button size="small" theme="primary" :loading="settings.busy" @click="submitKey(item.id)">保存</t-button>
            </div>
            <p v-if="expanded === item.id && keyFailed" class="settings-hint">这个密钥没有被接受，检查一下是否完整。</p>
          </li>
        </ul>
        <p class="settings-hint">密钥只提交给本地服务保存，界面不会回显。</p>
      </section>
      </div>

      <transition name="toast">
        <div v-if="settings.notice" class="settings-toast">{{ settings.notice }}</div>
      </transition>
    </section>
    </div>
  </Teleport>
</template>
