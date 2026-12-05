// 引擎桥：调用 Rust 命令，订阅 SSE 事件，维护消息流状态
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { computed, ref, readonly, watch } from 'vue'
import { useWorkspaces } from './workspaces'
import { useModels } from './models'
import { useSession, type PermissionRule, type TokenUsage } from './session'
import { useForms } from './forms'
import { friendlyError } from './errors'

export type Kind = 'user' | 'assistant' | 'thinking' | 'tool' | 'status'
export type ToolState = 'pending' | 'running' | 'done' | 'failed'
export type PermissionDecision = 'once' | 'always' | 'reject'

export interface Msg {
  id: string
  kind: Kind
  text: string
  toolName?: string
  /** 工具入参摘要（命令、路径等） */
  toolSummary?: string
  /** 工具入参原样：卡片展开后「输入」那一段就是它 */
  toolInput?: Record<string, unknown>
  toolState?: ToolState
  /** status 片段的级别：error（本轮失败）/ info（本轮已停止） */
  status?: 'error' | 'info'
  /** 这一段开始的时刻（毫秒）：思考时长从这儿起算 */
  startedAt?: number
  /** 这一段结束的时刻；思考还在跑时没有 */
  endedAt?: number
}

/** 待用户授权的请求（agent 想执行命令 / 读写文件等）。 */
export interface PermissionRequest {
  id: string
  session_id: string
  action: string
  resources: string[]
  message?: string
}

/** 会话归属的工作区目录。 */
export interface SessionLocation {
  directory: string
}

/** 会话时间戳（毫秒）。 */
export interface SessionTime {
  created: number
  updated: number
  /** 归档时间；未归档为 undefined */
  archived?: number
  /** 执行开始时间 */
  busy?: number
  /** 执行结束时间 */
  idle?: number
}

/** 会话级权限规则（引擎 2.3.2 的 Permission.Ruleset）。 */
export type SessionPermissionRule = PermissionRule

/** 会话累计的 token 用量。 */
export type SessionTokenUsage = TokenUsage

/** 引擎侧的会话（OpenCode v2）。 */
export interface SessionInfo {
  id: string
  title: string
  parentID?: string
  location: SessionLocation
  time: SessionTime
  /** 会话级元数据：WanCode 把置顶时间戳写在这里，跟着会话走 */
  metadata?: Record<string, unknown>
  /** 会话级权限规则集；输入框的权限胶囊读写它 */
  permissions?: readonly SessionPermissionRule[]
  /** 累计 token 用量；输入框的上下文胶囊靠它算占比 */
  tokens?: SessionTokenUsage
  /** 累计花费（美元） */
  cost?: number
}

/**
 * 提示词附件：引擎 2.3.2 契约里的 files 项。
 * uri 必须是 file:// 绝对路径，引擎自己读文件内容。
 */
export interface PromptFile {
  uri: string
  name?: string
}

/**
 * 提示词附件：引擎 2.3.2 契约里的 `skills` 项，只要技能 id。
 */
export interface PromptSkill {
  id: string
}

/** 会话列表的一页。 */
export interface SessionsPage {
  items: SessionInfo[]
  next_cursor?: string
}

interface HistoryPart {
  id: string
  kind: Kind
  text: string
  tool_name?: string
  tool_summary?: string
  /** 工具入参原样 */
  tool_input?: Record<string, unknown>
  tool_state?: string
  /** status 片段的级别：error / info */
  status?: string
  /** 引擎给的分段时间：思考时长直接用它，不用自己猜 */
  time?: {
    created?: number
    completed?: number
  }
}

interface EngineStatus {
  running: boolean
  port: number | null
  workspace: string | null
}

