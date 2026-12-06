<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useWorkspaces, DEFAULT_WORKSPACE } from '../composables/workspaces'
import { useSessions, type SessionMeta, type SessionPinScope } from '../composables/sessions'
import { useEngine, sameDir } from '../composables/engine'
import Icon from './Icon.vue'
import ChromeButton from './ChromeButton.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import NewSessionDialog from './NewSessionDialog.vue'
import PanelResizer from './PanelResizer.vue'

type View = 'home' | 'workspace' | 'settings'

const props = defineProps<{ view: View; section?: string }>()
const emit = defineEmits<{
  select: [v: string]
  navigate: [v: View]
}>()

const sections = [
  { key: 'updates', label: '更新' },
  { key: 'general', label: '通用' },
  { key: 'engine', label: '引擎' },
  { key: 'appearance', label: '外观' },
  { key: 'keys', label: '服务密钥' },
  { key: 'about', label: '关于' },
]

/** 新建会话弹窗：目录、标题、模型都在里面选。 */
const newOpen = ref(false)
const newDir = ref('')

const {
  ordered, active, adding, pinned, defaultPath, ensureLoaded, add, remove, openFolder, copyPath,
  selectDefault, displayName, togglePin: toggleWsPin, rename: renameWs,
} = useWorkspaces()
const {
  list, globalPinned, groups, archivedList, meta, currentId, openWithWorkspace,
  rename: renameSession, togglePin: toggleSessionPin, toggleWorkspacePin, setPinned,
  archive, archiveMany, restore, remove: removeSession,
} = useSessions()
const { newSession, reloadConfig } = useEngine()

watch(
  () => props.view,
  v => {
    if (v === 'workspace') void ensureLoaded()
  },
  { immediate: true },
)

/* ---------- 弹出菜单 ---------- */
interface MenuItem {
  icon: string
  label: string
  danger?: boolean
  action: () => void
}
const menu = ref<{ top: number; right: number; items: MenuItem[] } | null>(null)

function openMenu(e: MouseEvent, items: MenuItem[]) {
  hidePreview()
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const height = items.length * 40 + 16
  const below = r.bottom + 4
  menu.value = {
    // 下方空间不足时向上展开
    top: below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 4) : below,
    right: Math.max(8, window.innerWidth - r.right - 4),
    items,
  }
}
function runMenu(item: MenuItem) {
  menu.value = null
  item.action()
}

/**
 * 工作区「更多」：新建会话 / 置顶 / 打开文件夹 / 复制路径 / 重新加载配置 /
 * 编辑分组 / 移除分组（登记过的才有） / 归档该工作区的会话。
 */
function rowMenu(e: MouseEvent, row: WorkspaceRow) {
  const path = row.registry ?? rowPath(row)
  const items: MenuItem[] = [
    { icon: 'plus', label: '新建会话…', action: () => openNewSession(path) },
  ]
  if (row.registered) {
    items.push(
      { icon: 'pin', label: row.pinned ? '取消置顶' : '置顶', action: () => void toggleWsPin(path) },
    )
  }
  items.push(
    { icon: 'folder-open', label: '打开文件夹', action: () => void openFolder(path).catch(() => {}) },
    { icon: 'copy', label: '复制路径', action: () => void copyPath(path).catch(() => {}) },
    { icon: 'refresh', label: '重新加载配置', action: () => void reloadConfig() },
  )
  if (row.registered) {
    items.push(
      { icon: 'edit', label: '编辑分组', action: () => startWsRename(path) },
      { icon: 'trash', label: '移除分组', danger: true, action: () => void remove(path).catch(() => {}) },
    )
  }
  if (row.all.length) {
    items.push({
      icon: 'archive',
      label: '归档该工作区的会话',
      action: () => void archiveGroup(row),
    })
  }
  openMenu(e, items)
}

