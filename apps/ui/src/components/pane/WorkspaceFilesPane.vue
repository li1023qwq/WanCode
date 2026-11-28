<script setup lang="ts">
// 「工作区文件」页：左边预览、右边文件树，照参考图的位置排布。
//
// 三个入口都走引擎的 /api/fs：列目录 list、筛选 find、读内容 read/*。
// 树是懒加载的——展开过才缓存，收起不删，再点开不重复请求。
// 预览只当文本处理：空字节判二进制、超过 1MB 判过大，两种都说明原因而不是给一片空白。
//
// 页头没有 ⋯ 了：复制路径、在资源管理器中打开、关闭会话都归顶栏右簇，
// 只多出一个「刷新目录」——它要动的是这页自己的缓存，所以做成顶栏发信号、这里响应。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { api } from "../../api/client"
import { createReasonText, friendlyError } from "../../api/errors"
import type { FsEntry } from "../../api/types"
import { useSessionsStore } from "../../stores/sessions"
import { usePanelsStore } from "../../stores/panels"
import EmptyState from "../EmptyState.vue"

const store = useSessionsStore()
const panels = usePanelsStore()

const shell = computed(() => (typeof window !== "undefined" ? window.wancodeShell : undefined))

const directory = computed(() => store.current?.location.directory ?? "")

const children = ref<Record<string, FsEntry[]>>({})
const expanded = ref<Record<string, boolean>>({})
const loading = ref<Record<string, boolean>>({})
const failed = ref<Record<string, string>>({})

/** 大小 / 修改时间来自主进程的一次批量 stat；纯浏览器开发态没有壳，这里就一直是空表 */
interface FsMeta {
  size: number
  mtime: number
  type: "file" | "directory"
}
const meta = ref<Record<string, FsMeta>>({})
const focusedPath = ref("")
const treeEl = ref<HTMLDivElement | null>(null)

const query = ref("")
const found = ref<FsEntry[]>([])
const finding = ref(false)
const findFailed = ref("")
let findTimer: ReturnType<typeof setTimeout> | undefined

const selected = ref("")
const fileState = ref<"idle" | "loading" | "text" | "binary" | "too-large" | "error">("idle")
const fileText = ref("")
const fileNote = ref("")
const fileSize = ref<number | null>(null)

const FILTER_MIN = 2
const PREVIEW_LINES = 2000

// 界面只出现人话；HTTP 状态与引擎原文由 friendlyError 写进 debug 日志
function messageOf(error: unknown) {
  return friendlyError(error)
}

/**
 * 引擎回的是相对 location 的路径还是相对查询目录的路径，契约没写死；实测目录条目还带一个
 * 尾斜杠（"apps/"）。这里统一成不带尾斜杠的相对路径，展开与缓存才有稳定的键。
 */
function qualify(dir: string, path: string) {
  const clean = path.replaceAll("\\", "/").replace(/^\.?\//, "").replace(/\/+$/, "")
  if (!dir) return clean
  return clean.startsWith(`${dir}/`) ? clean : `${dir}/${clean}`
}

const nameOf = (path: string) => path.split("/").pop() || path

function sortEntries(list: FsEntry[]) {
  return [...list].sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1
    return nameOf(a.path).localeCompare(nameOf(b.path), "zh-Hans-CN", { sensitivity: "base" })
  })
}

async function loadDir(dir: string) {
  if (!directory.value) return
  loading.value = { ...loading.value, [dir]: true }
  const next = { ...failed.value }
  delete next[dir]
  failed.value = next
  try {
    const res = await api.listDir(directory.value, dir || undefined)
    const list = sortEntries((res.data ?? []).map((entry) => ({ ...entry, path: qualify(dir, entry.path) })))
    children.value = { ...children.value, [dir]: list }
    void loadStats(list.map((entry) => entry.path))
  } catch (error) {
    failed.value = { ...failed.value, [dir]: messageOf(error) }
  } finally {
    loading.value = { ...loading.value, [dir]: false }
  }
}

/**
 * 列表与详情要的大小 / 修改时间：一次 IPC 批量 stat 整个目录（筛选结果同理）。
 * 没有壳时静默跳过——目录里没有元信息列，但浏览和预览不受影响。
 */
async function loadStats(paths: string[]) {
  const bridge = shell.value
  const root = directory.value
  const unique = [...new Set(paths.filter(Boolean))]
  if (!bridge || !root || !unique.length) return
  try {
    const res = await bridge.statEntries({ directory: root, paths: unique })
    if (!res.ok || !res.entries?.length || directory.value !== root) return
    const next = { ...meta.value }
    for (const entry of res.entries) {
      next[entry.path] = { size: entry.size, mtime: entry.mtime, type: entry.type }
    }
    meta.value = next
  } catch {
    // 元信息是锦上添花：读不到就不显示，不打断文件树
  }
}

