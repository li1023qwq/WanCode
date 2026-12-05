// 模型与模式（agent）：引擎侧的模型目录 + 当前会话的选择状态。
//
// 三块状态：
// 1. 目录：模型列表、agent 列表、引擎默认模型（来自 /api/model、/api/agent）
// 2. 会话态：当前会话实际在用的模型 / agent（来自 /api/session/{id}）
// 3. 待用态：还没建会话时选好的模型 / agent，新建会话时直接带上
import { invoke } from '@tauri-apps/api/core'
import { computed, ref, readonly } from 'vue'
import { friendlyError } from './errors'

/** 推理档位：档数与 id 由服务商定义。 */
export interface ModelVariant {
  id: string
  settings?: Record<string, unknown>
}

/** 模型的上限：上下文窗口与最大输出。输入框的「上下文」胶囊靠它算占比。 */
export interface ModelLimit {
  context?: number
  output?: number
}

/** 引擎可用的一个模型。 */
export interface ModelInfo {
  id: string
  providerID: string
  modelID?: string
  name?: string
  family?: string
  enabled?: boolean
  status?: string
  variants?: ModelVariant[]
  limit?: ModelLimit
}

/** 模型引用：服务端只认 `id` + `providerID`（传 modelID 会被判缺键）。 */
export interface ModelRef {
  id: string
  providerID: string
  variant?: string
}

/**
 * 本机 provider：上游内建的这三个就是跑在用户自己机器上的模型服务，
 * 命中即视为「本地模型」。
 */
export const LOCAL_PROVIDERS: Record<string, string> = {
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  vllm: 'vLLM',
}

/** agent（模式）：主模式可切，子代理由引擎自己调度。 */
export interface AgentInfo {
  id: string
  name?: string
  description?: string
  mode?: string
  hidden?: boolean
}

/** 会话信息里与模型相关的部分（后端返回）。 */
export interface SessionModelInfo {
  model?: ModelRef
  agent?: string
}

const models = ref<ModelInfo[]>([])
const agents = ref<AgentInfo[]>([])
const defaultModel = ref<ModelInfo | null>(null)
/** 当前会话在用的模型 / agent */
const sessionModel = ref<ModelRef | null>(null)
const sessionAgent = ref<string | null>(null)
/** 还没建会话时选好的模型 / agent：新建会话时带上 */
const pendingModel = ref<ModelRef | null>(null)
const pendingAgent = ref<string | null>(null)
/** 当前会话 id：由引擎侧在会话变化时告知 */
const sessionId = ref<string | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

/** 模型名的最大显示长度 */
const MAX_LABEL = 14
const clip = (value: string) =>
  value.length > MAX_LABEL ? value.slice(0, MAX_LABEL - 1) + '…' : value

/**
 * 可读模型名：重名才带 provider 消歧；截断后仍然撞名就不截 ——
 * 选错模型比标签折行严重。
 */
const labeledModels = computed(() => {
  const counts = new Map<string, number>()
  for (const m of models.value) {
    const base = m.name || m.id
    counts.set(base, (counts.get(base) ?? 0) + 1)
  }
  const full = models.value.map((m) => {
    const base = m.name || m.id
    return (counts.get(base) ?? 0) > 1 ? `${base}（${m.providerID}）` : base
  })
  const clipped = new Map<string, number>()
  for (const name of full) {
    const key = clip(name)
    clipped.set(key, (clipped.get(key) ?? 0) + 1)
  }
  return models.value.map((m, index) => {
    const name = full[index]
    return {
      label: clipped.get(clip(name)) === 1 ? clip(name) : name,
      providerID: m.providerID,
      id: m.id,
      variants: m.variants ?? [],
      info: m,
    }
  })
})

/** 可见的主模式 agent（隐藏的内部 agent 不给用户选）。 */
const primaryAgents = computed(() =>
  agents.value.filter((a) => !a.hidden && a.mode === 'primary'),
)

/** 可用的模型：被禁用的不给用户选。 */
const usable = (model: ModelInfo) => model.enabled !== false

/** 已接入的本地模型。 */
const localModels = computed(() =>
  models.value.filter((m) => LOCAL_PROVIDERS[m.providerID] && usable(m)),
)

/**
 * 新建会话时的默认模型。
 *
 * 优先级跟 Electron 版一致：引擎默认 → 本地 provider → 内置免费网关 → 目录里第一个可用的。
 * 落到未认证的云 provider 会静默失败，所以兜底只给仍然可用的项。
 */
const preferredModel = computed<ModelInfo | null>(() => {
  const byProvider = (id: string) =>
    models.value.find((m) => m.providerID === id && usable(m))
  return (
    defaultModel.value ??
    byProvider('ollama') ??
    localModels.value[0] ??
    byProvider('opencode') ??
    models.value.find(usable) ??
    null
  )
})

