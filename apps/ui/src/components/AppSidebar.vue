<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue"
import { MessagePlugin } from "tdesign-vue-next"
import { friendlyError } from "../api/errors"
import { sessionPinAt, useSessionsStore, type SessionPinScope } from "../stores/sessions"
import BrandMark from "./BrandMark.vue"
import PanelResizer from "./PanelResizer.vue"
import type { SessionInfo } from "../api/types"

const emit = defineEmits<{ (e: "new-session"): void }>()
const store = useSessionsStore()

const renaming = ref("")
const renameValue = ref("")
const renameInput = ref<HTMLInputElement | HTMLInputElement[] | null>(null)
const workspaceRenaming = ref("")
const workspaceRenameValue = ref("")
const workspaceRenameInput = ref<HTMLInputElement | HTMLInputElement[] | null>(null)

const batchMode = ref(false)
const selected = ref<Set<string>>(new Set())
const archiveOpen = ref(false)
const deleteIds = ref<string[]>([])
const deleting = ref(false)
/** 正在新建会话的工作区目录，避免连点重复创建 */
const creatingIn = ref("")

type WorkspacePreference = { name?: string; pinnedAt?: number }
type WorkspaceGroup = {
  dir: string
  label: string
  all: SessionInfo[]
  sessions: SessionInfo[]
  pinnedAt: number
  latest: number
}
type MenuState = { kind: "session" | "workspace"; id: string; left: number; top: number }
type ActionItem = {
  id: string
  label: string
  icon: keyof typeof icons
  danger?: boolean
  separatorBefore?: boolean
  run: () => void
}
type ListRow =
  | { key: string; kind: "label"; label: string }
  | { key: string; kind: "archive"; count: number }
  | { key: string; kind: "workspace"; group: WorkspaceGroup }
  | { key: string; kind: "session"; session: SessionInfo }

const icons = {
  rename: "M4 20h4L18 10l-4-4L4 16v4Zm9-13 4 4M15 5l2-2 4 4-2 2",
  batch: "M4 5h16v14H4V5Zm4 4 2 2 4-4M8 15h8",
  pin: "M9 4h6l-1 6 4 3v2H6v-2l4-3-1-6Zm3 11v6",
  archive: "M4 7h16v13H4V7ZM3 3h18v4H3V3Zm6 8h6",
  restore: "M4 7h16v13H4V7ZM3 3h18v4H3V3Zm9 14v-5m-2 2 2-2 2 2",
  delete: "M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6m4-6v6",
  folder: "M3 6h6l2 2h10v11H3V6Z",
  chevron: "m9 6 6 6-6 6",
}

const WORKSPACE_KEY = "wancode.workspacePreferences"

function readWorkspacePreferences(): Record<string, WorkspacePreference> {
  try {
    const value = JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "{}")
    return value && typeof value === "object" && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

const workspacePreferences = ref<Record<string, WorkspacePreference>>(readWorkspacePreferences())

function saveWorkspacePreferences() {
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspacePreferences.value))
}

function setWorkspacePreference(dir: string, patch: WorkspacePreference) {
  workspacePreferences.value = {
    ...workspacePreferences.value,
    [dir]: { ...workspacePreferences.value[dir], ...patch },
  }
  saveWorkspacePreferences()
}

function dirLabel(dir: string) {
  const parts = dir.replaceAll("\\", "/").split("/").filter(Boolean)
  return parts.length ? parts[parts.length - 1] : dir || "未指定工作区"
}

function relativeTime(ms: number) {
  const diff = Date.now() - ms
  if (diff < 60_000) return "刚刚"
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Date(ms).toLocaleDateString("zh-CN")
}

function sessionTooltip(session: SessionInfo) {
  return `${session.title || "未命名会话"}\n${session.location?.directory ?? ""}\n${relativeTime(session.time.updated)}`
}