const pad2 = (value: number) => String(value).padStart(2, "0")

function formatSize(bytes: number) {
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, "")} KB`
  const mb = kb / 1024
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, "")} MB`
}

/** 列表里只放 MM-DD HH:mm；完整时间在 title 里 */
function formatWhen(ms: number) {
  const date = new Date(ms)
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function formatFull(ms: number) {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

function metaOf(path: string) {
  return meta.value[path]
}

function metaLabel(row: FsEntry) {
  const info = metaOf(row.path)
  if (!info) return ""
  const time = formatWhen(info.mtime)
  return row.type === "file" ? `${formatSize(info.size)} · ${time}` : time
}

function rowTitle(row: FsEntry) {
  const info = metaOf(row.path)
  if (!info) return row.path
  const size = row.type === "file" ? `${formatSize(info.size)} · ` : ""
  return `${row.path}\n${size}修改于 ${formatFull(info.mtime)}`
}

function toggleDir(dir: string) {
  if (expanded.value[dir]) {
    expanded.value = { ...expanded.value, [dir]: false }
    return
  }
  expanded.value = { ...expanded.value, [dir]: true }
  if (!children.value[dir]) void loadDir(dir)
}

interface Row extends FsEntry {
  depth: number
  open: boolean
  busy: boolean
  error: string
}

const filtering = computed(() => query.value.trim().length >= FILTER_MIN)

const rows = computed<Row[]>(() => {
  if (filtering.value) {
    return found.value.map((entry) => ({ ...entry, depth: 0, open: false, busy: false, error: "" }))
  }
  const out: Row[] = []
  const walk = (list: FsEntry[], depth: number) => {
    for (const entry of list) {
      const open = Boolean(expanded.value[entry.path])
      out.push({ ...entry, depth, open, busy: Boolean(loading.value[entry.path]), error: failed.value[entry.path] ?? "" })
      if (entry.type === "directory" && open && children.value[entry.path]) walk(children.value[entry.path], depth + 1)
    }
  }
  walk(children.value[""] ?? [], 0)
  return out
})

const rootEmpty = computed(() => !filtering.value && !loading.value[""] && (children.value[""]?.length ?? 0) === 0)

// —— 键盘导航：一棵标准的树（上下移动、右键展开、左键收起/回父级） ——
const tabbablePath = computed(() =>
  rows.value.some((row) => row.path === focusedPath.value) ? focusedPath.value : (rows.value[0]?.path ?? ""),
)

const parentOf = (path: string) => path.split("/").filter(Boolean).slice(0, -1).join("/")

async function focusRowAt(index: number) {
  const list = rows.value
  if (!list.length) return
  const next = Math.max(0, Math.min(list.length - 1, index))
  focusedPath.value = list[next].path
  await nextTick()
  const element = treeEl.value?.querySelectorAll<HTMLElement>(".files-row")[next]
  element?.focus()
  element?.scrollIntoView({ block: "nearest" })
}

async function focusRowByPath(path: string) {
  const index = rows.value.findIndex((row) => row.path === path)
  if (index >= 0) await focusRowAt(index)
}

function activateRow(row: Row) {
  focusedPath.value = row.path
  if (row.type === "directory") toggleDir(row.path)
  else void openFile(row.path)
}

function onRowKeydown(event: KeyboardEvent, row: Row, index: number) {
  const key = event.key
  if (key === "ArrowDown" || key === "ArrowUp") {
    event.preventDefault()
    void focusRowAt(index + (key === "ArrowDown" ? 1 : -1))
    return
  }
  if (key === "Home" || key === "End") {
    event.preventDefault()
    void focusRowAt(key === "Home" ? 0 : rows.value.length - 1)
    return
  }
  if (key === "ArrowRight") {
    if (row.type !== "directory") return
    event.preventDefault()
    if (!row.open) {
      toggleDir(row.path)
      return
    }
    const child = rows.value[index + 1]
    if (child && child.depth === row.depth + 1) void focusRowAt(index + 1)
    return
  }
  if (key === "ArrowLeft") {
    event.preventDefault()
    if (row.type === "directory" && row.open) {
      toggleDir(row.path)
      return
    }
    const parent = parentOf(row.path)
    if (parent) void focusRowByPath(parent)
    return
  }
  if (key === "Enter" || key === " ") {
    event.preventDefault()
    activateRow(row)
    return
  }
  if (key === "ContextMenu" || (event.shiftKey && key === "F10")) {
    event.preventDefault()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    openContextMenuAt(row, rect.left + 24, rect.bottom - 4)
  }
}

const hasExpanded = computed(() => Object.values(expanded.value).some(Boolean))

/** 折叠全部只收展开状态，保留已缓存的目录内容，再展开不重复请求 */
function collapseAll() {
  expanded.value = {}
  focusedPath.value = ""
}

async function runFind() {
  const text = query.value.trim()
  if (!directory.value || text.length < FILTER_MIN) {
    found.value = []
    findFailed.value = ""
    return
  }
  finding.value = true
  try {
    const res = await api.findFiles(directory.value, text)
    const hits = (res.data ?? []).map((entry) => ({ ...entry, path: qualify("", entry.path) }))
    // 引擎的 find 是模糊匹配，实测输入 registry 会先回来 200 条不相干的路径。
    // 这里按子串收敛一次；一条都不剩时退回原始结果，让模糊匹配继续有用。
    const lower = text.toLowerCase()
    const narrow = hits.filter((entry) => entry.path.toLowerCase().includes(lower))
    found.value = sortEntries(narrow.length ? narrow : hits)
    findFailed.value = ""
    void loadStats(found.value.map((entry) => entry.path))
  } catch (error) {
    found.value = []
    findFailed.value = messageOf(error)
  } finally {
    finding.value = false
  }
}

watch(query, () => {
  if (findTimer) clearTimeout(findTimer)
  findTimer = setTimeout(runFind, 250)
})

const previewLines = computed(() => {
  if (fileState.value !== "text") return []
  const lines = fileText.value.split("\n")
  return lines.slice(0, PREVIEW_LINES).map((text, index) => ({ n: index + 1, text }))
})

const previewTruncated = computed(
  () => fileState.value === "text" && fileText.value.split("\n").length > PREVIEW_LINES,
)

const lineTotal = computed(() => (fileState.value === "text" ? fileText.value.split("\n").length : 0))

/** 详情行：大小 · 行数 · 修改时间；拿不到的那一项直接不出现 */
const detailMeta = computed(() => {
  const parts: string[] = []
  const info = metaOf(selected.value)
  const size = info?.size ?? fileSize.value
  if (typeof size === "number" && size >= 0) parts.push(formatSize(size))
  if (fileState.value === "text") parts.push(`${lineTotal.value.toLocaleString("zh-CN")} 行`)
  if (info?.mtime) parts.push(`修改于 ${formatWhen(info.mtime)}`)
  return parts
})

const detailTitle = computed(() => {
  const info = metaOf(selected.value)
  if (!info) return selected.value
  return `${selected.value}\n${formatSize(info.size)} · ${formatFull(info.mtime)}`
})

async function openFile(path: string) {
  if (!directory.value) return
  selected.value = path
  fileState.value = "loading"
  fileText.value = ""
  fileNote.value = ""
  fileSize.value = metaOf(path)?.size ?? null
  void loadStats([path])
  try {
    const res = await api.readFile(directory.value, path)
    if (res.kind === "text") {
      fileText.value = res.text
      fileState.value = "text"
      if (fileSize.value == null) fileSize.value = new TextEncoder().encode(res.text).length
      return
    }
    fileState.value = res.kind
    fileSize.value = res.size
    fileNote.value =
      res.kind === "binary" ? "看起来是二进制文件，预览只处理文本。" : `文件超过 1 MB，不在这里加载：${path}`
  } catch (error) {
    fileState.value = "error"
    fileNote.value = messageOf(error)
  }
}

function reset() {
  children.value = {}
  expanded.value = {}
  loading.value = {}
  failed.value = {}
  meta.value = {}
  focusedPath.value = ""
  query.value = ""
  found.value = []
  findFailed.value = ""
  selected.value = ""
  fileState.value = "idle"
  fileText.value = ""
  fileNote.value = ""
  fileSize.value = null
  copiedNote.value = ""
  ctxOpen.value = false
  newMenuOpen.value = false
  newMenuDir.value = ""
  cancelCreate()
}

watch(directory, () => {
  reset()
  void loadDir("")
})

function refreshAll() {
  const open = Object.keys(expanded.value).filter((key) => expanded.value[key])
  expanded.value = {}
  children.value = {}
  for (const key of open) expanded.value[key] = true
  void loadDir("")
  for (const key of open) void loadDir(key)
}

// —— 新建文件 / 新建文件夹：二级流程（先选类型，再确认名称） ——
const newMenuOpen = ref(false)
const newMenuDir = ref("")
const newMenuPos = ref({ top: 0, left: 0 })
const newMenuRef = ref<HTMLDivElement | null>(null)
const createKind = ref<"file" | "directory" | null>(null)
const createName = ref("")
const createBusy = ref(false)
const createError = ref("")
const createInput = ref<HTMLInputElement | null>(null)
const createDirLabel = computed(() => newMenuDir.value || "工作区根目录")

/** 类型菜单用 Teleport 固定在触发点下方，不受文件树滚动容器裁切 */
function toggleNewMenu(dir: string, event: MouseEvent) {
  if (newMenuOpen.value && newMenuDir.value === dir) {
    newMenuOpen.value = false
    return
  }
  newMenuDir.value = dir
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  newMenuPos.value = {
    top: Math.min(rect.bottom + 4, window.innerHeight - 96),
    left: Math.max(8, Math.min(rect.left, window.innerWidth - 232)),
  }
  newMenuOpen.value = true
  void nextTick(() => newMenuButtons()[0]?.focus())
}

function newMenuButtons() {
  return Array.from(newMenuRef.value?.querySelectorAll<HTMLButtonElement>(".files-new-item") ?? [])
}

function onNewMenuKeydown(event: KeyboardEvent) {
  if (!newMenuOpen.value) return
  if (event.key === "Escape") {
    newMenuOpen.value = false
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
  const buttons = newMenuButtons()
  if (!buttons.length) return
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.key === "ArrowDown" ? 1 : -1
  buttons[(index + delta + buttons.length) % buttons.length]?.focus()
  event.preventDefault()
}

function beginCreate(kind: "file" | "directory") {
  newMenuOpen.value = false
  createKind.value = kind
  createName.value = ""
  createError.value = ""
  void nextTick(() => createInput.value?.focus())
}

function cancelCreate() {
  createKind.value = null
  createName.value = ""
  createError.value = ""
}

/** 展开目标父目录的所有祖先，新建出来的条目立刻可见 */
function ensureExpanded(path: string) {
  const parts = path.split("/").filter(Boolean)
  let current = ""
  for (const part of parts) {
    current = current ? `${current}/${part}` : part
    if (!expanded.value[current]) expanded.value = { ...expanded.value, [current]: true }
    if (!children.value[current]) void loadDir(current)
  }
}

function reloadDir(dir: string) {
  const next = { ...children.value }
  delete next[dir]
  children.value = next
  return loadDir(dir)
}

async function submitCreate() {
  if (!createKind.value || !shell.value) return
  const name = createName.value.trim()
  if (!name) {
    createError.value = "名称不能为空"
    return
  }
  createBusy.value = true
  createError.value = ""
  const res = await shell.value.createEntry({
    directory: directory.value,
    dir: newMenuDir.value,
    name,
    kind: createKind.value,
  })
  createBusy.value = false
  if (!res.ok) {
    createError.value = createReasonText(res.reason)
    return
  }
  const parent = newMenuDir.value
  const kind = createKind.value
  const created = res.path ?? ""
  cancelCreate()
  ensureExpanded(parent)
  void reloadDir(parent)
  if (kind === "file" && created) void openFile(created)
}

// —— 复制相对路径 / 右键菜单 ——
const copiedPath = ref(false)
const copiedNote = ref("")
let copyTimer: ReturnType<typeof setTimeout> | undefined
let noteTimer: ReturnType<typeof setTimeout> | undefined

function flashNote(text: string) {
  copiedNote.value = text
  if (noteTimer) clearTimeout(noteTimer)
  noteTimer = setTimeout(() => (copiedNote.value = ""), 1800)
}

async function copyPath(path: string) {
  if (!path) return
  try {
    await navigator.clipboard.writeText(path)
    if (path === selected.value) {
      copiedPath.value = true
      if (copyTimer) clearTimeout(copyTimer)
      copyTimer = setTimeout(() => (copiedPath.value = false), 1600)
    }
    flashNote(`已复制 ${path}`)
  } catch {
    console.warn("wancode: 剪贴板不可用")
  }
}

async function copySelectedPath() {
  await copyPath(selected.value)
}

async function revealEntry(path: string) {
  const bridge = shell.value
  if (!bridge) return
  const res = await bridge.revealEntry({ directory: directory.value, path })
  flashNote(res.ok ? "已在资源管理器中显示" : "这个条目现在打不开")
}

const ctxOpen = ref(false)
const ctxPath = ref("")
const ctxType = ref<"file" | "directory">("file")
const ctxPos = ref({ top: 0, left: 0 })
const ctxRef = ref<HTMLDivElement | null>(null)

/** 分组决定分隔线：新建动作只对目录出现，复制/显示两项对所有条目都有 */
const ctxGroups = computed(() => {
  const groups: Array<Array<{ label: string; run: () => void }>> = []
  if (shell.value && ctxType.value === "directory") {
    groups.push([
      { label: "新建文件…", run: () => beginCreateIn(ctxPath.value, "file") },
      { label: "新建文件夹…", run: () => beginCreateIn(ctxPath.value, "directory") },
    ])
  }
  const actions = [{ label: "复制相对路径", run: () => void copyPath(ctxPath.value) }]
  if (shell.value) actions.push({ label: "在资源管理器中显示", run: () => void revealEntry(ctxPath.value) })
  groups.push(actions)
  return groups
})

const ctxHeight = computed(() => ctxGroups.value.reduce((sum, group) => sum + group.length * 30, 8))

function openContextMenu(row: Row, event: MouseEvent) {
  openContextMenuAt(row, event.clientX, event.clientY)
}

function openContextMenuAt(row: Row, x: number, y: number) {
  focusedPath.value = row.path
  ctxPath.value = row.path
  ctxType.value = row.type
  ctxPos.value = {
    top: Math.max(8, Math.min(y, window.innerHeight - ctxHeight.value - 8)),
    left: Math.max(8, Math.min(x, window.innerWidth - 208)),
  }
  ctxOpen.value = true
  void nextTick(() => ctxRef.value?.querySelector<HTMLButtonElement>(".files-ctx-item")?.focus())
}

function closeContextMenu(restore = false) {
  if (!ctxOpen.value) return
  ctxOpen.value = false
  if (restore) void focusRowByPath(ctxPath.value)
}

function runContext(action: () => void) {
  const target = ctxPath.value
  ctxOpen.value = false
  action()
  // 新建流程会把焦点交给名称输入框，这时不要再抢回文件行
  if (createKind.value) return
  void nextTick(() => focusRowByPath(target))
}

function onContextKeydown(event: KeyboardEvent) {
  if (!ctxOpen.value) return
  if (event.key === "Escape") {
    event.preventDefault()
    event.stopPropagation()
    closeContextMenu(true)
    return
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
  const items = Array.from(ctxRef.value?.querySelectorAll<HTMLButtonElement>(".files-ctx-item") ?? [])
  if (!items.length) return
  const index = items.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.key === "ArrowDown" ? 1 : -1
  items[(index + delta + items.length) % items.length]?.focus()
  event.preventDefault()
}

function beginCreateIn(dir: string, kind: "file" | "directory") {
  ctxOpen.value = false
  newMenuDir.value = dir
  beginCreate(kind)
}

function onDocPointerDown(event: PointerEvent) {
  const el = event.target as Element | null
  if (newMenuOpen.value && !el?.closest?.(".files-new-pop, [data-new-entry]")) newMenuOpen.value = false
  if (ctxOpen.value && !el?.closest?.(".files-ctx")) ctxOpen.value = false
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape") return
  if (ctxOpen.value) {
    closeContextMenu(true)
    event.stopPropagation()
  } else if (newMenuOpen.value) {
    newMenuOpen.value = false
    event.stopPropagation()
  } else if (createKind.value) {
    cancelCreate()
    event.stopPropagation()
  }
}

// 顶栏会话 ⋯ 里的「刷新目录」只发一个计数信号，缓存与展开状态仍然归这一页自己
watch(() => panels.refreshes.files, refreshAll)

onMounted(() => {
  void loadDir("")
  document.addEventListener("pointerdown", onDocPointerDown, true)
  window.addEventListener("keydown", onGlobalKeydown, true)
})

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true)
  window.removeEventListener("keydown", onGlobalKeydown, true)
  if (copyTimer) clearTimeout(copyTimer)
  if (noteTimer) clearTimeout(noteTimer)
  if (findTimer) clearTimeout(findTimer)
})
</script>

<template>
  <div class="files-pane">
    <div class="files-body">
      <div class="files-preview">
        <div v-if="fileState === 'idle'" class="files-preview-empty">
          <EmptyState icon="folder" title="选择一个文件" description="从右侧文件树选择文件，在这里预览。" />
        </div>

        <template v-else>
          <div class="files-preview-head">
            <div class="files-preview-title">
              <div class="files-preview-name">
                <code class="files-preview-path" :title="detailTitle">{{ selected }}</code>
                <button
                  type="button"
                  class="files-copy"
                  :class="{ 'is-done': copiedPath }"
                  :title="copiedPath ? '已复制' : '复制相对路径'"
                  aria-label="复制相对路径"
                  @click="copySelectedPath"
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5" />
                    <path d="M3 10.5 V3.5 A1 1 0 0 1 4 2.5 H10" />
                  </svg>
                  <span>{{ copiedPath ? "已复制" : "复制路径" }}</span>
                </button>
              </div>
              <div v-if="detailMeta.length || fileNote" class="files-preview-sub">
                <span v-if="detailMeta.length" class="files-preview-meta" :title="detailTitle">
                  {{ detailMeta.join(" · ") }}
                </span>
                <span v-if="fileNote" class="files-preview-note">{{ fileNote }}</span>
              </div>
            </div>
          </div>

          <div v-if="fileState === 'loading'" class="files-preview-loading">正在读取…</div>

          <div v-else-if="fileState === 'binary' || fileState === 'too-large' || fileState === 'error'" class="files-preview-blocked">
            {{ fileNote }}
          </div>

          <div v-else class="files-code">
            <div v-for="line in previewLines" :key="line.n" class="files-code-row">
              <span class="files-code-no">{{ line.n }}</span>
              <span class="files-code-text">{{ line.text }}</span>
            </div>
            <div v-if="previewTruncated" class="files-code-more">
              仅预览前 {{ PREVIEW_LINES }} 行，完整内容请在编辑器里打开。
            </div>
          </div>
        </template>
      </div>

      <div class="files-side">
        <div class="files-tools">
          <button
            v-if="shell"
            type="button"
            class="files-tool is-primary"
            data-new-entry
            title="新建文件或文件夹"
            aria-label="新建文件或文件夹"
            aria-haspopup="menu"
            :aria-expanded="newMenuOpen && newMenuDir === ''"
            @click="toggleNewMenu('', $event)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5 V12.5 M3.5 8 H12.5" /></svg>
            <span>新建</span>
          </button>
          <span class="files-tools-gap" />
          <button
            type="button"
            class="files-tool"
            title="折叠全部"
            aria-label="折叠全部"
            :disabled="!hasExpanded"
            @click="collapseAll()"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 9 L8 5 L12 9" />
              <path d="M4 14 L8 10 L12 14" />
            </svg>
          </button>
          <button type="button" class="files-tool" title="刷新目录" aria-label="刷新目录" @click="refreshAll()">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13 8a5 5 0 1 1-1.5-3.6" />
              <path d="M13 2.5 V5.5 H10" />
            </svg>
          </button>
        </div>

        <label class="files-filter">
          <input v-model="query" type="search" placeholder="筛选文件…" aria-label="筛选文件" />
          <span v-if="finding" class="files-filter-busy">…</span>
        </label>

        <!-- 二级确认：类型选完后再填名称，Enter 创建 / Esc 取消 -->
        <form v-if="createKind" class="files-create" @submit.prevent="submitCreate">
          <div class="files-create-head">
            <span>{{ createKind === "file" ? "新建文件" : "新建文件夹" }}</span>
            <span class="files-create-dir">于 {{ createDirLabel }}</span>
          </div>
          <div class="files-create-row">
            <input
              ref="createInput"
              v-model="createName"
              :placeholder="createKind === 'file' ? '文件名，例如 note.md' : '文件夹名'"
              :aria-label="createKind === 'file' ? '文件名' : '文件夹名'"
              @keydown.esc.prevent="cancelCreate"
            />
            <button type="submit" class="files-create-ok" :disabled="createBusy || !createName.trim()">
              {{ createBusy ? "创建中…" : "创建" }}
            </button>
            <button type="button" class="files-create-cancel" @click="cancelCreate">取消</button>
          </div>
          <div v-if="createError" class="files-create-error">{{ createError }}</div>
        </form>

        <div ref="treeEl" class="files-tree" role="tree">
          <div v-if="findFailed" class="files-tree-note">{{ findFailed }}</div>

          <div
            v-for="(row, index) in rows"
            :key="row.path"
            role="treeitem"
            :tabindex="row.path === tabbablePath ? 0 : -1"
            class="files-row"
            :class="{ 'is-active': row.type === 'file' && row.path === selected }"
            :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
            :aria-level="row.depth + 1"
            :aria-expanded="row.type === 'directory' ? row.open : undefined"
            :aria-selected="row.type === 'file' ? row.path === selected : undefined"
            :title="rowTitle(row)"
            @click="activateRow(row)"
            @keydown="onRowKeydown($event, row, index)"
            @focus="focusedPath = row.path"
            @contextmenu.prevent.stop="openContextMenu(row, $event)"
          >
            <span class="files-row-mark" aria-hidden="true">
              <svg v-if="row.type === 'directory'" viewBox="0 0 16 16" :class="{ 'is-open': row.open }">
                <path d="M6 4 L10.5 8 L6 12" />
              </svg>
              <svg v-else viewBox="0 0 16 16"><path d="M4.5 2.5 H10 L12.5 5 V13.5 H4.5 Z" /><path d="M10 2.5 V5 H12.5" /></svg>
            </span>
            <span class="files-row-name">{{ nameOf(row.path) }}</span>
            <span v-if="row.busy" class="files-row-busy">…</span>
            <span v-if="row.error" class="files-row-error" :title="row.error">!</span>
            <span class="files-row-meta" aria-hidden="true">{{ metaLabel(row) }}</span>
            <button
              v-if="row.type === 'directory' && shell"
              type="button"
              class="files-row-new"
              data-new-entry
              title="在此新建"
              :aria-label="`在 ${nameOf(row.path)} 下新建`"
              aria-haspopup="menu"
              :aria-expanded="newMenuOpen && newMenuDir === row.path"
              @click.stop="toggleNewMenu(row.path, $event)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5 V12.5 M3.5 8 H12.5" /></svg>
            </button>
          </div>

          <div v-if="rootEmpty" class="files-tree-note">这个目录是空的。</div>
          <div v-else-if="filtering && !rows.length && !finding" class="files-tree-note">没有匹配的文件。</div>
        </div>
      </div>
    </div>

    <div v-if="copiedNote" class="files-toast" role="status">{{ copiedNote }}</div>

    <!-- 右键菜单：同样 Teleport，贴指针位置并按视口收敛 -->
    <Teleport to="body">
      <div
        v-if="ctxOpen"
        ref="ctxRef"
        class="files-ctx"
        :style="{ top: `${ctxPos.top}px`, left: `${ctxPos.left}px` }"
        role="menu"
        :aria-label="ctxType === 'directory' ? '目录操作' : '文件操作'"
        @keydown="onContextKeydown"
        @contextmenu.prevent.stop
      >
        <template v-for="(group, groupIndex) in ctxGroups" :key="groupIndex">
          <div v-if="groupIndex" class="files-ctx-sep" role="separator" />
          <button
            v-for="item in group"
            :key="item.label"
            type="button"
            class="files-ctx-item"
            role="menuitem"
            @mousedown.prevent
            @click="runContext(item.run)"
          >
            {{ item.label }}
          </button>
        </template>
      </div>
    </Teleport>

    <!-- 一级：选类型；Teleport 到 body，避免被文件树滚动容器裁切 -->
    <Teleport to="body">
      <div
        v-if="newMenuOpen"
        ref="newMenuRef"
        class="files-new-pop"
        :style="{ top: `${newMenuPos.top}px`, left: `${newMenuPos.left}px` }"
        role="menu"
        aria-label="新建"
        @keydown="onNewMenuKeydown"
      >
        <button type="button" class="files-new-item" role="menuitem" @mousedown.prevent @click="beginCreate('file')">
          新建文件…
        </button>
        <button type="button" class="files-new-item" role="menuitem" @mousedown.prevent @click="beginCreate('directory')">
          新建文件夹…
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.files-pane {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.files-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.files-preview {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border);
  overflow: hidden;
}

.files-preview-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}

