// 工作区文件树、文件预览与会话改动
//
// 文件本身在引擎那边（走 /api/fs/*），这里只做三件事：
// 1. 把引擎返回的路径整理成树
// 2. 读文件内容给预览
// 3. 拉当前会话改过的文件
import { invoke } from '@tauri-apps/api/core'
import { computed, ref, watch } from 'vue'
import { usePanels } from './panels'
import { friendlyError } from './errors'

export interface FsEntry {
  /** 相对工作区根目录的路径；目录条目带结尾分隔符 */
  path: string
  type: 'file' | 'directory'
}

export type FileContent =
  | { kind: 'text'; text: string }
  | { kind: 'binary'; size: number }
  | { kind: 'too-large'; size: number }

export interface FileDiff {
  file: string
  patch: string
  additions: number
  deletions: number
  status: 'added' | 'deleted' | 'modified'
  more?: boolean
}

export interface TreeNode {
  /** 显示名：路径最后一段 */
  name: string
  /** 相对工作区根目录的路径，统一用 / 分隔 */
  path: string
  type: 'file' | 'directory'
  children: TreeNode[]
  /** 子目录是否已经拉过 */
  loaded: boolean
  expanded: boolean
  /** 文件字节数；目录没有这个意义 */
  size?: number
  /** 修改时间（毫秒时间戳） */
  mtime?: number
}

/** 一个条目的静态信息。 */
export interface StatEntry {
  path: string
  type: 'file' | 'directory'
  size: number
  /** 修改时间（毫秒时间戳） */
  mtime: number
}

/** 引擎给的是 Windows 风格路径，目录带结尾 `\`：统一成 / 便于显示与拼接。 */
function normalize(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

/** 字节数写成人能读的大小。 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, '')} KB`
  const mb = kb / 1024
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, '')} MB`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 列表里只放 MM-DD HH:mm；完整时间放 title 里。 */
export function formatWhen(ms: number): string {
  const d = new Date(ms)
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 完整时间：年-月-日 时:分:秒。 */
export function formatFull(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

function nameOf(path: string): string {
  const parts = normalize(path).split('/')
  return parts[parts.length - 1] || path
}

/** 目录在前，文件在后，同类按名字排。 */
function toNodes(entries: FsEntry[]): TreeNode[] {
  return entries
    .map((entry) => {
      const path = normalize(entry.path)
      return {
        name: nameOf(path),
        path,
        type: entry.type,
        children: [] as TreeNode[],
        loaded: false,
        expanded: false,
      }
    })
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
}

const directory = ref<string | null>(null)
const roots = ref<TreeNode[]>([])
const loading = ref(false)
const error = ref<string | null>(null)

const previewPath = ref<string | null>(null)
const preview = ref<FileContent | null>(null)
const previewLoading = ref(false)

const diffs = ref<FileDiff[]>([])
const results = ref<TreeNode[]>([])
const searching = ref(false)

async function listDir(dir: string, path?: string): Promise<FsEntry[]> {
  return invoke<FsEntry[]>('list_files', { directory: dir, path: path ?? null })
}

/** 一次 stat 最多几条（后端的限制）。 */
const STAT_CHUNK = 500

/** 批量查一批条目的大小与修改时间；查不到的直接没有这一条。 */
async function statEntries(paths: string[]): Promise<Map<string, StatEntry>> {
  const map = new Map<string, StatEntry>()
  if (!directory.value || !paths.length) return map
  // 后端一次最多收 500 条，多的分批问
  for (let i = 0; i < paths.length; i += STAT_CHUNK) {
    const chunk = paths.slice(i, i + STAT_CHUNK)
    try {
      const res = await invoke<{ ok: boolean; entries: StatEntry[] }>('stat_entries', {
        directory: directory.value,
        paths: chunk,
      })
      if (!res.ok) continue
      for (const entry of res.entries) map.set(entry.path, entry)
    } catch {
      // 拿不到信息就不显示这一列，不影响浏览
    }
  }
  return map
}

/** 给一批节点补上大小与修改时间。 */
async function fillMeta(nodes: TreeNode[]) {
  const map = await statEntries(nodes.map((node) => node.path))
  for (const node of nodes) {
    const info = map.get(node.path)
    if (!info) continue
    node.size = info.size
    node.mtime = info.mtime
  }
}

/** 载入工作区根目录。 */
async function load(dir: string) {
  directory.value = dir
  roots.value = []
  results.value = []
  previewPath.value = null
  preview.value = null
  loading.value = true
  error.value = null
  try {
    roots.value = toNodes(await listDir(dir))
    void fillMeta(roots.value)
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    loading.value = false
  }
}

/** 在树里按路径找节点。 */
function findNode(list: TreeNode[], path: string): TreeNode | undefined {
  for (const node of list) {
    if (node.path === path) return node
    if (node.type === 'directory') {
      const hit = findNode(node.children, path)
      if (hit) return hit
    }
  }
  return undefined
}

/**
 * 当前看得见的行（按树的顺序摊平）。
 *
 * 键盘上下左右走的就是这张表：只有展开的目录才把子节点摊进来，
 * 收起一个目录，它下面的行立刻从表里消失。
 */
const visibleRows = computed<TreeNode[]>(() => {
  const rows: TreeNode[] = []
  const walk = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      rows.push(node)
      if (node.type === 'directory' && node.expanded) walk(node.children)
    }
  }
  walk(roots.value)
  return rows
})

/**
 * 键盘焦点落在哪一行。
 *
 * 焦点不直接用 DOM 记，而是记路径：每一行自己盯着这个值，
 * 对上了就把焦点拿过来 —— 树是递归渲染的，这样不用谁去找谁。
 */
const focusedPath = ref<string | null>(null)

/** 把键盘焦点移到某一行（路径不在可见行里就当没这回事）。 */
function focusRow(path: string) {
  focusedPath.value = path
}

/**
 * 收起全部目录。
 *
 * 只清展开标记，已经拉过的子目录留着缓存，再展开不用重新问引擎。
 */
function collapseAll() {
  const walk = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.type !== 'directory') continue
      node.expanded = false
      walk(node.children)
    }
  }
  walk(roots.value)
  focusedPath.value = null
}