const globalPinned = computed(() =>
  store.sessions
    .filter((session) => sessionPinAt(session, "global") > 0)
    .sort((a, b) => sessionPinAt(b, "global") - sessionPinAt(a, "global")),
)

const groups = computed<WorkspaceGroup[]>(() => {
  const map = new Map<string, SessionInfo[]>()
  for (const session of store.sessions) {
    const dir = session.location?.directory ?? ""
    const list = map.get(dir) ?? []
    list.push(session)
    map.set(dir, list)
  }
  return [...map.entries()]
    .map(([dir, all]) => {
      const preference = workspacePreferences.value[dir] ?? {}
      const sessions = all
        .filter((session) => !sessionPinAt(session, "global"))
        .sort((a, b) => {
          const pinDifference = sessionPinAt(b, "workspace") - sessionPinAt(a, "workspace")
          return pinDifference || b.time.updated - a.time.updated
        })
      return {
        dir,
        all,
        sessions,
        label: preference.name?.trim() || dirLabel(dir),
        pinnedAt: preference.pinnedAt ?? 0,
        latest: Math.max(...all.map((session) => session.time.updated)),
      }
    })
    .sort((a, b) => b.pinnedAt - a.pinnedAt || b.latest - a.latest)
})

const listRows = computed<ListRow[]>(() => {
  const rows: ListRow[] = []
  if (globalPinned.value.length) {
    rows.push({ key: "label-pinned", kind: "label", label: "置顶" })
    for (const session of globalPinned.value) rows.push({ key: `session-${session.id}`, kind: "session", session })
  }
  if (groups.value.length) {
    rows.push({ key: "label-workspaces", kind: "label", label: "工作区" })
    for (const group of groups.value) {
      rows.push({ key: `workspace-${group.dir}`, kind: "workspace", group })
      for (const session of group.sessions) rows.push({ key: `session-${session.id}`, kind: "session", session })
    }
  }
  if (store.archivedSessions.length) {
    rows.push({ key: "archive-heading", kind: "archive", count: store.archivedSessions.length })
    if (archiveOpen.value) {
      for (const session of store.archivedSessions) rows.push({ key: `session-${session.id}`, kind: "session", session })
    }
  }
  return rows
})

const menu = ref<MenuState | null>(null)
const menuSession = computed(() => {
  if (menu.value?.kind !== "session") return null
  return [...store.sessions, ...store.archivedSessions].find((session) => session.id === menu.value?.id) ?? null
})
const menuGroup = computed(() => {
  if (menu.value?.kind !== "workspace") return null
  return groups.value.find((group) => group.dir === menu.value?.id) ?? null
})
const menuStyle = computed(() => ({ left: `${menu.value?.left ?? 0}px`, top: `${menu.value?.top ?? 0}px` }))

function closeMenu() {
  menu.value = null
}

function positionMenu(kind: MenuState["kind"], id: string, trigger: HTMLElement, height: number) {
  const rect = trigger.getBoundingClientRect()
  const width = 204
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
  const top = rect.bottom + height + 8 > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4
  hidePreview()
  menu.value = menu.value?.kind === kind && menu.value.id === id ? null : { kind, id, left, top }
}

function toggleSessionMenu(session: SessionInfo, event: MouseEvent) {
  const archived = Boolean(session.time.archived)
  positionMenu("session", session.id, event.currentTarget as HTMLElement, archived ? 100 : 268)
}

function toggleWorkspaceMenu(group: WorkspaceGroup, event: MouseEvent) {
  positionMenu("workspace", group.dir, event.currentTarget as HTMLElement, 142)
}

/** 工作区行上的加号：不用弹窗，直接在该工作区里开一个新会话 */
async function newSessionInWorkspace(group: WorkspaceGroup) {
  if (creatingIn.value) return
  creatingIn.value = group.dir
  hidePreview()
  try {
    await store.createSession({ directory: group.dir })
  } catch (error) {
    MessagePlugin.error(friendlyError(error, "新建会话失败，请重试"))
  } finally {
    creatingIn.value = ""
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!(event.target as Element | null)?.closest?.("[data-sidebar-menu]")) closeMenu()
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape") return
  closeMenu()
  hidePreview()
}

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown)
  document.addEventListener("keydown", onDocumentKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown)
  document.removeEventListener("keydown", onDocumentKeydown)
  clearTimeout(previewTimer)
})