.files-preview-head {
  flex: none;
  display: flex;
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--border);
}

.files-preview-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.files-preview-name {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
}

.files-preview-path {
  flex: 1;
  min-width: 0;
  font-family: var(--mono);
  font-size: var(--fs-caption);
  color: var(--text-dim);
  overflow-wrap: anywhere;
}

.files-preview-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--sp-2);
}

.files-preview-meta {
  color: var(--text-faint);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
}

.files-preview-note {
  color: var(--text-faint);
  font-size: var(--fs-micro);
}

.files-preview-loading,
.files-preview-blocked {
  padding: var(--sp-5);
  color: var(--text-dim);
  font-size: var(--fs-caption);
}

.files-preview-blocked {
  color: var(--amber);
}

.files-code {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--sp-3) 0 var(--sp-5);
  font-family: var(--mono);
  font-size: var(--fs-caption);
  line-height: 1.65;
}

.files-code-row {
  display: flex;
  gap: var(--sp-3);
  padding: 0 var(--sp-4);
}

.files-code-row:hover {
  background: var(--bg-hover);
}

.files-code-no {
  flex: none;
  width: 34px;
  text-align: right;
  color: var(--text-faint);
  user-select: none;
}

.files-code-text {
  white-space: pre;
  color: var(--code-fg);
}