/** 展开 / 收起目录：第一次展开时才去拉子目录。 */
async function toggle(node: TreeNode) {
  if (node.type !== 'directory') return
  node.expanded = !node.expanded
  if (!node.expanded || node.loaded || !directory.value) return
  try {
    node.children = toNodes(await listDir(directory.value, node.path))
    node.loaded = true
    void fillMeta(node.children)
  } catch (e) {
    error.value = friendlyError(e)
  }
}

/** 打开文件预览。 */
async function open(node: TreeNode) {
  if (node.type !== 'file') return
  await openPath(node.path)
}

/** 按路径打开文件预览（搜索结果也要用）。 */
async function openPath(path: string) {
  if (!directory.value) return
  previewPath.value = path
  previewLoading.value = true
  preview.value = null
  try {
    preview.value = await invoke<FileContent>('read_file', {
      directory: directory.value,
      path,
    })
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    previewLoading.value = false
  }
}

/** 新建文件 / 文件夹的结果。 */
export interface CreateResult {
  ok: boolean
  /** 成功时给出相对工作区根目录的路径 */
  path?: string
  /** 失败原因：invalid-name / invalid-kind / not-found / exists / outside / failed */
  reason?: string
}

/** 后端给的失败原因翻成人话。根级新建与目录内新建共用这一份。 */
export const REASON_TEXT: Record<string, string> = {
  'invalid-name': '名字不能为空，也不能带路径分隔符',
  'invalid-kind': '不认识的新建类型',
  'not-found': '这个目录不在了',
  exists: '这里已经有同名的东西了',
  outside: '只能在工作区里新建',
  failed: '创建失败，可能是权限不够',
}

/** 重新拉一个目录的内容，并把目录展开 —— 新建完条目要能立刻看见。 */
async function refreshDirectory(node: TreeNode) {
  if (node.type !== 'directory' || !directory.value) return
  node.expanded = true
  try {
    node.children = toNodes(await listDir(directory.value, node.path))
    node.loaded = true
    void fillMeta(node.children)
  } catch (e) {
    error.value = friendlyError(e)
  }
}