/** 当前生效的模型：会话上的 > 待用的 > 默认。 */
const currentModel = computed<ModelRef | null>(() => {
  if (sessionModel.value) return sessionModel.value
  if (pendingModel.value) return pendingModel.value
  const d = preferredModel.value
  return d ? { id: d.id, providerID: d.providerID } : null
})

/** 当前生效的 agent：会话上的 > 待用的 > 第一个主模式。 */
const currentAgent = computed<string | null>(
  () => sessionAgent.value ?? pendingAgent.value ?? primaryAgents.value[0]?.id ?? null,
)

/** 当前模型的展示名（找不到就退回 provider/id）。 */
const currentLabel = computed(() => {
  const ref = currentModel.value
  if (!ref) return ''
  const hit = labeledModels.value.find(
    (m) => m.providerID === ref.providerID && m.id === ref.id,
  )
  return hit?.label ?? `${ref.providerID}/${ref.id}`
})

/** 当前生效的模型在目录里的完整信息（拿 limit / variants 用）。 */
const currentModelInfo = computed<ModelInfo | null>(() => {
  const ref = currentModel.value
  if (!ref) return null
  return (
    models.value.find((m) => m.providerID === ref.providerID && m.id === ref.id) ??
    models.value.find((m) => m.id === ref.id) ??
    null
  )
})

/** 拉取模型目录、agent 列表与引擎默认模型。 */
async function refreshCatalog(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const [list, agentList, fallback] = await Promise.all([
      invoke<ModelInfo[]>('list_models'),
      invoke<AgentInfo[]>('list_agents'),
      invoke<ModelInfo | null>('default_model'),
    ])
    models.value = list ?? []
    agents.value = agentList ?? []
    defaultModel.value = fallback ?? null
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    loading.value = false
  }
}

/**
 * 切换当前会话（引擎侧会话变化时调用）。
 * 有会话就读它的模型 / agent；没有会话就退回待用态。
 */
async function bindSession(id: string | null): Promise<void> {
  sessionId.value = id
  if (!id) {
    sessionModel.value = null
    sessionAgent.value = null
    return
  }
  try {
    const info = await invoke<SessionModelInfo>('get_session', { sessionId: id })
    if (sessionId.value !== id) return // 期间又切了会话，丢掉这次结果
    sessionModel.value = info?.model ?? null
    sessionAgent.value = info?.agent ?? null
  } catch {
    // 读不到就按引擎默认显示，不报错
    sessionModel.value = null
    sessionAgent.value = null
  }
}

/** 选模型：有会话就切会话的模型，没有就记下来等新会话用。 */
async function chooseModel(model: ModelInfo, variant?: string | null): Promise<void> {
  const ref: ModelRef = { id: model.id, providerID: model.providerID }
  if (variant) ref.variant = variant
  if (sessionId.value) {
    try {
      await invoke('set_session_model', {
        sessionId: sessionId.value,
        modelId: ref.id,
        providerId: ref.providerID,
        variant: ref.variant ?? null,
      })
    } catch (e) {
      error.value = friendlyError(e)
      return
    }
    sessionModel.value = ref
    return
  }
  pendingModel.value = ref
}

/** 选推理档位：模型不变，只换档。 */
async function chooseVariant(variant: string | null): Promise<void> {
  const ref = currentModel.value
  if (!ref) return
  const next: ModelRef = { id: ref.id, providerID: ref.providerID }
  if (variant) next.variant = variant
  if (sessionId.value) {
    try {
      await invoke('set_session_model', {
        sessionId: sessionId.value,
        modelId: next.id,
        providerId: next.providerID,
        variant: next.variant ?? null,
      })
    } catch (e) {
      error.value = friendlyError(e)
      return
    }
    sessionModel.value = next
    return
  }
  pendingModel.value = next
}

/** 选模式（agent）。 */
async function chooseAgent(agent: string): Promise<void> {
  if (sessionId.value) {
    try {
      await invoke('set_session_agent', { sessionId: sessionId.value, agent })
    } catch (e) {
      error.value = friendlyError(e)
      return
    }
    sessionAgent.value = agent
    return
  }
  pendingAgent.value = agent
}

export function useModels() {
  return {
    models: readonly(models),
    agents: readonly(agents),
    defaultModel: readonly(defaultModel),
    localModels,
    localProviderLabels: LOCAL_PROVIDERS,
    preferredModel,
    labeledModels,
    primaryAgents,
    currentModel,
    currentModelInfo,
    currentAgent,
    currentLabel,
    pendingModel: readonly(pendingModel),
    pendingAgent: readonly(pendingAgent),
    loading: readonly(loading),
    error: readonly(error),
    refreshCatalog,
    bindSession,
    chooseModel,
    chooseVariant,
    chooseAgent,
  }
}