async function startRename(session: SessionInfo) {
  closeMenu()
  renaming.value = session.id
  renameValue.value = session.title ?? ""
  await nextTick()
  const node = Array.isArray(renameInput.value) ? renameInput.value.at(-1) : renameInput.value
  node?.focus?.()
  node?.select?.()
}

async function commitRename() {
  if (!renaming.value) return
  const id = renaming.value
  const title = renameValue.value.trim()
  renaming.value = ""
  const before = [...store.sessions, ...store.archivedSessions].find((session) => session.id === id)?.title ?? ""
  if (title && title !== before) report(await store.rename(id, title))
}

async function startWorkspaceRename(group: WorkspaceGroup) {
  closeMenu()
  workspaceRenaming.value = group.dir
  workspaceRenameValue.value = group.label
  await nextTick()
  const node = Array.isArray(workspaceRenameInput.value) ? workspaceRenameInput.value.at(-1) : workspaceRenameInput.value
  node?.focus?.()
  node?.select?.()
}

function commitWorkspaceRename() {
  if (!workspaceRenaming.value) return
  const dir = workspaceRenaming.value
  const name = workspaceRenameValue.value.trim()
  setWorkspacePreference(dir, { name: name && name !== dirLabel(dir) ? name : undefined })
  workspaceRenaming.value = ""
}

function toggleWorkspacePin(group: WorkspaceGroup) {
  setWorkspacePreference(group.dir, { pinnedAt: group.pinnedAt ? 0 : Date.now() })
  closeMenu()
}

function report(ok: boolean) {
  if (!ok) MessagePlugin.error("操作未完成，请重试")
}

async function togglePin(session: SessionInfo, scope: SessionPinScope) {
  closeMenu()
  report(await store.setPinned([session.id], scope, !sessionPinAt(session, scope)))
}

async function archiveSession(session: SessionInfo, archived: boolean) {
  closeMenu()
  report(await store.archiveMany([session.id], archived))
}

async function archiveWorkspace(group: WorkspaceGroup) {
  closeMenu()
  report(await store.archiveMany(group.all.map((session) => session.id), true))
}

function startBatch(session: SessionInfo) {
  closeMenu()
  batchMode.value = true
  selected.value = new Set([session.id])
}

function openSession(session: SessionInfo) {
  if (session.time.archived) return
  if (batchMode.value) toggleSelected(session.id)
  else void store.selectSession(session.id)
}

function toggleSelected(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}

function exitBatch() {
  batchMode.value = false
  selected.value = new Set()
}

function toggleSelectAll() {
  selected.value = selected.value.size === store.sessions.length ? new Set() : new Set(store.sessions.map((session) => session.id))
}

const selectedSessions = computed(() => store.sessions.filter((session) => selected.value.has(session.id)))

function batchPinLabel(scope: SessionPinScope) {
  const allPinned = selectedSessions.value.length > 0 && selectedSessions.value.every((session) => sessionPinAt(session, scope))
  const label = scope === "global" ? "全局置顶" : "区内置顶"
  return allPinned ? `取消${label}` : label
}

async function batchPin(scope: SessionPinScope) {
  const sessions = selectedSessions.value
  if (!sessions.length) return
  const allPinned = sessions.every((session) => sessionPinAt(session, scope))
  const ok = await store.setPinned(sessions.map((session) => session.id), scope, !allPinned)
  report(ok)
  if (ok) exitBatch()
}

async function batchArchive() {
  if (!selectedSessions.value.length) return
  const ok = await store.archiveMany(selectedSessions.value.map((session) => session.id), true)
  report(ok)
  if (ok) exitBatch()
}

