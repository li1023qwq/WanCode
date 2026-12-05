// 工作区状态：侧边栏（SideBar）与工作区页共享同一份数据
// active === null 表示「未选择」，此时工作区页显示空态引导
import { computed, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'

export const DEFAULT_WORKSPACE = '默认工作区'

const workspaces = ref<string[]>([])
const active = ref<string | null>(null)
const adding = ref(false)
const pinned = ref<Record<string, boolean>>({})
const names = ref<Record<string, string>>({})
/** 默认工作区（未登记时的兜底目录）的真实路径 */
const defaultPath = ref<string | null>(null)
let loaded = false

/** 排序后的工作区：置顶在前 */
const ordered = computed(() =>
  [...workspaces.value].sort(
    (a, b) => Number(pinned.value[b] ?? false) - Number(pinned.value[a] ?? false),
  ),
)

async function refresh() {
  const settings = await invoke<{
    workspaces?: string[]
    workspace_names?: Record<string, string>
    pinned_workspaces?: string[]
  }>('get_settings')
  workspaces.value = settings.workspaces ?? []
  names.value = settings.workspace_names ?? {}
  const pinnedPaths = new Set(settings.pinned_workspaces ?? [])
  pinned.value = Object.fromEntries(workspaces.value.map(path => [path, pinnedPaths.has(path)]))
  // 默认工作区可能不在列表里：拿到它的真实路径，会话才知道归到哪一组
  try {
    defaultPath.value = await invoke<string>('default_workspace')
  } catch {
    defaultPath.value = null
  }
}

async function ensureLoaded() {
  if (loaded) return
  loaded = true
  try {
    await refresh()
  } catch (e) {
    console.warn('读取工作区失败', e)
  }
}

async function add() {
  adding.value = true
  try {
    const picked = await invoke<string | null>('pick_workspace')
    if (picked) {
      await invoke('add_workspace', { path: picked })
      await refresh()
      active.value = picked
      return picked
    }
    return null
  } catch (e) {
    console.warn('添加工作区失败', e)
    return null
  } finally {
    adding.value = false
  }
}

/** 选择默认工作区 */
async function selectDefault() {
  try {
    active.value = await invoke<string>('default_workspace')
  } catch (e) {
    console.warn('读取默认工作区失败', e)
  }
}

/** 从列表移除工作区（持久化）；若正被选中则回到未选择状态 */
async function remove(path: string) {
  await invoke('remove_workspace', { path })
  await refresh()
  if (active.value === path) active.value = null
}

/** 在系统资源管理器中打开工作区文件夹 */
async function openFolder(path?: string | null) {
  const target =
    path && path !== DEFAULT_WORKSPACE ? path : await invoke<string>('default_workspace')
  await invoke('open_folder', { path: target })
}

/** 把工作区路径复制到剪贴板。 */
async function copyPath(path?: string | null) {
  const target =
    path && path !== DEFAULT_WORKSPACE ? path : await invoke<string>('default_workspace')
  await invoke('write_clipboard_text', { text: target })
}

/** 取路径最后一段作为显示名 */
function basename(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || path
}

/** 显示名（支持本地重命名） */
function displayName(path: string) {
  return names.value[path] ?? basename(path)
}

/** 置顶 / 取消置顶（持久化） */
async function togglePin(path: string) {
  const next = !(pinned.value[path] ?? false)
  pinned.value[path] = next
  try {
    await invoke('set_workspace_pinned', { path, pinned: next })
  } catch (e) {
    pinned.value[path] = !next
    console.warn('保存工作区置顶状态失败', e)
  }
}

/** 本地重命名工作区（持久化） */
async function rename(path: string, name: string) {
  const trimmed = name.trim()
  const previous = names.value[path]
  if (trimmed) names.value[path] = trimmed
  else delete names.value[path]
  try {
    await invoke('rename_workspace', { path, name: trimmed })
  } catch (e) {
    if (previous === undefined) delete names.value[path]
    else names.value[path] = previous
    console.warn('保存工作区名称失败', e)
  }
}

export function useWorkspaces() {
  return {
    workspaces,
    ordered,
    active,
    adding,
    pinned,
    defaultPath,
    ensureLoaded,
    refresh,
    add,
    remove,
    openFolder,
    copyPath,
    selectDefault,
    basename,
    displayName,
    togglePin,
    rename,
  }
}