// 会话管理：会话本体在引擎（OpenCode v2）里，
// 置顶 / 重命名 / 归档 / 删除都落到引擎侧，重启后仍然保留。
import { computed, nextTick } from 'vue'
import { useEngine, sameDir, sessionBusy, type SessionInfo } from './engine'
import { useWorkspaces } from './workspaces'

export interface SessionMeta {
  id: string
  title: string
  pinned: boolean
  archived: boolean
  /** 全局置顶时间戳（毫秒）；0 表示未置顶 */
  pinAt: number
  /** 分组内置顶时间戳（毫秒）；0 表示未置顶 */
  wsPinAt: number
  /** 会话此刻是否仍在执行 */
  busy: boolean
  /** 会话归属的工作区目录 */
  directory: string
  /** 最后更新时间（毫秒） */
  updated: number
}

/** 置顶的作用域：全局（单列在最上面）/ 分组内（只在本组里靠前）。 */
export type SessionPinScope = 'global' | 'workspace'

/** 置顶时间戳写在会话 metadata 的哪个键上（与老版一致）。 */
const PIN_KEYS: Record<SessionPinScope, string> = {
  global: 'globalPinnedAt',
  workspace: 'workspacePinnedAt',
}

/** 按工作区分组的一组会话。 */
export interface SessionGroup {
  /** 会话归属的目录 */
  dir: string
  /** 组内会话（不含全局置顶的），分组置顶的排前面 */
  sessions: SessionMeta[]
  /** 组内全部会话（含全局置顶的），用来算个数 */
  all: SessionMeta[]
  /** 组内最近一次活动时间 */
  latest: number
}

const engine = useEngine()

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 置顶时间戳：写在会话 metadata 的 `wancode.globalPinnedAt` / `wancode.workspacePinnedAt`。
 *
 * 元数据存在会话自己身上，所以置顶跟着会话走 —— 换工作区、重启应用都在。
 */