type BackendEvent =
  | { type: 'session_created'; session_id: string }
  | { type: 'session_deleted'; session_id: string }
  | { type: 'text_delta'; session_id: string; part_id: string; delta: string }
  | { type: 'text_ended'; session_id: string; part_id: string; text: string }
  | { type: 'reasoning_delta'; session_id: string; part_id: string; delta: string }
  | { type: 'reasoning_ended'; session_id: string; part_id: string; text: string }
  | { type: 'tool_started'; session_id: string; part_id: string; tool_name: string }
  | {
      type: 'tool_input'
      session_id: string
      part_id: string
      summary?: string
      input?: Record<string, unknown>
    }
  | { type: 'tool_finished'; session_id: string; part_id: string; state: string; output?: string }
  | { type: 'execution_started'; session_id: string }
  | { type: 'execution_finished'; session_id: string; ok: boolean; error?: string }
  | { type: 'usage_updated'; session_id: string; tokens: unknown; cost?: number }
  | {
      type: 'permission_asked'
      session_id: string
      request_id: string
      action: string
      resources: string[]
      message?: string
    }
  | { type: 'permission_replied'; session_id: string; request_id: string; reply: string }
  | { type: 'form_changed'; session_id: string }

export type EnginePhase = 'idle' | 'starting' | 'ready' | 'error'

const messages = ref<Msg[]>([])
const sessions = ref<SessionInfo[]>([])
const archivedSessions = ref<SessionInfo[]>([])
const phase = ref<EnginePhase>('idle')
const lastError = ref<string | null>(null)
const busy = ref(false)
const permissions = ref<PermissionRequest[]>([])

/** 当前等待用户确认的请求（多个时按到达顺序逐个处理）。 */
const pendingPermission = computed(() => permissions.value[0] ?? null)

const sessionId = ref<string | null>(null)
/** 当前会话所属的工作区目录：切换工作区时用它判断要不要收起会话。 */
let sessionDir: string | null = null
let unlisten: UnlistenFn | null = null
let booted = false

const EVENT_CHANNEL = 'opencode://event'

/** 单页条数：服务端默认一页只有 10 条，逐页翻太碎。 */
const PAGE_SIZE = 100

const IS_WINDOWS = /windows/i.test(navigator.userAgent)

function toolStateOf(s: string | undefined): ToolState {
  return s === 'pending' || s === 'running' || s === 'failed' ? s : 'done'
}

/**
 * 会话此刻是否仍在执行。
 *
 * 引擎执行开始写 time.busy、结束写 time.idle，只有 busy 晚于 idle
 * 才说明还在跑。不能看「最后一条消息是不是 idle」：切模型、切 agent 都会
 * 产生更靠后的消息，旧会话打开时几乎总会被误判成正在执行。
 */
export function sessionBusy(s: SessionInfo | null | undefined): boolean {
  const busyAt = s?.time?.busy
  const idleAt = s?.time?.idle
  if (typeof busyAt !== 'number') return false
  return typeof idleAt !== 'number' || busyAt > idleAt
}

/** 比较两个目录是不是同一个（斜杠统一，Windows 下不区分大小写）。 */
export function sameDir(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const norm = (p: string) => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return IS_WINDOWS ? s.toLowerCase() : s
  }
  return norm(a) === norm(b)
}

/** 只在当前打开的会话上应用增量事件，避免后台会话串台。 */
function isCurrent(ev: { session_id: string }): boolean {
  return sessionId.value !== null && ev.session_id === sessionId.value
}

function upsert(partId: string, init: Msg): Msg {
  const existing = messages.value.find((m) => m.id === partId)
  if (existing) return existing
  messages.value.push(init)
  return messages.value[messages.value.length - 1]
}

function appendDelta(partId: string, kind: Kind, delta: string) {
  const msg = upsert(partId, { id: partId, kind, text: '' })
  msg.text += delta
  // 实时事件不带时间：本地记一份起止，思考时长才有得算
  if (msg.startedAt === undefined) msg.startedAt = Date.now()
  if (kind === 'thinking') msg.endedAt = undefined
}

function finishPart(partId: string, kind: Kind, text: string) {
  const msg = upsert(partId, { id: partId, kind, text: '' })
  msg.text = text
  if (msg.startedAt === undefined) msg.startedAt = Date.now()
  if (kind === 'thinking') msg.endedAt = Date.now()
}