/** 在工作区里新建文件或文件夹。 */
async function createEntry(
  dir: string,
  name: string,
  kind: 'file' | 'directory',
): Promise<CreateResult> {
  if (!directory.value) return { ok: false, reason: 'not-found' }
  try {
    return await invoke<CreateResult>('create_entry', {
      directory: directory.value,
      dir: dir || null,
      name,
      kind,
    })
  } catch (e) {
    // 后端返回的是结构化原因（invalid-name / exists …）；这里只是它自己崩了，
    // 归到通用的「创建失败」，原始细节留在控制台。
    console.debug('wancode: 新建条目失败', e)
    return { ok: false, reason: 'failed' }
  }
}

/**
 * 在工作区根目录新建条目。
 *
 * 树的最上面一层没有节点可挂「＋」，所以根级新建从面板工具栏发起：
 * 建完把根目录重拉一遍，新东西立刻露出来（已展开的子目录保持展开）。
 */
async function createAtRoot(name: string, kind: 'file' | 'directory'): Promise<CreateResult> {
  const res = await createEntry('', name, kind)
  if (res.ok) await refreshAll()
  return res
}

/** 在系统文件管理器里定位一个条目；打不开就返回 false。 */
async function revealEntry(path: string): Promise<boolean> {
  if (!directory.value) return false
  try {
    return await invoke<boolean>('reveal_entry', { directory: directory.value, path })
  } catch {
    return false
  }
}

/** 把相对路径复制到剪贴板。 */
async function copyRelative(path: string): Promise<boolean> {
  try {
    await invoke('write_clipboard_text', { text: path })
    return true
  } catch {
    return false
  }
}

/** 按名字搜工作区里的文件。 */
async function search(query: string) {
  const q = query.trim()
  if (!q || !directory.value) {
    results.value = []
    return
  }
  searching.value = true
  try {
    const entries = await invoke<FsEntry[]>('find_files', {
      directory: directory.value,
      query: q,
      limit: 200,
    })
    results.value = toNodes(entries)
    void fillMeta(results.value)
  } catch (e) {
    error.value = friendlyError(e)
    results.value = []
  } finally {
    searching.value = false
  }
}

/** 拉当前会话改过的文件。 */
async function loadDiffs(sessionId: string | null) {
  if (!sessionId) {
    diffs.value = []
    return
  }
  try {
    diffs.value = await invoke<FileDiff[]>('get_diffs', { sessionId })
  } catch {
    // 会话刚建时引擎可能还没算 diff，失败就先空着
    diffs.value = []
  }
}

/**
 * 刷新工作区文件：已经展开的目录重新拉一遍，展开状态留着。
 *
 * 展开标记在节点自己身上，所以这里只换 children、不重建节点，
 * 展开状态自然就保住了。
 */
async function refreshAll() {
  const dir = directory.value
  if (!dir) return
  // 先记住哪些目录拉过内容
  const loaded: string[] = []
  const walk = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.type !== 'directory' || !node.loaded) continue
      loaded.push(node.path)
      walk(node.children)
    }
  }
  walk(roots.value)

  const fresh = toNodes(await listDir(dir))
  roots.value = fresh
  void fillMeta(fresh)

  // 再把拉过的目录按层级（短的在前）重新拉一遍
  for (const path of loaded.sort((a, b) => a.length - b.length)) {
    const node = findNode(roots.value, path)
    if (!node) continue
    node.children = toNodes(await listDir(dir, path))
    node.loaded = true
    node.expanded = true
    void fillMeta(node.children)
  }
}

// 顶栏会话菜单里的「刷新目录」只发一个计数信号，树的缓存与展开状态仍然归这一页
const panels = usePanels()
watch(() => panels.refreshes.files, () => void refreshAll())

export function useFiles() {
  return {
    directory,
    roots,
    loading,
    error,
    previewPath,
    preview,
    previewLoading,
    diffs,
    results,
    searching,
    /** 当前看得见的行：键盘上下左右走的就是它 */
    visibleRows,
    /** 键盘焦点落在哪一行 */
    focusedPath,
    load,
    toggle,
    open,
    openPath,
    search,
    loadDiffs,
    findNode,
    refreshDirectory,
    refreshAll,
    collapseAll,
    focusRow,
    createEntry,
    createAtRoot,
    revealEntry,
    copyRelative,
  }
}
