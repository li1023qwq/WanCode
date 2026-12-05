// 会话级状态：权限规则集、token 用量、上下文占比。
//
// 这三样都是「当前会话」的属性，跟着会话走：
//   权限    → session.permissions（引擎的规则集，PATCH 得动）
//   token   → session.tokens（累计用量）+ session.cost
//   上下文  → 当前模型的 limit.context 减去上面的用量
//
// 注意依赖方向：这里不引 engine.ts（engine 依赖这里），会话 id 一律显式传进来。
import { invoke } from '@tauri-apps/api/core'
import { computed, ref, readonly } from 'vue'
import { useModels } from './models'

/** 一条权限规则：按 action + resource 判定某个操作要不要问用户。 */
export interface PermissionRule {
  action: string
  resource: string
  effect: string
}

/** token 用量（引擎 2.3.2 的 TokenUsage.Info）。 */
export interface TokenUsage {
  input?: number
  output?: number
  reasoning?: number
  cache?: { read?: number; write?: number }
}

/** 会话快照里我们关心的几个字段。 */
interface SessionSnapshot {
  permissions?: readonly PermissionRule[] | null
  tokens?: TokenUsage | null
  cost?: number | null
}

export interface PermissionPreset {
  id: string
  label: string
  note: string
  /** 写回引擎的规则集；空数组 = 回到「每次动手前都问」。 */
  rules: readonly PermissionRule[]
}

/**
 * 权限预设。
 *
 * 「请求批准」用的是空数组而不是 null：引擎的 PATCH 对 null 是「不修改」，
 * 传 null 根本清不掉已有规则（实测 204 但规则还在），清空必须用 []。
 */
export const PERMISSION_PRESETS: PermissionPreset[] = [
  {
    id: 'ask',
    label: '请求批准',
    note: '动手前先问',
    rules: [],
  },
  {
    id: 'edits',
    label: '自动接受编辑',
    note: '改文件不再逐条确认',
    rules: [
      { action: 'edit', resource: '*', effect: 'allow' },
      { action: 'read', resource: '*', effect: 'allow' },
    ],
  },
  {
    id: 'all',
    label: '完全访问',
    note: '本会话内不再询问',
    rules: [{ action: '*', resource: '*', effect: 'allow' }],
  },
]

/** 规则集相同（顺序无关）才算同一个预设。 */
function sameRules(a: readonly PermissionRule[], b: readonly PermissionRule[]): boolean {
  if (a.length !== b.length) return false
  const key = (rule: PermissionRule) => `${rule.action}|${rule.resource}|${rule.effect}`
  const left = a.map(key).sort()
  const right = b.map(key).sort()
  return left.every((value, index) => value === right[index])
}

/** 当前会话的规则集；null = 还没建会话或读不到。 */
const rules = ref<readonly PermissionRule[] | null>(null)
/** 还没建会话时选好的预设：建好会话后补写进去。 */
const pendingRules = ref<readonly PermissionRule[] | null>(null)
/** 当前会话累计的 token 用量。 */
const tokens = ref<TokenUsage>({})
/** 当前会话累计花费（美元）。 */
const cost = ref(0)

/** 生效中的规则：有会话看会话的，没有就看还没建会话时选好的。 */
const effectiveRules = computed<readonly PermissionRule[] | null>(
  () => rules.value ?? pendingRules.value,
)

/**
 * 当前处于哪个权限预设。
 *
 * 认不出来的规则集显示「自定义」——宁可说不知道，也不要给一个看着像
 * 「自动接受编辑」但其实多了一条规则的假标签。
 */
const currentPreset = computed<PermissionPreset>(() => {
  const list = effectiveRules.value
  if (!list || !list.length) return { ...PERMISSION_PRESETS[0], id: 'ask' }
  const hit = PERMISSION_PRESETS.slice(1).find((preset) => sameRules(list, preset.rules))
  if (hit) return hit
  return {
    id: 'custom',
    label: '自定义权限',
    note: `本会话已有 ${list.length} 条规则`,
    rules: list,
  }
})