/**
 * 一轮执行结束时的结论文案。
 *
 * 中断只是用户自己停的，说一句就行；失败要把引擎给的原因带上，
 * 否则用户只看到助手不吭声，不知道是模型挂了还是网络断了。
 */
function turnStatusText(level: 'error' | 'info', detail?: string | null): string {
  if (level === 'info') return '本轮执行已停止。'
  const reason = (detail ?? '').trim()
  return reason ? `本轮执行失败：${reason}` : '本轮执行失败，请确认所选模型可用。'
}

/** 状态片段的自增 id：实时推送没有引擎给的 part id。 */
let statusSeq = 0

/** 往时间线里插一条本轮结论。 */
function pushTurnStatus(level: 'error' | 'info', detail?: string | null) {
  messages.value.push({
    id: `status-${++statusSeq}`,
    kind: 'status',
    status: level,
    text: turnStatusText(level, detail),
  })
}

function onEvent(ev: BackendEvent) {
  switch (ev.type) {
    case 'session_created':
    case 'session_deleted':
      // 会话列表变了：重新拉一次。不要在这里动 sessionId ——
      // 事件来自所有会话，抢走用户选中的会话比列表慢一拍更糟。
      scheduleRefresh()
      return
    case 'text_delta':
      if (isCurrent(ev)) appendDelta(ev.part_id, 'assistant', ev.delta)
      return
    case 'text_ended':
      if (isCurrent(ev)) finishPart(ev.part_id, 'assistant', ev.text)
      return
    case 'reasoning_delta':
      if (isCurrent(ev)) appendDelta(ev.part_id, 'thinking', ev.delta)
      return
    case 'reasoning_ended':
      if (isCurrent(ev)) finishPart(ev.part_id, 'thinking', ev.text)
      return
    case 'tool_started': {
      if (!isCurrent(ev)) return
      const msg = upsert(ev.part_id, {
        id: ev.part_id,
        kind: 'tool',
        text: '',
        toolName: ev.tool_name,
      })
      msg.toolName = ev.tool_name
      msg.toolState = 'running'
      return
    }
    case 'tool_input': {
      if (!isCurrent(ev)) return
      const msg = upsert(ev.part_id, { id: ev.part_id, kind: 'tool', text: '' })
      if (ev.summary) msg.toolSummary = ev.summary
      if (ev.input) msg.toolInput = ev.input
      return
    }
    case 'tool_finished': {
      if (!isCurrent(ev)) return
      const msg = upsert(ev.part_id, { id: ev.part_id, kind: 'tool', text: '' })
      msg.toolState = toolStateOf(ev.state)
      // 输出为空时保留已有内容（失败事件可能不带 output）
      if (ev.output) msg.text = ev.output
      return
    }
    case 'execution_started':
      if (isCurrent(ev)) busy.value = true
      return
    case 'execution_finished':
      if (isCurrent(ev)) {
        busy.value = false
        // 失败 / 中断都要留在时间线上：只置一个全局错误没人看得见
        if (!ev.ok) pushTurnStatus(ev.error === '已中断' ? 'info' : 'error', ev.error)
        // 收尾时读一次会话，把最终用量与花费拿回来（SSE 不是每次都推）
        void useSession().bindSession(ev.session_id)
      }
      return
    case 'usage_updated':
      if (isCurrent(ev)) {
        const session = useSession()
        session.applyUsage(ev.tokens)
        if (typeof ev.cost === 'number') session.applyCost(ev.cost)
      }
      return
    case 'permission_asked': {
      if (!isCurrent(ev)) return
      if (permissions.value.some((p) => p.id === ev.request_id)) return
      permissions.value.push({
        id: ev.request_id,
        session_id: ev.session_id,
        action: ev.action,
        resources: ev.resources ?? [],
        message: ev.message,
      })
      return
    }
    case 'permission_replied':
      if (isCurrent(ev)) {
        permissions.value = permissions.value.filter((p) => p.id !== ev.request_id)
      }
      return
    case 'form_changed':
      // 表单新建 / 已回答 / 已取消：重新拉一次待填表单
      useForms().onFormChanged(ev.session_id)
      return
    default:
      return
  }
}