/** 会话「更多」：置顶 / 分组内置顶 / 重命名 / 打开文件夹 / 批量操作 / 归档 / 删除任务 */
function sessionMenu(e: MouseEvent, id: string) {
  const s = meta.value[id]
  const dir = s?.directory
  openMenu(e, [
    { icon: 'pin', label: s?.pinned ? '取消置顶' : '置顶', action: () => toggleSessionPin(id) },
    {
      icon: 'pin',
      label: s?.wsPinAt ? '取消工作区置顶' : '在工作区内置顶',
      action: () => toggleWorkspacePin(id),
    },
    { icon: 'edit', label: '重命名', action: () => startSessionRename(id) },
    // 打开会话自己的目录：会话属于哪个项目就打开哪个，不是当前工作区
    { icon: 'folder-open', label: '打开文件夹', action: () => void openFolder(dir).catch(() => {}) },
    { icon: 'copy', label: '复制路径', action: () => void copyPath(dir).catch(() => {}) },
    { icon: 'batch', label: '批量操作', action: () => enterBatch(id) },
    { icon: 'archive', label: '归档', action: () => void archive(id) },
    { icon: 'trash', label: '删除任务', danger: true, action: () => askDelete([id]) },
  ])
}

/** 归档一整组的会话：按目录一起收起来。 */
async function archiveGroup(g: { all: SessionMeta[] }) {
  await archiveMany(g.all.map(s => s.id))
}

/** 分组标题：默认工作区用它自己的名字，登记过的用登记名，其余取目录名。 */
function groupLabel(dir: string): string {
  if (!dir) return '未指定工作区'
  if (defaultPath.value && dir === defaultPath.value) return '默认工作区'
  return displayName(dir)
}

/** 侧栏的一行 = 一个工作区：默认工作区、登记过的、以及只在会话里出现过的目录。 */
interface WorkspaceRow {
  /** 目录；默认工作区路径还没读出来时是 DEFAULT_WORKSPACE 哨兵值 */
  dir: string
  /** 登记表里的原路径：置顶 / 重命名 / 移除都按它来 */
  registry?: string
  /** 默认工作区 */
  isDefault: boolean
  /** 在登记表里（可置顶 / 重命名 / 移除） */
  registered: boolean
  label: string
  /** 组内会话（不含全局置顶的） */
  sessions: SessionMeta[]
  /** 组内全部会话（含全局置顶的），用来算个数和整组归档 */
  all: SessionMeta[]
  pinned: boolean
}

/**
 * 合并出唯一一份工作区列表。
 *
 * 以前「项目」和「工作区」各画一份，同一个目录在侧栏出现两次。
 * 这里以三处来源求并集：默认工作区、登记表、会话分组（只在会话里出现过的目录），
 * 顺序沿用分组排序：默认工作区 → 登记顺序（置顶在前）→ 其余按最近活动。
 */
const workspaceRows = computed<WorkspaceRow[]>(() => {
  const rows: WorkspaceRow[] = []
  /** 已经被上方行认领的会话分组，避免再画一遍 */
  const used = new Set<string>()
  const groupOf = (dir: string | null) =>
    dir ? groups.value.find(g => sameDir(g.dir, dir)) : undefined

  const def = groupOf(defaultPath.value)
  if (def) used.add(def.dir)
  rows.push({
    dir: def?.dir ?? defaultPath.value ?? DEFAULT_WORKSPACE,
    isDefault: true,
    registered: false,
    label: '默认工作区',
    sessions: def?.sessions ?? [],
    all: def?.all ?? [],
    pinned: false,
  })

  for (const w of ordered.value) {
    // 默认工作区允许同时登记在列表里：只画一次
    if (sameDir(w, defaultPath.value) || sameDir(w, def?.dir)) continue
    const g = groupOf(w)
    if (g) used.add(g.dir)
    rows.push({
      dir: g?.dir ?? w,
      registry: w,
      isDefault: false,
      registered: true,
      label: displayName(w),
      sessions: g?.sessions ?? [],
      all: g?.all ?? [],
      pinned: !!pinned.value[w],
    })
  }

  for (const g of groups.value) {
    if (used.has(g.dir)) continue
    rows.push({
      dir: g.dir,
      isDefault: false,
      registered: false,
      label: groupLabel(g.dir),
      sessions: g.sessions,
      all: g.all,
      pinned: false,
    })
  }
  return rows
})

/* ---------- 工作区展开 / 收起 ---------- */
const COLLAPSE_KEY = 'wancode.sidebarCollapsed'

function loadCollapsed(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, boolean>)
      : {}
  } catch {
    return {}
  }
}

/** 收起的目录：默认全部展开，刷新 / 重启后保持。 */
const collapsed = ref<Record<string, boolean>>(loadCollapsed())