.files-code-more {
  padding: var(--sp-3) var(--sp-4);
  color: var(--text-faint);
}

.files-side {
  flex: none;
  width: clamp(260px, 58%, 320px);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.files-tools {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-3) 0;
}

.files-tools-gap {
  flex: 1;
}

.files-tool {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 var(--sp-2);
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-dim);
  font-family: inherit;
  font-size: var(--fs-caption);
  cursor: pointer;
}

.files-tool:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.files-tool:disabled {
  opacity: 0.35;
  cursor: default;
}

.files-tool:disabled:hover {
  color: var(--text-dim);
  background: transparent;
}

.files-tool.is-primary {
  border-color: var(--border);
}

.files-tool svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.files-filter {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  margin: var(--sp-2) var(--sp-3);
  padding: 0 var(--sp-2);
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--bg-panel);
}

.files-filter:focus-within {
  border-color: var(--accent-line);
  box-shadow: var(--focus-ring);
}

.files-filter input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: var(--fs-caption);
  padding: 6px 0;
  outline: none;
}

.files-filter-busy {
  color: var(--text-faint);
}

.files-tree {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding-bottom: var(--sp-4);
}

.files-tree-note {
  padding: var(--sp-3) var(--sp-4);
  color: var(--text-faint);
  font-size: var(--fs-caption);
}