/** 当前选中的工作区目录：会话按目录归属。 */
function activeWorkspace(): string | null {
  return useWorkspaces().active.value
}

/** 取完一页再取下一页，直到没有更多。 */
async function fetchAll(archived: boolean): Promise<SessionInfo[]> {
  const out: SessionInfo[] = []
  let cursor: string | null = null
  for (;;) {
    // 显式标注 page：游标在循环里被回写，TS 推断时会绕成环（TS7022）
    const page: SessionsPage = await invoke<SessionsPage>('list_sessions', {
      archived,
      directory: null,
      cursor,
      limit: PAGE_SIZE,
    })
    out.push(...page.items)
    // 末页可能返回「空列表 + 仍有游标」，所以以本页为空作为到底的判据
    const next = page.next_cursor ?? null
    if (!next || page.items.length === 0) break
    cursor = next
  }
  return out
}

/**
 * 拉取全部会话（含归档）。
 *
 * 不按工作区过滤：侧边栏要按工作区分组展示会话，
 * 只拉当前工作区的话，别的目录里的会话就再也找不回来了。
 */
async function refreshSessions() {
  try {
    const [active, archived] = await Promise.all([fetchAll(false), fetchAll(true)])
    sessions.value = active
    archivedSessions.value = archived
  } catch {
    // 会话列表失败不影响主流程
  }
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null

/** 会话事件很密（每条消息都会推一次），合并成一次刷新。 */
function scheduleRefresh() {
  if (refreshTimer) return
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void refreshSessions()
  }, 400)
}

/** 订阅事件并确保引擎在运行。重复调用无副作用。 */
export async function boot(workspace?: string): Promise<void> {
  if (booted) return
  booted = true
  phase.value = 'starting'
  lastError.value = null

  unlisten ??= await listen<BackendEvent>(EVENT_CHANNEL, (e) => onEvent(e.payload))

  try {
    // 重复调用安全：工作区未变返回现有实例，变了由 Rust 侧重启
    const status = await invoke<EngineStatus>('engine_start', {
      workspace: workspace ?? null,
      cliPath: null,
      port: null,
    })
    phase.value = 'ready'
    lastError.value = null
    if (status.running) {
      void refreshSessions()
      // 模型目录与默认模型：输入框里的模型 chip 靠它
      void useModels().refreshCatalog()
    }
  } catch (e) {
    phase.value = 'error'
    lastError.value = friendlyError(e)
    booted = false // 允许重试
  }
}

/** 停止引擎并解除事件订阅（供设置页/退出时使用）。 */
export async function shutdown(): Promise<void> {
  await invoke('engine_stop').catch(() => {})
  unlisten?.()
  unlisten = null
  booted = false
  busy.value = false
  permissions.value = []
  phase.value = 'idle'
}

/** 发送用户消息：首条消息自动创建会话。 */
export async function send(
  text: string,
  files: PromptFile[] = [],
  skills: PromptSkill[] = [],
): Promise<void> {
  const trimmed = text.trim()
  if (!trimmed || phase.value !== 'ready' || busy.value) return

  try {
    if (!sessionId.value) {
      // 还没建会话：把用户选好的模型直接带进新会话，首条消息就用它
      const model = useModels().pendingModel.value
      const created = await invoke<SessionInfo>('new_session', {
        title: trimmed.slice(0, 32),
        directory: activeWorkspace(),
        modelId: model?.id ?? null,
        providerId: model?.providerID ?? null,
        variant: model?.variant ?? null,
      })
      sessionId.value = created.id
      sessionDir = created.location?.directory ?? activeWorkspace()
      // 首条消息之前把选好的权限预设写进去：agent 动手时就按新规则来
      await useSession().applyPending(created.id)
      void useModels().bindSession(created.id)
      void useSession().bindSession(created.id)
      useForms().bindSession(created.id)
      void refreshSessions()
    }
    messages.value.push({
      id: `user-${Date.now()}`,
      kind: 'user',
      text: trimmed,
    })
    busy.value = true // 先置忙，等 execution.started 接管
    await invoke('send_prompt', { sessionId: sessionId.value, text: trimmed, files, skills })
  } catch (e) {
    busy.value = false
    lastError.value = friendlyError(e)
  }
}