watch(
  collapsed,
  state => {
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify(state))
    } catch {
      // 本机存不了就只记在内存里
    }
  },
  { deep: true },
)

/** 折叠键：统一斜杠并去掉尾部斜杠，同一个目录只记一份。 */
function foldKey(dir: string): string {
  return dir.replace(/\\/g, '/').replace(/\/+$/, '')
}

function isCollapsed(dir: string): boolean {
  return !!collapsed.value[foldKey(dir)]
}

function setCollapsed(dir: string, next: boolean) {
  const key = foldKey(dir)
  if (!!collapsed.value[key] === next) return
  collapsed.value = { ...collapsed.value, [key]: next }
}

/** 行动作的真实目录：默认工作区的哨兵值换成它的真实路径。 */
function rowPath(row: WorkspaceRow): string {
  return row.dir === DEFAULT_WORKSPACE ? (defaultPath.value ?? '') : row.dir
}

/**
 * 点工作区文件夹：展开 / 收起它下面的会话，展开时顺便切到这个工作区。
 * 和资源管理器一致：点开是「进去看看」，再点一下是「先折起来」。
 */
function toggleRow(row: WorkspaceRow) {
  const next = !isCollapsed(row.dir)
  setCollapsed(row.dir, next)
  // 收起不切工作区；展开时才顺势进去看看
  if (next) return
  if (row.dir === DEFAULT_WORKSPACE) void selectDefault()
  else if (row.dir && !sameDir(row.dir, active.value)) active.value = row.dir
}

// 会话把当前工作区切过去时（首页最近项目、打开别的目录里的会话），那一行要自动展开
watch(active, dir => {
  if (!dir) return
  const row = workspaceRows.value.find(r => sameDir(r.dir, dir))
  if (row) setCollapsed(row.dir, false)
})

/** 已归档默认收起：归档本来就是「先收起来」，铺满一屏反而让人找不到东西。 */
const archiveOpen = ref(false)

/* ---------- 悬停预览 ---------- */
/**
 * 停在分组标题上一会儿，弹一张小卡片：名字、会话数、目录。
 *
 * 侧栏窄，目录路径常年被省略号吃掉 —— 预览就是补这个。
 * 放在 body 上（Teleport），不然会被侧栏的 overflow 裁掉。
 */
const preview = ref<{ label: string; dir: string; count: number; left: number; top: number } | null>(
  null,
)
let previewTimer: ReturnType<typeof setTimeout> | undefined

function schedulePreview(row: WorkspaceRow, event: MouseEvent) {
  clearTimeout(previewTimer)
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  previewTimer = setTimeout(() => {
    if (menu.value) return
    preview.value = {
      label: row.label,
      dir: row.dir,
      count: row.all.length,
      // 贴着侧栏右边；右边放不下就贴着窗口右边
      left: Math.min(rect.right + 10, window.innerWidth - 280),
      top: Math.max(8, Math.min(rect.top - 4, window.innerHeight - 116)),
    }
  }, 420)
}

function hidePreview() {
  clearTimeout(previewTimer)
  preview.value = null
}

onBeforeUnmount(hidePreview)

/* ---------- 行内重命名 ---------- */
const editingId = ref<string | null>(null)
const editingWs = ref<string | null>(null)
const draft = ref('')

async function focusRename() {
  await nextTick()
  const input = document.querySelector<HTMLInputElement>('.rename-input')
  input?.focus()
  input?.select()
}
function startSessionRename(id: string) {
  editingWs.value = null
  editingId.value = id
  draft.value = meta.value[id]?.title ?? ''
  void focusRename()
}
function commitSessionRename() {
  if (editingId.value) renameSession(editingId.value, draft.value)
  editingId.value = null
}
function startWsRename(w: string) {
  editingId.value = null
  editingWs.value = w
  draft.value = displayName(w)
  void focusRename()
}
function commitWsRename() {
  if (editingWs.value) void renameWs(editingWs.value, draft.value)
  editingWs.value = null
}

/* ---------- 批量操作 ---------- */
const batchMode = ref(false)
const selected = ref<string[]>([])