.files-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text-dim);
  font-family: inherit;
  font-size: var(--fs-caption);
  text-align: left;
  padding: 4px var(--sp-2) 4px 0;
  cursor: pointer;
  border-radius: var(--r-sm);
  outline: none;
}

.files-row:hover,
.files-row:focus-visible {
  background: var(--bg-hover);
  color: var(--text);
}

.files-row:focus-visible {
  box-shadow: var(--focus-ring);
}

.files-row.is-active {
  background: var(--accent-soft);
  color: var(--text);
}

.files-row-mark {
  flex: none;
  display: inline-flex;
  width: 14px;
  justify-content: center;
  color: var(--text-faint);
}

.files-row-mark svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform var(--dur-1) var(--ease);
}

.files-row-mark svg.is-open {
  transform: rotate(90deg);
}

.files-row-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.files-row-meta {
  flex: none;
  width: 116px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
  color: var(--text-faint);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
}

.files-row:hover .files-row-meta,
.files-row.is-active .files-row-meta {
  color: var(--text-dim);
}

.files-row-busy,
.files-row-error {
  flex: none;
  color: var(--text-faint);
}

.files-row-error {
  color: var(--red);
}

/* 目录行的悬停「+」：点它在这个目录里新建 */
.files-row-new {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-faint);
  cursor: pointer;
  opacity: 0;
}