/** 已用 token：输入 + 输出 + 推理（缓存命中不重复计入）。 */
const usedTokens = computed(() => {
  const t = tokens.value
  return (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0)
})

/** 当前模型的上下文窗口；模型没给上限就是 0。 */
const contextLimit = computed(() => {
  const info = useModels().currentModelInfo.value
  const limit = info?.limit?.context
  return typeof limit === 'number' && limit > 0 ? limit : 0
})

/** 上下文占用百分比（0-100）。 */
const contextPercent = computed(() => {
  const limit = contextLimit.value
  if (!limit) return 0
  return Math.min(100, Math.round((usedTokens.value / limit) * 100))
})

/** 读一次会话，把权限 / 用量 / 花费同步进来。 */
async function bindSession(id: string | null): Promise<void> {
  if (!id) {
    rules.value = null
    tokens.value = {}
    cost.value = 0
    return
  }
  try {
    const info = await invoke<SessionSnapshot>('get_session', { sessionId: id })
    applySnapshot(info)
  } catch {
    // 读不到就按默认显示，不打扰用户
    rules.value = null
    tokens.value = {}
    cost.value = 0
  }
}

/** 直接吃一份会话快照：调用方已经拉过会话时就用这个，别再拉一次。 */
function applySnapshot(info: SessionSnapshot | null): void {
  rules.value = info?.permissions ?? []
  tokens.value = info?.tokens ?? {}
  cost.value = info?.cost ?? 0
}

/**
 * 写回会话的权限规则集；空数组表示回到「每次动手前都问」。
 *
 * 还没有会话时先记下来，等会话建好再补写（`applyPending`）。
 */
async function setPermissions(
  sessionId: string | null,
  next: readonly PermissionRule[],
): Promise<boolean> {
  if (!sessionId) {
    pendingRules.value = next
    return true
  }
  try {
    await invoke('set_session_permissions', { sessionId, rules: next })
    rules.value = next
    pendingRules.value = null
    return true
  } catch {
    return false
  }
}

/** 套用一个预设。 */
async function applyPreset(
  sessionId: string | null,
  preset: PermissionPreset,
): Promise<boolean> {
  return setPermissions(sessionId, preset.rules)
}

/** 会话刚建好：把之前选好的预设补写进去。 */
async function applyPending(sessionId: string): Promise<void> {
  const pending = pendingRules.value
  if (!pending) return
  try {
    await invoke('set_session_permissions', { sessionId, rules: pending })
    rules.value = pending
    pendingRules.value = null
  } catch {
    // 写不进去就算了：新会话默认就是「每次都问」
  }
}

/** SSE 的 session.usage.updated：引擎给的是会话累计值，直接覆盖。 */
function applyUsage(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return
  const next = raw as TokenUsage
  tokens.value = {
    input: next.input ?? 0,
    output: next.output ?? 0,
    reasoning: next.reasoning ?? 0,
    cache: { read: next.cache?.read ?? 0, write: next.cache?.write ?? 0 },
  }
}

/** SSE 事件里也可能带着花费。 */
function applyCost(raw: unknown): void {
  if (typeof raw === 'number' && Number.isFinite(raw)) cost.value = raw
}

/** token 数写成人类看得懂的短形式：1234 → 1.2K。 */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(Math.round(value))
  if (value < 1_000_000) {
    const k = value / 1000
    return `${k < 10 ? k.toFixed(1) : Math.round(k)}K`
  }
  const m = value / 1_000_000
  return `${m < 10 ? m.toFixed(1) : Math.round(m)}M`
}

/** 花费：低于一美分给四位小数，否则两位。 */
export function formatCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0'
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`
}

export function useSession() {
  return {
    rules: readonly(rules),
    pendingRules: readonly(pendingRules),
    tokens: readonly(tokens),
    cost: readonly(cost),
    currentPreset,
    usedTokens,
    contextLimit,
    contextPercent,
    bindSession,
    applySnapshot,
    setPermissions,
    applyPreset,
    applyPending,
    applyUsage,
    applyCost,
  }
}
