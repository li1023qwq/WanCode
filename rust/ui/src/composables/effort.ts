// 思考档位：数量与 id 完全来自当前模型的真实 variants，不预设档数。
// 引擎按服务商协议生成 variant id：OpenAI 兼容网关/DeepSeek 是 reasoningEffort，
// Gemini 是 thinkingLevel，Anthropic 一类是思考预算，开关型是 none/thinking。
// 这里只负责把已知 id 翻译成中文、把旧的三档偏好迁移成 variant id。
import type { ModelVariant } from './models'

export interface EffortOption {
  id: string
  label: string
  description: string
}

/**
 * 六档模型沿用官方阶梯命名（low → Ultra）。
 * 厂商真实 id 仍然是底层的 variant 选择依据，这里只换展示名。
 */
const OFFICIAL_TIERS = ['low', 'medium', 'high', 'xhigh', 'max', 'Ultra']

/** 旧版 localStorage.wancode.thinking（simple/medium/deep）到真实 variant id 的迁移表 */
export const LEGACY_EFFORT_IDS: Record<string, string> = {
  simple: 'low',
  medium: 'medium',
  deep: 'high',
}

interface Copy {
  label: string
  effort: string
  /** 思考预算型模型（Anthropic 等）单独一句，避免把 tokens 说成强度 */
  budget?: string
}

const COPY: Record<string, Copy> = {
  none: { label: '不思考', effort: '不启用思考，优先响应速度' },
  minimal: { label: '极简', effort: '只做最少推理，适合直接的小任务' },
  low: { label: '低', effort: '轻量推理，适合简单修改' },
  medium: { label: '中', effort: '平衡速度与推理，适合大多数任务' },
  high: { label: '高', effort: '更充分推理，适合复杂分析与改造', budget: '较大的思考预算，复杂任务更稳' },
  xhigh: { label: '超高', effort: '大量推理，适合长链路排查与设计' },
  max: { label: '最高', effort: '模型允许的最强推理，耗时也最长', budget: '最大思考预算，耗时最长' },
  thinking: { label: '思考开', effort: '启用模型的思考模式' },
}

// 跨模型迁移偏好时用到的语义顺序；max/thinking 都按“最强”处理。
const RANK: Record<string, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  thinking: 6,
}

const MAX_RANK = 6

function hasBudgetTokens(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasBudgetTokens)
  if (!value || typeof value !== 'object') return false
  return Object.entries(value as Record<string, unknown>).some(
    ([key, entry]) => key === 'budgetTokens' || hasBudgetTokens(entry),
  )
}

function usesBudget(variants: ModelVariant[]) {
  return variants.some((variant) => hasBudgetTokens(variant.settings))
}

export function buildEffortOptions(variants: ModelVariant[] | undefined): EffortOption[] {
  const list = variants ?? []
  const budget = usesBudget(list)
  return list.map((variant, index) => {
    const copy = COPY[variant.id]
    const description = copy
      ? budget && copy.budget
        ? copy.budget
        : copy.effort
      : '由服务商定义的推理档位'
    const label = list.length === 6 ? (OFFICIAL_TIERS[index] ?? copy?.label) : copy?.label
    return { id: variant.id, label: label ?? variant.id, description }
  })
}

/**
 * 在目标模型的档位表里找与偏好语义最接近的一档。
 * 精确命中直接用；否则按 none < minimal < low < medium < high < xhigh < max 的距离取最近，
 * 等距时偏向更高一档（例如 medium 遇到 low/high 时落到 high）。
 */
export function nearestEffortIndex(options: EffortOption[], preferred?: string | null): number {
  if (!options.length) return 0
  if (preferred) {
    const exact = options.findIndex((option) => option.id === preferred)
    if (exact >= 0) return exact
  }
  const desired = preferred ? RANK[preferred] : undefined
  if (desired === undefined) return Math.floor((options.length - 1) / 2)

  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  options.forEach((option, index) => {
    // 未知 id 按它在列表里的相对位置折算成语义档，保证自定义服务商也能迁移
    const fallback = Math.round((index / Math.max(1, options.length - 1)) * MAX_RANK)
    const distance = Math.abs((RANK[option.id] ?? fallback) - desired)
    if (distance <= bestDistance) {
      best = index
      bestDistance = distance
    }
  })
  return best
}

export function nearestEffortId(
  variants: ModelVariant[] | undefined,
  preferred?: string | null,
): string | undefined {
  if (!variants?.length) return undefined
  const options = buildEffortOptions(variants)
  return options[nearestEffortIndex(options, preferred)]?.id
}

// —— 三档思考强度 ——
//
// 服务商的档数不固定：三档、六档、只有 none/high 两档的都有。
// 界面上收敛成「简单 / 中度 / 深度」三档，每一档落到模型自己的真实 variant 上。

export type StrengthKey = 'easy' | 'medium' | 'deep'

export interface StrengthLevel {
  key: StrengthKey
  label: string
  description: string
  /** 引擎侧真实的 variant id：选这一档就把它发给引擎 */
  variantId: string
}

export interface StrengthState {
  levels: StrengthLevel[]
  /** 当前档位下标；没有可用档位时是 -1 */
  index: number
}

const STRENGTH_KEYS: StrengthKey[] = ['easy', 'medium', 'deep']

const STRENGTH_COPY: Record<StrengthKey, { label: string; description: string }> = {
  easy: { label: '简单', description: '少推理，先给结论' },
  medium: { label: '中度', description: '速度与推理平衡' },
  deep: { label: '深度', description: '多推理，适合复杂任务' },
}

/** 代表档里离给定档位最近的一个（代表档存的是原始档位表的下标）。 */
function nearestPick(picks: number[], optionIndex: number): number {
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  picks.forEach((pick, slot) => {
    const distance = Math.abs(pick - optionIndex)
    if (distance < bestDistance) {
      best = slot
      bestDistance = distance
    }
  })
  return best
}

/**
 * 把模型自己的档位表收敛成最多三档（简单 / 中度 / 深度）。
 *
 * 服务商给的档位按由弱到强排列，这里取首、中、尾三个代表档；
 * 不足三档就少给几档，不硬凑 —— 只有一档的模型没有可调的强度。
 */
export function buildStrength(
  variants: ModelVariant[] | undefined,
  currentVariant?: string | null,
  preferred?: string | null,
): StrengthState {
  const options = buildEffortOptions(variants)
  if (!options.length) return { levels: [], index: -1 }

  const last = options.length - 1
  const picks: number[] = []
  for (const index of [0, Math.round(last / 2), last]) {
    if (!picks.includes(index)) picks.push(index)
  }

  const single = picks.length === 1
  const levels: StrengthLevel[] = picks.map((optionIndex, slot) => {
    const option = options[optionIndex]
    const key = STRENGTH_KEYS[slot] ?? 'medium'
    // 只有一档时用模型自己的说法：「最高」不能叫「简单」
    if (single) {
      return { key, label: option.label, description: option.description, variantId: option.id }
    }
    return {
      key,
      label: STRENGTH_COPY[key].label,
      description: STRENGTH_COPY[key].description,
      variantId: option.id,
    }
  })

  // 当前档位：先看会话上真实生效的 variant，再退回用户偏好
  const wanted = currentVariant || preferred || null
  let index = wanted ? levels.findIndex((level) => level.variantId === wanted) : -1
  if (index < 0 && wanted) {
    // 会话上的档位不是代表档（比如以前选了 high）：落到语义最近的一档
    index = nearestPick(picks, nearestEffortIndex(options, wanted))
  }
  if (index < 0) index = Math.floor((levels.length - 1) / 2)
  return { levels, index }
}