.files-row:hover .files-row-new,
.files-row:focus-within .files-row-new,
.files-row-new:focus-visible {
  opacity: 1;
}

.files-row-new:hover {
  color: var(--text);
  background: var(--bg-elevated);
}

.files-row-new svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
}

/* —— 新建文件 / 文件夹 —— */
.files-create {
  flex: none;
  margin: 0 var(--sp-3) var(--sp-2);
  padding: var(--sp-2);
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border));
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--accent) 7%, var(--bg-panel));
}

.files-create-head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  margin-bottom: 6px;
  color: var(--text);
  font-size: var(--fs-caption);
}

.files-create-dir {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-size: var(--fs-micro);
}

.files-create-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.files-create-row input {
  flex: 1;
  min-width: 0;
  padding: 5px var(--sp-2);
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--bg-panel);
  color: var(--text);
  font-family: inherit;
  font-size: var(--fs-caption);
  outline: none;
}

.files-create-row input:focus {
  border-color: var(--accent-line);
  box-shadow: var(--focus-ring);
}

.files-create-ok,
.files-create-cancel {
  flex: none;
  padding: 5px var(--sp-2);
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-dim);
  font-family: inherit;
  font-size: var(--fs-caption);
  cursor: pointer;
}

.files-create-ok {
  border-color: var(--accent-line);
  color: var(--accent-fg);
  background: var(--accent);
}