function enterBatch(id?: string) {
  batchMode.value = true
  selected.value = id ? [id] : []
}
function toggleSelect(id: string) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter(x => x !== id)
    : [...selected.value, id]
}
function selectAll() {
  selected.value = list.value.map(s => s.id)
}
function cancelBatch() {
  batchMode.value = false
  selected.value = []
}
async function archiveSelected() {
  await archiveMany([...selected.value])
  cancelBatch()
}
function deleteSelected() {
  askDelete([...selected.value])
}

/** 某个会话在给定作用域里是否置顶。 */
function pinnedIn(id: string, scope: SessionPinScope): boolean {
  const s = meta.value[id]
  if (!s) return false
  return scope === 'global' ? s.pinAt > 0 : s.wsPinAt > 0
}

/** 批量置顶按钮的文案：选中的都置顶了，按钮就变成「取消…」。 */
function batchPinLabel(scope: SessionPinScope): string {
  const label = scope === 'global' ? '全局置顶' : '区内置顶'
  if (!selected.value.length) return label
  return selected.value.every(id => pinnedIn(id, scope)) ? `取消${label}` : label
}

/** 批量置顶：全都置顶了就一起取消，否则一起置顶。 */
async function batchPin(scope: SessionPinScope) {
  const ids = [...selected.value]
  if (!ids.length) return
  const all = ids.every(id => pinnedIn(id, scope))
  await setPinned(ids, scope, !all)
  cancelBatch()
}

/* ---------- 删除确认 ---------- */
/** 待删的会话 id：确认之后才真删。 */
const pendingDelete = ref<string[]>([])
const deleting = ref(false)

function askDelete(ids: string[]) {
  if (ids.length) pendingDelete.value = ids
}

const deleteMessage = computed(() => {
  const ids = pendingDelete.value
  if (ids.length > 1) return `确定永久删除选中的 ${ids.length} 个会话吗？此操作不可撤销。`
  const title = meta.value[ids[0]]?.title || '未命名会话'
  return `确定永久删除「${title}」吗？此操作不可撤销。`
})

async function doDelete() {
  if (!pendingDelete.value.length) return
  deleting.value = true
  try {
    for (const id of pendingDelete.value) await removeSession(id)
    pendingDelete.value = []
    cancelBatch()
  } finally {
    deleting.value = false
  }
}

/* ---------- 添加会话 ---------- */
/** 快速建一个会话：就在当前工作区，不用挑目录和模型。 */
async function addSession(workspace?: string) {
  if (workspace) active.value = workspace
  else if (active.value === null) await selectDefault()
  void newSession()
}

/** 打开新建会话弹窗：目录、标题、模型都能选。 */
function openNewSession(dir: string) {
  newDir.value = dir
  newOpen.value = true
}

/**
 * 打开历史会话。
 *
 * 会话属于哪个目录，就把当前工作区切过去：右侧文件面板要跟着会话走，
 * 不然聊的是 B 项目的会话、看的却是 A 项目的文件。
 */
async function openSession(id: string) {
  await openWithWorkspace(id)
}
</script>

