<script setup lang="ts">
// 本地模型引导：告诉用户 WanCode 优先用他本机跑着的模型。
//
// 引擎把可用模型列出来，本地 provider（Ollama / LM Studio / vLLM）命中即算本地。
// 接上了就说「接了几个、默认用哪个」，没接上就给启动服务的指引。
import { computed, onMounted } from 'vue'
import { useModels } from '../composables/models'

const { models, localModels, preferredModel, localProviderLabels, refreshCatalog } = useModels()

/** 已经接上的本地 provider 名字，去重后用「、」连起来。 */
const providerLabels = computed(() =>
  [...new Set(localModels.value.map((m) => m.providerID))]
    .map((id) => localProviderLabels[id] ?? id)
    .join('、'),
)

/** 默认模型的名字：本地模型带提供商名，别让用户猜是哪一个。 */
const defaultName = computed(() => {
  const model = preferredModel.value
  if (!model) return ''
  const name = model.name ?? model.id
  const label = localProviderLabels[model.providerID]
  return label ? `${name}（${label}）` : name
})

/** 有没有内置免费网关模型：没有的话「先用内置模型」这句不能写。 */
const hasGateway = computed(() => models.value.some((m) => m.providerID === 'opencode'))

onMounted(() => {
  // 首页可能比引擎先到，目录还空着就自己拉一次。
  if (!models.value.length) void refreshCatalog()
})
</script>

<template>
  <section v-if="models.length" class="guide">
    <h3 class="guide-title">本地模型</h3>

    <p v-if="localModels.length" class="guide-ok">
      已接入 {{ localModels.length }} 个本地模型{{ providerLabels ? `（${providerLabels}）` : '' }}，新建会话默认使用
      {{ defaultName }}。
    </p>

    <template v-else>
      <p class="guide-lead">WanCode 优先使用你本机的模型。启动下面任一服务，模型会自动出现在选择器里：</p>
      <ul class="guide-list">
        <li><span class="guide-name">Ollama</span><code>ollama serve</code> 后拉一个模型即可</li>
        <li><span class="guide-name">LM Studio</span>打开应用内的本地服务器</li>
        <li><span class="guide-name">vLLM</span>以 OpenAI 兼容方式在本机起服务</li>
      </ul>
      <p v-if="hasGateway" class="guide-alt">暂时没有本地模型也能开始：新建会话会默认选内置免费模型。</p>
    </template>
  </section>
</template>

<style scoped>
.guide {
  width: 100%;
  max-width: 860px;
  padding: 0 24px 28px;
}
.guide-title {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: var(--text-3);
}
.guide-ok {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-1);
  font-size: 12.5px;
  line-height: 1.7;
}
.guide-lead {
  margin: 0 0 8px;
  color: var(--text-2);
  font-size: 12.5px;
  line-height: 1.7;
}
.guide-list {
  margin: 0;
  padding: 10px 12px 10px 28px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-2);
  font-size: 12.5px;
  line-height: 1.9;
}
.guide-name {
  color: var(--text-1);
  font-weight: 600;
  margin-right: 6px;
}
.guide-list code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--inset);
  color: var(--text-1);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
}
.guide-alt {
  margin: 8px 0 0;
  color: var(--text-3);
  font-size: 12px;
}
</style>