.files-create-ok:disabled {
  opacity: 0.4;
  cursor: default;
}

.files-create-cancel:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.files-create-error {
  margin-top: 6px;
  color: var(--red-fg);
  font-size: var(--fs-micro);
}

/* 新建类型菜单（Teleport 到 body） */
.files-new-pop {
  position: fixed;
  z-index: 90;
  min-width: 176px;
  padding: var(--sp-1);
  display: flex;
  flex-direction: column;
  gap: 1px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-panel);
  box-shadow: var(--shadow-pop);
  animation: rise var(--dur-1) var(--ease) both;
}

.files-new-item {
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: var(--fs-caption);
  text-align: left;
  padding: 6px var(--sp-2);
  cursor: pointer;
}

.files-new-item:hover,
.files-new-item:focus-visible {
  background: var(--bg-hover);
}

/* 右键菜单（Teleport 到 body） */
.files-ctx {
  position: fixed;
  z-index: 90;
  min-width: 192px;
  max-width: 240px;
  padding: var(--sp-1);
  display: flex;
  flex-direction: column;
  gap: 1px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-panel);
  box-shadow: var(--shadow-pop);
  animation: rise var(--dur-1) var(--ease) both;
}

.files-ctx-item {
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: var(--fs-caption);
  text-align: left;
  padding: 6px var(--sp-2);
  cursor: pointer;
}

.files-ctx-item:hover,
.files-ctx-item:focus-visible {
  background: var(--bg-hover);
  outline: none;
}

.files-ctx-sep {
  height: 1px;
  margin: 4px 2px;
  background: var(--border);
}

/* 复制/显示结果的轻提示：只报状态，不挡操作 */
.files-toast {
  position: absolute;
  left: 50%;
  bottom: 14px;
  z-index: 8;
  max-width: calc(100% - 24px);
  padding: 5px 10px;
  transform: translateX(-50%);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg-elevated) 92%, transparent);
  color: var(--text-dim);
  font-size: var(--fs-micro);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: var(--shadow-pop);
  pointer-events: none;
  animation: rise var(--dur-1) var(--ease) both;
}

/* 预览头的复制路径 */
.files-copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-faint);
  font-family: inherit;
  font-size: var(--fs-micro);
  cursor: pointer;
}

.files-copy:hover {
  color: var(--text);
  border-color: var(--border);
}

.files-copy.is-done {
  color: var(--green);
}

.files-copy svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