/** 中断当前会话的运行；服务端会通过 execution.finished 事件同步最终状态。 */
export async function interrupt(): Promise<void> {
  if (!sessionId.value || !busy.value) return
  try {
    await invoke('interrupt_session', { sessionId: sessionId.value })
  } catch (e) {
    lastError.value = friendlyError(e)
  }
}

/**
 * 新建会话的可选参数：目录、标题、模型都能指定。
 *
 * 三个都不给就在当前工作区建一个「新会话」，用输入框里选好的模型。
 */
export interface NewSessionOptions {
  /** 会话归属目录；省略就是当前工作区 */
  directory?: string
  /** 会话标题；省略就是「新会话」 */
  title?: string
  /** 建会话就用这个模型；省略就用输入框里待用的那个 */
  model?: { id: string; providerID: string; variant?: string }
}

/** 新建会话：归属当前工作区目录。 */
export async function newSession(opts: NewSessionOptions = {}): Promise<string | null> {
  const dir = opts.directory ?? activeWorkspace()
  try {
    const model = opts.model ?? useModels().pendingModel.value
    const created = await invoke<SessionInfo>('new_session', {
      title: opts.title?.trim() || '新会话',
      directory: dir,
      modelId: model?.id ?? null,
      providerId: model?.providerID ?? null,
      variant: model?.variant ?? null,
    })
    sessionId.value = created.id
    sessionDir = created.location?.directory ?? dir
    messages.value = []
    busy.value = false
    permissions.value = []
    await useSession().applyPending(created.id)
    void useModels().bindSession(created.id)
    void useSession().bindSession(created.id)
    useForms().bindSession(created.id)
    void refreshSessions()
    return created.id
  } catch (e) {
    lastError.value = friendlyError(e)
    return null
  }
}

/** 打开历史会话：拉取消息并切换到该会话的事件流。 */
export async function openSession(id: string): Promise<void> {
  try {
    const parts = await invoke<HistoryPart[]>('get_messages', { sessionId: id })
    sessionId.value = id
    messages.value = parts.map((p) => {
      // 历史里的 idle 片段只带引擎给的原因，统一的文案在前端生成
      if (p.kind === 'status') {
        const level = p.status === 'info' ? 'info' : 'error'
        return { id: p.id, kind: p.kind, status: level, text: turnStatusText(level, p.text) }
      }
      return {
        id: p.id,
        kind: p.kind,
        text: p.text,
        toolName: p.tool_name,
        toolSummary: p.tool_summary,
        toolInput: p.tool_input,
        toolState: p.tool_state ? toolStateOf(p.tool_state) : undefined,
        startedAt: p.time?.created,
        endedAt: p.time?.completed,
      }
    })
    permissions.value = []
    // 运行态问服务端：切走的会话可能正在跑
    const info = await invoke<SessionInfo>('get_session', { sessionId: id }).catch(() => null)
    busy.value = sessionBusy(info)
    sessionDir = info?.location?.directory ?? null
    // 会话自带的模型 / 模式：输入框的 chip 要跟着会话走
    void useModels().bindSession(id)
    useSession().applySnapshot(info)
    void loadPermissions(id)
    // 表单是会话级的：切会话要换掉待填的那张
    useForms().bindSession(id)
  } catch (e) {
    lastError.value = friendlyError(e)
  }
}

/** 关闭当前会话：清空消息与引用（不停止引擎）。 */
export async function closeSession(): Promise<void> {
  sessionId.value = null
  sessionDir = null
  messages.value = []
  busy.value = false
  permissions.value = []
  void useModels().bindSession(null)
  void useSession().bindSession(null)
  useForms().bindSession(null)
}

/** 拉取会话待授权的请求：补上事件订阅建立之前发出的请求。 */
async function loadPermissions(id: string): Promise<void> {
  try {
    const list = await invoke<PermissionRequest[]>('list_permissions', { sessionId: id })
    if (sessionId.value !== id) return
    permissions.value = list.map((p) => ({
      id: p.id,
      session_id: p.session_id,
      action: p.action,
      resources: p.resources ?? [],
      message: p.message,
    }))
  } catch {
    // 拉取失败不影响主流程；后续的 permission.asked 事件仍会补上
  }
}