function requestDelete(ids: string[]) {
  closeMenu()
  deleteIds.value = [...new Set(ids)]
}

const deleteMessage = computed(() => {
  if (deleteIds.value.length > 1) return `确定永久删除选中的 ${deleteIds.value.length} 个会话吗？此操作不可撤销。`
  const session = [...store.sessions, ...store.archivedSessions].find((item) => item.id === deleteIds.value[0])
  return `确定永久删除「${session?.title || "未命名会话"}」吗？此操作不可撤销。`
})

async function confirmDelete() {
  if (!deleteIds.value.length) return
  deleting.value = true
  const ok = await store.removeMany(deleteIds.value)
  deleting.value = false
  report(ok)
  if (ok) {
    deleteIds.value = []
    exitBatch()
  }
}

function onDeleteVisible(visible: boolean) {
  if (!visible && !deleting.value) deleteIds.value = []
}

const sessionMenuItems = computed<ActionItem[]>(() => {
  const session = menuSession.value
  if (!session) return []
  if (session.time.archived) {
    return [
      { id: "restore", label: "取消归档", icon: "restore", run: () => void archiveSession(session, false) },
      { id: "delete", label: "永久删除", icon: "delete", danger: true, run: () => requestDelete([session.id]) },
    ]
  }
  return [
    { id: "rename", label: "重命名", icon: "rename", run: () => void startRename(session) },
    { id: "batch", label: "批量操作", icon: "batch", run: () => startBatch(session) },
    {
      id: "global-pin",
      label: sessionPinAt(session, "global") ? "取消全局置顶" : "全局置顶",
      icon: "pin",
      run: () => void togglePin(session, "global"),
    },
    {
      id: "workspace-pin",
      label: sessionPinAt(session, "workspace") ? "取消工作区置顶" : "在工作区内置顶",
      icon: "pin",
      run: () => void togglePin(session, "workspace"),
    },
    { id: "archive", label: "归档", icon: "archive", separatorBefore: true, run: () => void archiveSession(session, true) },
    { id: "delete", label: "永久删除", icon: "delete", danger: true, run: () => requestDelete([session.id]) },
  ]
})

const workspaceMenuItems = computed<ActionItem[]>(() => {
  const group = menuGroup.value
  if (!group) return []
  return [
    {
      id: "workspace-pin",
      label: group.pinnedAt ? "取消置顶" : "置顶",
      icon: "pin",
      run: () => toggleWorkspacePin(group),
    },
    { id: "workspace-rename", label: "编辑", icon: "rename", run: () => void startWorkspaceRename(group) },
    {
      id: "workspace-archive",
      label: "归档工作区",
      icon: "archive",
      danger: true,
      separatorBefore: true,
      run: () => void archiveWorkspace(group),
    },
  ]
})

const preview = ref<{ group: WorkspaceGroup; left: number; top: number } | null>(null)
let previewTimer: ReturnType<typeof setTimeout> | undefined

function schedulePreview(group: WorkspaceGroup, event: MouseEvent) {
  clearTimeout(previewTimer)
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  previewTimer = setTimeout(() => {
    if (menu.value) return
    preview.value = {
      group,
      left: Math.min(rect.right + 10, window.innerWidth - 280),
      top: Math.max(8, Math.min(rect.top - 4, window.innerHeight - 116)),
    }
  }, 420)
}

function hidePreview() {
  clearTimeout(previewTimer)
  preview.value = null
}

const previewStyle = computed(() => ({ left: `${preview.value?.left ?? 0}px`, top: `${preview.value?.top ?? 0}px` }))
</script>