<template>
  <div class="sidebar-wrap">
    <aside class="sidebar" @scroll="hidePreview">
      <!-- 设置 -->
      <template v-if="view === 'settings'">
        <div class="group-label">设置项</div>
        <div class="list">
          <button
            v-for="s in sections"
            :key="s.key"
            class="item"
            :class="{ active: s.key === section }"
            @click="emit('select', s.key)"
          >
            {{ s.label }}
          </button>
        </div>
      </template>

      <!-- 工作区：一份列表，每一项是可展开的项目文件夹 -->
      <template v-else-if="view === 'workspace'">
        <!-- 置顶：全局置顶的会话单列在最上面 -->
        <template v-if="globalPinned.length">
          <div class="group-label icon-label">
            <Icon name="pin" :size="11" />
            <span>置顶</span>
          </div>
          <div class="list">
            <button
              v-for="s in globalPinned"
              :key="s.id"
              class="item"
              :class="{ active: s.id === currentId }"
              :title="s.title"
              @click="batchMode ? toggleSelect(s.id) : void openSession(s.id)"
            >
              <span v-if="batchMode" class="check" :class="{ on: selected.includes(s.id) }">
                <Icon name="batch" :size="14" />
              </span>
              <Icon v-else name="pin" :size="14" class="pin-icon" />
              <input
                v-if="editingId === s.id"
                v-model="draft"
                class="rename-input"
                spellcheck="false"
                @click.stop
                @keydown.enter.stop.prevent="commitSessionRename"
                @keydown.esc.stop.prevent="editingId = null"
                @blur="commitSessionRename"
              />
              <span v-else class="ellipsis">{{ s.title || '未命名会话' }}</span>
              <span v-if="!batchMode" class="row-actions" @click.stop>
                <ChromeButton icon="more" title="更多" @activate="sessionMenu($event, s.id)" />
              </span>
            </button>
          </div>
        </template>

        <!-- 工作区：默认工作区 / 登记过的 / 只出现在会话里的目录，合并成一份 -->
        <div class="group-label row-between">
          <span>工作区</span>
          <span class="label-actions">
            <button v-if="batchMode" class="mini-btn" @click="selectAll">全选</button>
            <button v-else class="mini-btn" @click="enterBatch()">批量</button>
            <button class="mini-btn" :disabled="adding" @click="add">
              {{ adding ? '选择中…' : '添加' }}
            </button>
          </span>
        </div>
        <div class="list">
          <template v-for="row in workspaceRows" :key="row.dir">
            <div
              class="ws-head"
              :class="{ active: sameDir(row.dir, active) }"
              :title="row.dir === DEFAULT_WORKSPACE ? '默认工作区' : row.dir"
              @click="toggleRow(row)"
              @mouseenter="schedulePreview(row, $event)"
              @mouseleave="hidePreview"
            >
              <Icon
                name="chevron-down"
                :size="13"
                class="fold-caret"
                :class="{ closed: isCollapsed(row.dir) }"
              />
              <Icon :name="row.isDefault ? 'home' : 'folder'" :size="13" class="ws-icon" />
              <input
                v-if="editingWs === row.registry"
                v-model="draft"
                class="rename-input"
                spellcheck="false"
                @click.stop
                @keydown.enter.stop.prevent="commitWsRename"
                @keydown.esc.stop.prevent="editingWs = null"
                @blur="commitWsRename"
              />
              <span v-else class="ellipsis">{{ row.label }}</span>
              <Icon v-if="row.pinned" name="pin" :size="12" class="pin-icon" />
              <span class="ws-count">{{ row.all.length }}</span>
              <!-- 悬停时浮在最右边的操作层：不占布局，盖住数量 -->
              <span class="row-actions" @click.stop>
                <ChromeButton icon="plus" :size="14" :box="22" title="在该工作区新建会话" @activate="addSession(rowPath(row) || undefined)" />
                <ChromeButton icon="more" :size="14" :box="22" title="更多" @activate="rowMenu($event, row)" />
              </span>
            </div>
            <!-- 折叠后不画会话：长列表撑开侧栏的问题也就没有了 -->
            <button
              v-for="s in isCollapsed(row.dir) ? [] : row.sessions"
              :key="s.id"
              class="item nested"
              :class="{ active: s.id === currentId }"
              :title="s.title"
              @click="batchMode ? toggleSelect(s.id) : void openSession(s.id)"
            >
              <span v-if="batchMode" class="check" :class="{ on: selected.includes(s.id) }">
                <Icon name="batch" :size="14" />
              </span>
              <Icon v-else-if="s.pinned || s.wsPinAt" name="pin" :size="14" class="pin-icon" />
              <Icon v-else name="spark" :size="14" />
              <input
                v-if="editingId === s.id"
                v-model="draft"
                class="rename-input"
                spellcheck="false"
                @click.stop
                @keydown.enter.stop.prevent="commitSessionRename"
                @keydown.esc.stop.prevent="editingId = null"
                @blur="commitSessionRename"
              />
              <span v-else class="ellipsis">{{ s.title || '未命名会话' }}</span>
              <span v-if="!batchMode" class="row-actions" @click.stop>
                <ChromeButton icon="more" title="更多" @activate="sessionMenu($event, s.id)" />
              </span>
            </button>
          </template>
        </div>

        <!-- 批量操作条 -->
        <div v-if="batchMode" class="batch-bar">
          <span class="batch-count">已选 {{ selected.length }} 项</span>
          <div class="batch-actions">
            <button class="mini-btn" :disabled="!selected.length" @click="batchPin('global')">
              {{ batchPinLabel('global') }}
            </button>
            <button class="mini-btn" :disabled="!selected.length" @click="batchPin('workspace')">
              {{ batchPinLabel('workspace') }}
            </button>
            <button class="mini-btn" :disabled="!selected.length" @click="archiveSelected">归档</button>
            <button class="mini-btn danger" :disabled="!selected.length" @click="deleteSelected">删除</button>
            <button class="mini-btn" @click="cancelBatch">取消</button>
          </div>
        </div>

        <!-- 已归档：默认收起，点标题展开 -->
        <template v-if="archivedList.length">
          <button
            class="group-label archive-head"
            :aria-expanded="archiveOpen"
            @click="archiveOpen = !archiveOpen"
          >
            <Icon
              name="chevron-down"
              :size="12"
              class="fold-caret"
              :class="{ closed: !archiveOpen }"
            />
            <Icon name="archive" :size="11" />
            <span>已归档</span>
            <span class="ws-count">{{ archivedList.length }}</span>
          </button>
          <div v-if="archiveOpen" class="list">
            <button
              v-for="s in archivedList"
              :key="s.id"
              class="item archived"
              :title="s.title"
              @click="void openSession(s.id)"
            >
              <Icon name="archive" :size="14" />
              <span class="ellipsis">{{ s.title || '未命名会话' }}</span>
              <span class="row-actions" @click.stop>
                <ChromeButton icon="archive-restore" title="恢复" @activate="restore(s.id)" />
              </span>
            </button>
          </div>
        </template>
      </template>

      <div class="spacer" />

      <!-- 弹出菜单 -->
      <template v-if="menu">
        <div class="menu-mask" @click="menu = null" />
        <div class="menu-pop" :style="{ top: menu.top + 'px', right: menu.right + 'px' }">
          <button
            v-for="item in menu.items"
            :key="item.label"
            class="menu-item"
            :class="{ danger: item.danger }"
            @click="runMenu(item)"
          >
            <Icon :name="item.icon" :size="16" />
            {{ item.label }}
          </button>
        </div>
      </template>


      <NewSessionDialog
        :open="newOpen"
        :directory="newDir"
        @close="newOpen = false"
        @created="newOpen = false"
      />

      <!-- 删会话不可撤销，删之前问一句 -->
      <ConfirmDialog
        :open="pendingDelete.length > 0"
        title="永久删除会话"
        :message="deleteMessage"
        :confirm-text="pendingDelete.length > 1 ? `永久删除 ${pendingDelete.length} 项` : '永久删除'"
        :busy="deleting"
        @confirm="doDelete"
        @close="pendingDelete = []"
      />
    </aside>
    <!-- 侧栏宽度手柄：宽度写在 --sidebar-w 上，样式表自己读 -->
    <PanelResizer />

    <!-- 悬停预览卡片：放在 body 上，不然会被侧栏的 overflow 裁掉 -->
    <Teleport to="body">
      <div
        v-if="preview"
        class="ws-preview"
        :style="{ left: preview.left + 'px', top: preview.top + 'px' }"
        aria-hidden="true"
      >
        <div class="preview-title">
          <Icon name="folder" :size="14" />
          <strong>{{ preview.label }}</strong>
        </div>
        <div class="preview-stats">{{ preview.count }} 个会话</div>
        <div class="preview-path">{{ preview.dir }}</div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* 宽度由手柄写进 --sidebar-w；没拖过时用默认的 248px */