/** 回复授权请求：允许一次 / 总是允许 / 拒绝。 */
export async function replyPermission(
  requestId: string,
  decision: PermissionDecision,
  message?: string,
): Promise<void> {
  const index = permissions.value.findIndex((p) => p.id === requestId)
  if (index < 0 || !sessionId.value) return
  const target = permissions.value[index]
  // 乐观移除：服务端确认后才会推 permission.replied，失败则放回
  permissions.value.splice(index, 1)
  try {
    await invoke('reply_permission', {
      sessionId: sessionId.value,
      requestId,
      decision,
      message: message ?? null,
    })
  } catch (e) {
    permissions.value.splice(index, 0, target)
    lastError.value = friendlyError(e)
  }
}

/**
 * 更新会话（标题 / 归档状态 / 元数据）：只把要改的字段发给引擎。
 *
 * `refresh` 关掉时不重新拉列表：批量改多个会话时，由调用方统一拉一次，
 * 否则每个会话都触发一次全量拉取，慢得离谱。
 */
export async function updateSession(
  id: string,
  patch: { title?: string; archived?: boolean; metadata?: Record<string, unknown> },
  refresh = true,
): Promise<void> {
  await invoke('update_session', {
    sessionId: id,
    title: patch.title ?? null,
    archived: patch.archived ?? null,
    metadata: patch.metadata ?? null,
  })
  if (refresh) await refreshSessions()
}

/** 删除会话：引擎侧真删，删掉当前会话时一并清空时间线。 */
export async function deleteSession(id: string): Promise<void> {
  await invoke('delete_session', { sessionId: id })
  if (sessionId.value === id) await closeSession()
  await refreshSessions()
}

/** 清掉全局错误提示：用户把提示条关掉了就别再顶在界面上。 */
export function clearError(): void {
  lastError.value = null
}

/** 让引擎重读工作区配置（改了 AGENTS.md 之类之后调它）。
 *
 * 引擎会重建所有已加载的工作区：待授权的请求与待填的表单随之作废，
 * 正在跑的会话在下一步边界接着跑。界面上的旧条目要跟着清掉。
 */
export async function reloadConfig(): Promise<void> {
  try {
    await invoke('reload_location')
    // 引擎重建时把待授权的请求与待填的表单都取消了：界面上别留着旧条目
    permissions.value = []
    await useForms().refresh(sessionId.value)
  } catch (e) {
    lastError.value = friendlyError(e)
  }
}

// 切换工作区：引擎实例不变（会话各自带目录），但会话列表与当前会话都要跟着换
watch(
  () => useWorkspaces().active.value,
  (dir) => {
    if (sessionDir && dir && !sameDir(sessionDir, dir)) {
      sessionId.value = null
      sessionDir = null
      messages.value = []
      busy.value = false
      permissions.value = []
      void useModels().bindSession(null)
      void useSession().bindSession(null)
      useForms().bindSession(null)
    }
    void refreshSessions()
  },
)

/** 当前会话在引擎侧的信息：按会话 id 找那一条，没有会话就是 undefined。 */
function current(): SessionInfo | undefined {
  const id = sessionId.value
  if (!id) return undefined
  return sessions.value.find((s) => s.id === id)
}

export function useEngine() {
  return {
    messages: readonly(messages),
    sessionId: readonly(sessionId),
    sessions: readonly(sessions),
    current,
    archivedSessions: readonly(archivedSessions),
    phase: readonly(phase),
    lastError: readonly(lastError),
    busy: readonly(busy),
    permissions: readonly(permissions),
    pendingPermission,
    send,
    interrupt,
    boot,
    shutdown,
    newSession,
    openSession,
    closeSession,
    updateSession,
    deleteSession,
    refresh: refreshSessions,
    replyPermission,
    reloadConfig,
    clearError,
  }
}