<template>
  <aside class="sidebar">
    <PanelResizer :min="200" :max="420" />
    <div class="brand">
      <BrandMark :size="22" />
      <span class="brand-name">WanCode</span>
    </div>

    <t-button class="new-session" theme="default" variant="outline" block @click="emit('new-session')">新建会话</t-button>

    <div v-if="batchMode" class="batch-bar">
      <span>已选 {{ selected.size }} 项</span>
      <button type="button" @click="toggleSelectAll">{{ selected.size === store.sessions.length ? "取消全选" : "全选" }}</button>
      <button type="button" @click="exitBatch">完成</button>
    </div>

    <div class="session-list" @scroll="closeMenu(); hidePreview()">
      <template v-for="row in listRows" :key="row.key">
        <div v-if="row.kind === 'label'" class="session-section-title">
          <svg v-if="row.label === '置顶'" class="section-icon" viewBox="0 0 24 24"><path :d="icons.pin" /></svg>
          {{ row.label }}
        </div>

        <button
          v-else-if="row.kind === 'archive'"
          type="button"
          class="archive-heading"
          :aria-expanded="archiveOpen"
          @click="archiveOpen = !archiveOpen"
        >
          <svg class="archive-chevron" :class="{ open: archiveOpen }" viewBox="0 0 24 24"><path :d="icons.chevron" /></svg>
          <svg class="section-icon" viewBox="0 0 24 24"><path :d="icons.archive" /></svg>
          <span>已归档</span>
          <span class="archive-count">{{ row.count }}</span>
        </button>

        <div
          v-else-if="row.kind === 'workspace'"
          class="workspace-item"
          :class="{ 'menu-open': menu?.kind === 'workspace' && menu.id === row.group.dir }"
          @mouseenter="schedulePreview(row.group, $event)"
          @mouseleave="hidePreview"
        >
          <svg class="workspace-icon" viewBox="0 0 24 24"><path :d="icons.folder" /></svg>
          <input
            v-if="workspaceRenaming === row.group.dir"
            ref="workspaceRenameInput"
            v-model="workspaceRenameValue"
            class="session-rename"
            @keyup.enter="commitWorkspaceRename"
            @keyup.esc="workspaceRenaming = ''"
            @blur="commitWorkspaceRename"
          />
          <template v-else>
            <span class="workspace-title" :title="row.group.dir">{{ row.group.label }}</span>
            <span class="workspace-count">{{ row.group.all.length }}</span>
          </template>
          <div v-if="workspaceRenaming !== row.group.dir && !batchMode" class="session-actions" data-sidebar-menu @click.stop>
            <button
              type="button"
              class="session-menu"
              title="工作区操作"
              aria-label="工作区操作"
              aria-haspopup="menu"
              :aria-expanded="menu?.kind === 'workspace' && menu.id === row.group.dir"
              @click="toggleWorkspaceMenu(row.group, $event)"
            >⋯</button>
            <button
              type="button"
              class="session-menu session-add"
              title="在该工作区新建会话"
              aria-label="在该工作区新建会话"
              :disabled="creatingIn === row.group.dir"
              @click="newSessionInWorkspace(row.group)"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </button>
          </div>
        </div>

        <div
          v-else
          class="session-item"
          :class="{
            active: row.session.id === store.currentId,
            selected: selected.has(row.session.id),
            'is-archived': Boolean(row.session.time.archived),
            'is-batch': batchMode,
            'menu-open': menu?.kind === 'session' && menu.id === row.session.id,
          }"
          @click="openSession(row.session)"
        >
          <input
            v-if="batchMode && !row.session.time.archived"
            class="session-check"
            type="checkbox"
            :checked="selected.has(row.session.id)"
            :aria-label="`选择 ${row.session.title || '未命名会话'}`"
            @click.stop
            @change="toggleSelected(row.session.id)"
          />
          <svg v-else-if="sessionPinAt(row.session, 'global') || sessionPinAt(row.session, 'workspace')" class="session-pin" viewBox="0 0 24 24">
            <path :d="icons.pin" />
          </svg>
          <input
            v-if="renaming === row.session.id"
            ref="renameInput"
            v-model="renameValue"
            class="session-rename"
            @keyup.enter="commitRename"
            @keyup.esc="renaming = ''"
            @blur="commitRename"
            @click.stop
          />
          <span v-else class="session-title" :title="sessionTooltip(row.session)">{{ row.session.title || "未命名会话" }}</span>
          <div v-if="renaming !== row.session.id && !batchMode" class="session-actions" data-sidebar-menu @click.stop>
            <button
              class="session-menu"
              type="button"
              title="会话操作"
              aria-label="会话操作"
              aria-haspopup="menu"
              :aria-expanded="menu?.kind === 'session' && menu.id === row.session.id"
              @click="toggleSessionMenu(row.session, $event)"
            >⋯</button>
          </div>
        </div>
      </template>

      <div v-if="!store.sessions.length && !store.archivedSessions.length" class="session-empty">还没有会话</div>
    </div>

    <div v-if="batchMode" class="batch-actions">
      <button type="button" :disabled="!selected.size" @click="batchPin('global')">
        <svg viewBox="0 0 24 24"><path :d="icons.pin" /></svg>{{ batchPinLabel('global') }}
      </button>
      <button type="button" :disabled="!selected.size" @click="batchPin('workspace')">
        <svg viewBox="0 0 24 24"><path :d="icons.pin" /></svg>{{ batchPinLabel('workspace') }}
      </button>
      <button type="button" :disabled="!selected.size" @click="batchArchive">
        <svg viewBox="0 0 24 24"><path :d="icons.archive" /></svg>归档
      </button>
      <button type="button" class="danger" :disabled="!selected.size" @click="requestDelete([...selected])">
        <svg viewBox="0 0 24 24"><path :d="icons.delete" /></svg>永久删除
      </button>
    </div>
  </aside>

  <Teleport to="body">
    <div
      v-if="menuSession"
      class="session-popover"
      data-sidebar-menu
      :style="menuStyle"
      role="menu"
      aria-label="会话操作"
      @pointerdown.stop
    >
      <template v-for="item in sessionMenuItems" :key="item.id">
        <div v-if="item.separatorBefore" class="menu-separator" />
        <button type="button" role="menuitem" :class="{ danger: item.danger }" @click="item.run">
          <svg viewBox="0 0 24 24"><path :d="icons[item.icon]" /></svg>
          <span>{{ item.label }}</span>
        </button>
      </template>
    </div>

    <div
      v-else-if="menuGroup"
      class="session-popover"
      data-sidebar-menu
      :style="menuStyle"
      role="menu"
      aria-label="工作区操作"
      @pointerdown.stop
    >
      <template v-for="item in workspaceMenuItems" :key="item.id">
        <div v-if="item.separatorBefore" class="menu-separator" />
        <button type="button" role="menuitem" :class="{ danger: item.danger }" @click="item.run">
          <svg viewBox="0 0 24 24"><path :d="icons[item.icon]" /></svg>
          <span>{{ item.label }}</span>
        </button>
      </template>
    </div>

    <div v-if="preview" class="workspace-preview" :style="previewStyle" aria-hidden="true">
      <div class="preview-title">
        <svg viewBox="0 0 24 24"><path :d="icons.folder" /></svg>
        <strong>{{ preview.group.label }}</strong>
      </div>
      <div class="preview-stats">{{ preview.group.all.length }} 个会话</div>
      <div class="preview-path">{{ preview.group.dir }}</div>
    </div>
  </Teleport>

  <t-dialog
    :visible="deleteIds.length > 0"
    header="永久删除会话"
    width="440px"
    :confirm-btn="{ content: deleteIds.length > 1 ? `永久删除 ${deleteIds.length} 项` : '永久删除', theme: 'danger', loading: deleting }"
    cancel-btn="取消"
    @update:visible="onDeleteVisible"
    @confirm="confirmDelete"
  >
    <p class="delete-confirm-text">{{ deleteMessage }}</p>
  </t-dialog>
</template>
