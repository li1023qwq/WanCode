<script setup lang="ts">
import { computed } from "vue"
import { useAppStore } from "../stores/app"

const app = useAppStore()

const labels = computed(() => {
  const ids = [...new Set(app.localModels.map((model) => model.providerID))]
  return ids.map((id) => app.localProviderLabels[id] ?? id).join("、")
})

const defaultName = computed(() => {
  const model = app.defaultModel
  if (!model) return ""
  return `${model.name ?? model.id}（${app.localProviderLabels[model.providerID] ?? model.providerID}）`
})

const hasGateway = computed(() => app.models.some((model) => model.providerID === "opencode"))
</script>

<template>
  <section class="guide">
    <div class="guide-title">本地模型</div>

    <p v-if="app.hasLocalModels" class="guide-ok">
      已接入 {{ app.localModels.length }} 个本地模型{{ labels ? `（${labels}）` : "" }}，新建会话默认使用
      {{ defaultName }}。
    </p>

    <template v-else>
      <p class="guide-lead">WanCode 优先使用你本机的模型。启动下面任一服务，模型会自动出现在选择器里：</p>
      <ul class="guide-list">
        <li><span class="guide-name">Ollama</span><code>ollama serve</code> 后拉一个模型即可</li>
        <li><span class="guide-name">LM Studio</span>打开应用内的本地服务器</li>
        <li><span class="guide-name">vLLM</span>以 OpenAI 兼容方式在本机起服务</li>
      </ul>
      <p v-if="hasGateway" class="guide-alt">
        暂时没有本地模型也能开始：新建会话会默认选内置免费模型。
      </p>
    </template>
  </section>
</template>