.sidebar-wrap {
  position: relative;
  flex: 0 0 auto;
  width: var(--sidebar-w, 248px);
  /* 撑满舞台高度，侧栏自己滚动：不这么做，侧栏会长到内容高度被外层裁掉 */
  height: 100%;
  min-height: 0;
  display: flex;
}
.sidebar {
  width: 100%;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 8px 16px 16px;
  gap: 4px;
  overflow-x: hidden;
  overflow-y: auto;
  /* 要滚动但不要滚动条：滚轮 / 触控板照常滚，轨道不占宽度 */
  scrollbar-width: none;
}
.sidebar::-webkit-scrollbar { display: none; }
.group-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  margin: 16px 0 4px 8px;
}
/* 带图标的分组标题（置顶） */
.group-label.icon-label {
  display: flex;
  align-items: center;
  gap: 4px;
}
/* 已归档标题：整个标题行是折叠按钮，跟工作区分组头对齐（图标落在 24px） */
.group-label.archive-head {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 28px;
  margin: 16px 0 4px 0;
  padding: 0 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  text-align: left;
  color: var(--text-3);
  cursor: var(--cursor-default);
  transition: background 120ms ease, color 120ms ease;
}
.group-label.archive-head:hover {
  background: var(--inset);
  color: var(--text-2);
}
.group-label.archive-head .ws-count { margin-left: 2px; }
.row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 4px;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
/* 分组标题行：折叠箭头 + 文件夹图标 + 名字 + 会话数 */
.ws-head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  cursor: var(--cursor-default);
  transition: background 120ms ease, color 120ms ease;
}
.ws-head .ellipsis { flex: 1; }
/* 折叠箭头：展开朝下，收起转成朝右 */
.fold-caret {
  flex: none;
  color: var(--text-3);
  transition: transform 140ms ease;
}
.fold-caret.closed { transform: rotate(-90deg); }
.ws-icon { flex: none; }
/* 分组标题右侧的小动作（批量 / 添加） */
.label-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.ws-head:hover { background: var(--inset); }
.ws-head.active { background: var(--inset); color: var(--text-1); }
.ws-head:hover .row-actions { opacity: 1; }
/* 数量固定在最右边；悬停时被浮上来的操作按钮层盖住 */
.ws-count {
  margin-left: auto;
  flex: none;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-3);
}
/* 组里的会话缩进一级：看得出它属于上面那个分组 */
.item.nested { padding-left: 22px; }
.item {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  cursor: var(--cursor-default);
  transition: background 120ms ease, color 120ms ease;
}
.item .ellipsis { flex: 1; }
/* 悬停整行时才露出本行操作按钮 */
.row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 120ms ease;
}
.item:hover .row-actions { opacity: 1; }
.item:hover { background: var(--inset); }
/* 工作区行：操作按钮浮在最右边，盖住数量，像一层悬浮的操作面板 */
.ws-head .row-actions {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  padding: 2px;
  border-radius: 8px;
  background: var(--inset);
  box-shadow: 0 0 0 4px var(--inset);
}
.item.active {
  background: var(--inset);
  color: var(--text-1);
  font-weight: 600;
}
.item.add {
  margin-top: 2px;
  color: var(--text-3);
}
.item.add:hover { color: var(--text-2); }
.item.archived { color: var(--text-3); }
.item:disabled { opacity: 0.6; }
.ellipsis {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rename-input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--card);
  color: var(--text-1);
  font-family: inherit;
  font-size: 13px;
  outline: none;
}
.pin-icon { color: var(--accent); }
.check {
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  color: var(--text-3);
}
.check.on { color: var(--accent); }
.mini-btn {
  border: none;
  background: transparent;
  color: var(--text-3);
  font-family: inherit;
  font-size: 11px;
  padding: 2px 4px;
  border-radius: 4px;
  cursor: var(--cursor-default);
}
.mini-btn:hover { color: var(--text-2); background: var(--inset); }
.mini-btn:disabled { opacity: 0.4; }
.mini-btn.danger { color: var(--danger); }
.batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px;
  margin-top: 4px;
  padding: 4px 4px 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--inset);
}
.batch-count {
  font-size: 11px;
  color: var(--text-2);
}
.batch-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 2px;
}
.spacer { flex: 1; }
.menu-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
}
.menu-pop {
  position: fixed;
  z-index: 100;
  min-width: 184px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 14px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 38px;
  padding: 0 12px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 14px;
  text-align: left;
  cursor: var(--cursor-default);
  transition: background 120ms ease;
}
.menu-item:hover { background: var(--inset); }
.menu-item.danger { color: var(--danger); }
.menu-item.danger:hover { background: rgba(201, 63, 56, 0.08); }

/* 悬停预览卡片：只在悬停时出现，不吃鼠标事件 */
.ws-preview {
  position: fixed;
  z-index: 210;
  width: 250px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
  pointer-events: none;
  animation: preview-in 120ms ease;
}
.preview-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--text-1);
  font-size: 12.5px;
}
.preview-title strong {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}
.preview-stats {
  font-size: 11.5px;
  color: var(--text-3);
}
.preview-path {
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.6;
  color: var(--text-2);
  word-break: break-all;
  user-select: text;
}

@keyframes preview-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
</style>