export function sessionPinAt(
  session: SessionInfo | null | undefined,
  scope: SessionPinScope = 'global',
): number {
  const own = isRecord(session?.metadata?.wancode) ? session.metadata!.wancode as Record<string, unknown> : {}
  const value = own[PIN_KEYS[scope]]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** 在引擎会话列表里找一个会话（含已归档）。 */
function findSession(id: string): SessionInfo | undefined {
  return (
    engine.sessions.value.find(s => s.id === id) ??
    engine.archivedSessions.value.find(s => s.id === id)
  )
}

function toMeta(s: SessionInfo, archived: boolean): SessionMeta {
  const pinAt = sessionPinAt(s, 'global')
  const wsPinAt = sessionPinAt(s, 'workspace')
  return {
    id: s.id,
    title: s.title || '未命名会话',
    pinned: pinAt > 0,
    archived,
    pinAt,
    wsPinAt,
    busy: sessionBusy(s),
    directory: s.location?.directory ?? '',
    updated: s.time?.updated ?? 0,
  }
}

/** 引擎会话 → 侧栏用的元数据（活跃 + 已归档）。 */
const meta = computed<Record<string, SessionMeta>>(() => {
  const next: Record<string, SessionMeta> = {}
  for (const s of engine.sessions.value) next[s.id] = toMeta(s, false)
  for (const s of engine.archivedSessions.value) next[s.id] = toMeta(s, true)
  return next
})

/** 活跃会话：全局置顶在前，其余按更新时间倒序。 */
const list = computed(() =>
  Object.values(meta.value)
    .filter(s => !s.archived)
    .sort((a, b) => b.pinAt - a.pinAt || b.updated - a.updated),
)

/** 全局置顶的会话：单列在侧栏最上面。 */
const globalPinned = computed(() =>
  list.value.filter(s => s.pinAt > 0),
)

/**
 * 会话按工作区分组。
 *
 * 全局置顶的会话不进组（它们在上面单列着）；组内先看分组置顶，再看更新时间。
 */
const groups = computed<SessionGroup[]>(() => {
  const map = new Map<string, SessionMeta[]>()
  for (const s of list.value) {
    const all = map.get(s.directory) ?? []
    all.push(s)
    map.set(s.directory, all)
  }
  const result: SessionGroup[] = []
  for (const [dir, all] of map) {
    result.push({
      dir,
      all,
      sessions: all
        .filter(s => !s.pinned)
        .sort((a, b) => b.wsPinAt - a.wsPinAt || b.updated - a.updated),
      latest: all.reduce((max, s) => Math.max(max, s.updated), 0),
    })
  }
  return result
})

/**
 * 组的顺序：默认工作区第一，其余登记过的按登记顺序（置顶的在前），
 * 没登记过的按最近活动排。
 *
 * 登记顺序就是用户排好的顺序，别打乱。
 */
const orderedGroups = computed<SessionGroup[]>(() => {
  const ws = useWorkspaces()
  const rank = new Map<string, number>()
  const paths = [ws.defaultPath.value, ...ws.ordered.value].filter((p): p is string => !!p)
  paths.forEach((p, index) => {
    if (!rank.has(p)) rank.set(p, index)
  })
  const inRegistry = (dir: string) => rank.has(dir)
  return [...groups.value].sort((a, b) => {
    const ra = inRegistry(a.dir)
    const rb = inRegistry(b.dir)
    if (ra !== rb) return ra ? -1 : 1
    if (ra) return (rank.get(a.dir) ?? 0) - (rank.get(b.dir) ?? 0)
    return b.latest - a.latest
  })
})

/** 已归档会话：按更新时间倒序。 */
const archivedList = computed(() =>
  Object.values(meta.value)
    .filter(s => s.archived)
    .sort((a, b) => b.updated - a.updated),
)

const currentId = computed(() => engine.sessionId.value)

function current() {
  return currentId.value ? meta.value[currentId.value] : undefined
}

/** 打开历史会话（透传引擎实现，拉取消息并切换）。 */
function open(id: string) {
  return engine.openSession(id)
}

/**
 * 打开会话，并把工作区切到会话自己的目录。
 *
 * 文件面板要跟着会话走：聊的是 B 项目的会话，看到的也该是 B 项目的文件。
 * 切换之后等一拍再开会话，免得工作区切换带来的清理把刚打开的会话收掉。
 */
async function openWithWorkspace(id: string) {
  const ws = useWorkspaces()
  const dir = meta.value[id]?.directory
  if (dir && !sameDir(dir, ws.active.value)) {
    ws.active.value = dir
    await nextTick()
  }
  if (ws.active.value === null) await ws.selectDefault()
  await open(id)
}

/** 重命名会话：写到引擎，重启后仍然生效。 */
async function rename(id: string, title: string) {
  const next = title.trim() || '未命名会话'
  await engine.updateSession(id, { title: next })
}

/**
 * 置顶 / 取消置顶：写进会话 metadata，跟着会话走。
 *
 * `scope` 决定是全局置顶还是只在所在工作区里靠前。
 * 批量改的时候最后统一拉一次列表，别一个会话拉一次。
 */
async function setPinned(ids: string[], scope: SessionPinScope, pinned?: boolean) {
  const key = PIN_KEYS[scope]
  const stamp = Date.now()
  const targets = [...new Set(ids)]
  await Promise.all(
    targets.map(async (id, index) => {
      const session = findSession(id)
      if (!session) return
      const metadata = { ...(session.metadata ?? {}) }
      const own = isRecord(metadata.wancode) ? { ...metadata.wancode } : {}
      const next = pinned ?? typeof own[key] !== 'number'
      if (next) own[key] = stamp + index
      else delete own[key]
      metadata.wancode = own
      await engine.updateSession(id, { metadata }, false)
    }),
  )
  await engine.refresh()
}

/** 全局置顶 / 取消置顶。 */
async function togglePin(id: string) {
  await setPinned([id], 'global')
}

/** 分组内置顶 / 取消置顶。 */
async function toggleWorkspacePin(id: string) {
  await setPinned([id], 'workspace')
}

/** 归档会话；归档的是当前会话时一并关掉。 */
async function archive(id: string) {
  await engine.updateSession(id, { archived: true })
  if (engine.sessionId.value === id) await engine.closeSession()
}

/** 批量归档：整组会话一起收起来。 */
async function archiveMany(ids: string[]) {
  const targets = [...new Set(ids)]
  if (!targets.length) return
  await Promise.all(targets.map(id => engine.updateSession(id, { archived: true }, false)))
  if (engine.sessionId.value && targets.includes(engine.sessionId.value)) {
    await engine.closeSession()
  }
  await engine.refresh()
}

/** 取消归档。 */
async function restore(id: string) {
  await engine.updateSession(id, { archived: false })
}

/** 删除会话：引擎侧真删。 */
async function remove(id: string) {
  await engine.deleteSession(id)
}

export function useSessions() {
  return {
    meta,
    list,
    globalPinned,
    groups: orderedGroups,
    archivedList,
    currentId,
    current,
    open,
    openWithWorkspace,
    rename,
    togglePin,
    toggleWorkspacePin,
    setPinned,
    archive,
    archiveMany,
    restore,
    remove,
  }
}
