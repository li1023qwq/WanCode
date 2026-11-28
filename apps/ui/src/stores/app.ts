import { computed, ref } from "vue"
import { defineStore } from "pinia"
import { api } from "../api/client"
import { useSettingsStore } from "./settings"
import type { AgentInfo, ModelInfo, ServerInfo, WanCodeMeta } from "../api/types"

// 上游的内建本地 provider（packages/core/src/plugin/provider/*.ts），命中即视为本地模型。
const LOCAL_PROVIDERS: Record<string, string> = {
  ollama: "Ollama",
  lmstudio: "LM Studio",
  vllm: "vLLM",
}

export const useAppStore = defineStore("app", () => {
  const settings = useSettingsStore()
  const info = ref<ServerInfo | null>(null)
  const meta = ref<WanCodeMeta | null>(null)
  const models = ref<ModelInfo[]>([])
  const agents = ref<AgentInfo[]>([])
  const engineDefault = ref<ModelInfo | null>(null)
  const connected = ref(false)
  const eventStreamConnected = ref(false)
  const aboutOpen = ref(false)
  // 帮助菜单里的「第三方声明」直接打开关于页并展开那份文本
  const aboutNotice = ref(false)

  const usable = (model: ModelInfo) => model.enabled !== false

  // 优先级：设置页指定的默认模型 > 本地 provider > 内置免费网关 > 目录首个可用项。
  // 落到未认证的云 provider 会静默失败，所以兜底只到仍然可用的项。
  const localModels = computed(() => models.value.filter((model) => LOCAL_PROVIDERS[model.providerID] && usable(model)))
  const hasLocalModels = computed(() => localModels.value.length > 0)

  const configuredDefault = computed<ModelInfo | null>(() => {
    const raw = settings.config.model
    if (!raw) return null
    const split = raw.indexOf("/")
    const providerID = split > 0 ? raw.slice(0, split) : raw
    const id = split > 0 ? raw.slice(split + 1) : ""
    return models.value.find((model) => model.providerID === providerID && (!id || model.id === id)) ?? null
  })

  const defaultModel = computed<ModelInfo | null>(() => {
    const byProvider = (providerID: string) => models.value.find((model) => model.providerID === providerID && usable(model))
    const inCatalog = (model: ModelInfo | null) =>
      model ? (models.value.find((item) => item.providerID === model.providerID && item.id === model.id) ?? null) : null
    return (
      inCatalog(engineDefault.value) ??
      configuredDefault.value ??
      byProvider("ollama") ??
      localModels.value[0] ??
      byProvider("opencode") ??
      models.value.find(usable) ??
      null
    )
  })

  async function refreshCatalog() {
    const [modelRes, agentRes] = await Promise.all([api.listModels(), api.listAgents()])
    models.value = modelRes.data
    agents.value = agentRes.data
    try {
      // 引擎自己解析出来的默认模型（含配置文件里的 model 键），比前端猜更准
      engineDefault.value = (await api.defaultModel()).data ?? null
    } catch {
      engineDefault.value = null
    }
  }

  async function init() {
    info.value = await api.info()
    // Plugin catalogs load asynchronously on a cold engine; wait until both lists
    // are populated before declaring the app ready (upstream clients do the same).
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      await refreshCatalog()
      if (models.value.length && agents.value.length) break
      await new Promise((resume) => setTimeout(resume, 400))
    }
    connected.value = true
    try {
      meta.value = await api.meta()
    } catch {
      // 关于页拿不到元信息时留空，不打断启动
    }
  }

  return {
    info,
    meta,
    models,
    agents,
    connected,
    eventStreamConnected,
    aboutOpen,
    aboutNotice,
    localModels,
    hasLocalModels,
    defaultModel,
    localProviderLabels: LOCAL_PROVIDERS,
    init,
    refreshCatalog,
  }
})
