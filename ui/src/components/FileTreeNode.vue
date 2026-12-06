<script setup lang="ts">
// 文件树的一行：目录可展开，文件点了看预览
// 右键给出「新建 / 复制相对路径 / 在资源管理器中显示」。
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Icon from './Icon.vue'
import {
  formatFull,
  formatSize,
  formatWhen,
  useFiles,
  REASON_TEXT,
  type TreeNode,
} from '../composables/files'

const props = withDefaults(defineProps<{ node: TreeNode; depth?: number }>(), { depth: 0 })

const {
  toggle,
  open,
  openPath,
  refreshDirectory,
  createEntry,
  revealEntry,
  copyRelative,
  visibleRows,
  focusedPath,
  focusRow,
} = useFiles()

const padding = computed(() => 8 + props.depth * 12)

/** 行尾那一列：文件给「大小 · 时间」，目录只给时间。 */
const metaLabel = computed(() => {
  const node = props.node
  if (node.mtime === undefined) return ''
  const time = formatWhen(node.mtime)
  return node.type === 'file' && node.size !== undefined
    ? `${formatSize(node.size)} · ${time}`
    : time
})

/** 悬停提示：完整路径 + 完整时间。 */
const rowTitle = computed(() => {
  const node = props.node
  if (node.mtime === undefined) return node.path
  const size = node.type === 'file' && node.size !== undefined ? `${formatSize(node.size)} · ` : ''
  return `${node.path}\n${size}修改于 ${formatFull(node.mtime)}`
})

function activate() {
  if (props.node.type === 'directory') void toggle(props.node)
  else void open(props.node)
}

/** 点一下行：先把键盘焦点记在这一行，后面上下左右接着走。 */
function onRowClick() {
  focusRow(props.node.path)
  activate()
}

// —— 键盘导航 ——
//
// 焦点记在 files.ts 的 focusedPath 里：谁的路径跟它对上，谁就把焦点拿过来。
// 树是递归渲染的，这样每一行自己盯着就行，不用谁去找谁。

const rowEl = ref<HTMLElement | null>(null)

watch(
  () => focusedPath.value,
  (path) => {
    if (!path || path !== props.node.path) return
    void nextTick(() => {
      rowEl.value?.focus({ preventScroll: true })
      rowEl.value?.scrollIntoView({ block: 'nearest' })
    })
  },
)

/** 这一行在当前可见行里的位置；不在可见范围里就是 -1。 */
const rowIndex = computed(() => visibleRows.value.findIndex((row) => row.path === props.node.path))

/** 把焦点挪到可见行里的第 index 行（越界就贴边）。 */
function moveTo(index: number) {
  const list = visibleRows.value
  if (!list.length) return
  focusRow(list[Math.max(0, Math.min(list.length - 1, index))].path)
}

/** 某行的父目录路径；根层返回空串。 */
function parentOf(path: string): string {
  return path.split('/').filter(Boolean).slice(0, -1).join('/')
}

function onKeydown(event: KeyboardEvent) {
  const key = event.key
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    event.preventDefault()
    moveTo(rowIndex.value + (key === 'ArrowDown' ? 1 : -1))
    return
  }
  if (key === 'Home' || key === 'End') {
    event.preventDefault()
    moveTo(key === 'Home' ? 0 : visibleRows.value.length - 1)
    return
  }
  if (key === 'ArrowRight') {
    // 右键：目录没展开就展开，已经展开了就走到第一个子节点
    if (props.node.type !== 'directory') return
    event.preventDefault()
    if (!props.node.expanded) {
      void toggle(props.node)
      return
    }
    const next = visibleRows.value[rowIndex.value + 1]
    if (next && next.path.startsWith(`${props.node.path}/`)) focusRow(next.path)
    return
  }
  if (key === 'ArrowLeft') {
    // 左键：目录开着就收起，收起状态下回到父目录
    event.preventDefault()
    if (props.node.type === 'directory' && props.node.expanded) {
      void toggle(props.node)
      return
    }
    const parent = parentOf(props.node.path)
    if (parent) focusRow(parent)
    return
  }
  if (key === 'Enter' || key === ' ') {
    event.preventDefault()
    activate()
    return
  }
  if (key === 'ContextMenu' || (event.shiftKey && key === 'F10')) {
    event.preventDefault()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    openMenuAt(rect.left + 24, rect.bottom - 4)
  }
}

// —— 右键菜单 ——

const menuOpen = ref(false)
const menuPos = ref({ top: 0, left: 0 })
const menuRef = ref<HTMLElement | null>(null)

/** 菜单最多四条，按最坏情况收敛在视口里。 */
const MENU_HEIGHT = 150
const MENU_WIDTH = 200

function openMenu(event: MouseEvent) {
  openMenuAt(event.clientX, event.clientY)
}

/** 在屏幕上的某一点弹出右键菜单（右键和键盘用同一个入口）。 */
function openMenuAt(x: number, y: number) {
  closeNewMenu()
  menuPos.value = {
    top: Math.max(8, Math.min(y, window.innerHeight - MENU_HEIGHT)),
    left: Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH)),
  }
  menuOpen.value = true
  // 焦点落到第一项：键盘能直接往下走，Esc 也能关
  void nextTick(() => menuRef.value?.querySelector<HTMLButtonElement>('.ctx-item')?.focus())
}

function closeMenu() {
  menuOpen.value = false
}

async function copyPath() {
  closeMenu()
  const path = props.node.path
  flash((await copyRelative(path)) ? `已复制 ${path}` : '剪贴板不可用')
}

async function reveal() {
  closeMenu()
  flash((await revealEntry(props.node.path)) ? '已在资源管理器中显示' : '这个条目现在打不开')
}

// —— 目录行尾悬停出来的「＋」——

const newMenuOpen = ref(false)
const newMenuPos = ref({ top: 0, left: 0 })
const newMenuRef = ref<HTMLElement | null>(null)

/** 这个弹层只有两项，比右键菜单小一截。 */
const NEW_MENU_WIDTH = 150
const NEW_MENU_HEIGHT = 76

function closeNewMenu() {
  newMenuOpen.value = false
}

function toggleNewMenu(event: MouseEvent) {
  closeMenu()
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  newMenuPos.value = {
    top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - NEW_MENU_HEIGHT)),
    left: Math.max(8, Math.min(rect.right - NEW_MENU_WIDTH, window.innerWidth - NEW_MENU_WIDTH - 8)),
  }
  newMenuOpen.value = !newMenuOpen.value
  if (newMenuOpen.value) {
    void nextTick(() => newMenuRef.value?.querySelector<HTMLButtonElement>('.ctx-item')?.focus())
  }
}

// —— 新建文件 / 文件夹 ——

const creating = ref<'file' | 'directory' | null>(null)
const newName = ref('')
const createError = ref('')
const createBusy = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

function beginCreate(kind: 'file' | 'directory') {
  closeMenu()
  closeNewMenu()
  creating.value = kind
  newName.value = ''
  createError.value = ''
  void nextTick(() => nameInput.value?.focus())
}

function cancelCreate() {
  if (createBusy.value) return
  creating.value = null
  newName.value = ''
  createError.value = ''
}

async function submitCreate() {
  if (createBusy.value || !creating.value) return
  const kind = creating.value
  const name = newName.value.trim()
  if (!name) {
    createError.value = '先起个名字'
    return
  }
  createBusy.value = true
  createError.value = ''
  try {
    const res = await createEntry(props.node.path, name, kind)
    if (!res.ok) {
      createError.value = REASON_TEXT[res.reason ?? ''] ?? '创建失败'
      return
    }
    // 建好了：刷新目录让新条目露出来，文件顺手打开预览
    await refreshDirectory(props.node)
    creating.value = null
    newName.value = ''
    if (kind === 'file' && res.path) void openPath(res.path)
  } finally {
    createBusy.value = false
  }
}

// —— 操作结果提示 ——

const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null

function flash(text: string) {
  toast.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 1800)
}

onBeforeUnmount(() => {
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div class="node">
    <button
      ref="rowEl"
      class="row"
      :style="{ paddingLeft: `${padding}px` }"
      :title="rowTitle"
      :aria-expanded="node.type === 'directory' ? node.expanded : undefined"
      @click="onRowClick"
      @keydown="onKeydown"
      @contextmenu.prevent.stop="openMenu"
    >
      <Icon
        class="caret"
        :class="{ open: node.expanded }"
        :name="node.type === 'directory' ? 'chevron' : 'file'"
        :size="12"
      />
      <span class="name">{{ node.name }}</span>
      <span class="meta" aria-hidden="true">{{ metaLabel }}</span>
    </button>
    <!-- 目录行尾的「＋」：悬停才露出来，点它在这个目录里新建 -->
    <button
      v-if="node.type === 'directory'"
      class="add"
      title="在此新建"
      :aria-label="`在 ${node.name} 下新建`"
      aria-haspopup="menu"
      :aria-expanded="newMenuOpen"
      @click.stop="toggleNewMenu"
    >
      <Icon name="plus" :size="12" />
    </button>
    <div v-if="node.type === 'directory' && node.expanded" class="children">
      <FileTreeNode v-for="child in node.children" :key="child.path" :node="child" :depth="depth + 1" />
      <p v-if="node.loaded && !node.children.length" class="empty">空目录</p>
    </div>

    <!-- 右键菜单：贴指针位置，按视口收敛 -->
    <Teleport to="body">
      <div
        v-if="menuOpen"
        class="ctx-backdrop"
        @pointerdown="closeMenu"
        @contextmenu.prevent
      />
      <div
        v-if="menuOpen"
        ref="menuRef"
        class="ctx"
        :style="{ top: `${menuPos.top}px`, left: `${menuPos.left}px` }"
        role="menu"
        aria-label="文件操作"
        @keydown.esc.stop="closeMenu"
      >
        <template v-if="node.type === 'directory'">
          <button class="ctx-item" role="menuitem" @click="beginCreate('file')">新建文件…</button>
          <button class="ctx-item" role="menuitem" @click="beginCreate('directory')">
            新建文件夹…
          </button>
          <span class="ctx-sep" role="separator" />
        </template>
        <button class="ctx-item" role="menuitem" @click="copyPath">复制相对路径</button>
        <button class="ctx-item" role="menuitem" @click="reveal">在资源管理器中显示</button>
      </div>
    </Teleport>

    <!-- 「＋」弹出的新建菜单 -->
    <Teleport to="body">
      <div
        v-if="newMenuOpen"
        class="ctx-backdrop"
        @pointerdown="closeNewMenu"
        @contextmenu.prevent
      />
      <div
        v-if="newMenuOpen"
        ref="newMenuRef"
        class="ctx"
        :style="{ top: `${newMenuPos.top}px`, left: `${newMenuPos.left}px` }"
        role="menu"
        aria-label="新建"
        @keydown.esc.stop="closeNewMenu"
      >
        <button class="ctx-item" role="menuitem" @click="beginCreate('file')">新建文件…</button>
        <button class="ctx-item" role="menuitem" @click="beginCreate('directory')">
          新建文件夹…
        </button>
      </div>
    </Teleport>

    <!-- 新建条目：起个名字 -->
    <Teleport to="body">
      <div
        v-if="creating"
        class="overlay"
        role="dialog"
        aria-modal="true"
        aria-label="新建"
        @click.self="cancelCreate"
        @keydown.esc="cancelCreate"
      >
        <div class="dialog">
          <header class="head">
            <span class="mark">
              <Icon :name="creating === 'file' ? 'file' : 'folder'" :size="16" />
            </span>
            <h3 class="title">{{ creating === 'file' ? '新建文件' : '新建文件夹' }}</h3>
          </header>

          <p class="message">在「{{ node.name }}」下新建</p>

          <div class="field">
            <input
              ref="nameInput"
              v-model="newName"
              type="text"
              placeholder="名称"
              autocomplete="off"
              spellcheck="false"
              @keydown.enter.prevent="submitCreate"
            />
          </div>

          <p v-if="createError" class="error">{{ createError }}</p>

          <footer class="foot">
            <button class="btn" :disabled="createBusy" @click="cancelCreate">取消</button>
            <button class="btn primary" :disabled="createBusy" @click="submitCreate">
              <Icon v-if="createBusy" name="loader" :size="12" />
              {{ createBusy ? '创建中' : '创建' }}
            </button>
          </footer>
        </div>
      </div>
    </Teleport>

    <!-- 操作结果提示 -->
    <Teleport to="body">
      <div v-if="toast" class="toast" role="status">{{ toast }}</div>
    </Teleport>
  </div>
</template>

<style scoped>
/* 「＋」浮在行尾，所以这一层要能定位 */
.node { position: relative; }
.row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  /* 右边给行尾的「＋」留出位置 */
  padding: 4px 26px 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: var(--cursor-default);
}
.row:hover { background: var(--accent-soft); color: var(--text-1); }
/* 键盘走到哪一行，哪一行亮个边 */
.row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
  background: var(--accent-soft);
  color: var(--text-1);
}
.caret {
  flex-shrink: 0;
  color: var(--text-3);
  transition: transform 120ms ease;
}
.caret.open { transform: rotate(90deg); }
.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 行尾：大小与修改时间（宽度固定） */
.meta {
  flex: none;
  width: 116px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
  font-size: 10.5px;
  color: var(--text-3);
}
/* 目录行尾的「＋」：悬停或聚焦才露出来 */
.add {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  opacity: 0;
  cursor: var(--cursor-pointer);
}
.row:hover + .add,
.row:focus-visible + .add,
.add:hover,
.add:focus-visible,
.add[aria-expanded='true'] {
  opacity: 1;
}
.add:hover { background: var(--accent-soft); color: var(--text-1); }
.add:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.children { display: flex; flex-direction: column; }
.empty {
  padding: 2px 8px 4px 26px;
  font-size: 11.5px;
  color: var(--text-3);
}

/* 右键菜单 */
.ctx-backdrop {
  position: fixed;
  inset: 0;
  z-index: 300;
}
.ctx {
  position: fixed;
  z-index: 301;
  min-width: 176px;
  padding: 4px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--stroke);
  border-radius: 10px;
  background: var(--card);
  box-shadow: 0 10px 30px rgb(0 0 0 / 20%);
}
.ctx-item {
  display: block;
  width: 100%;
  padding: 6px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: var(--cursor-default);
}
.ctx-item:hover { background: var(--accent-soft); color: var(--text-1); }
.ctx-item:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.ctx-sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--stroke);
}

/* 新建对话框 */
.overlay {
  position: fixed;
  inset: 0;
  z-index: 310;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 32%);
  animation: fade 140ms ease;
}
.dialog {
  width: 100%;
  max-width: 420px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  box-shadow: 0 16px 48px rgb(0 0 0 / 22%);
  animation: rise 160ms ease;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 18px 0;
}
.mark {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
}
.title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-1);
}
.message {
  margin: 10px 18px 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-2);
}
.field { padding: 12px 18px 0; }
.field input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}
.field input:focus { border-color: var(--accent); }
.error {
  margin: 8px 18px 0;
  font-size: 12px;
  color: var(--danger);
}
.foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 18px;
}
.btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: var(--cursor-pointer);
  transition: color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.btn:hover:not(:disabled) { color: var(--text-1); border-color: var(--text-3); }
.btn:disabled { opacity: 0.5; cursor: var(--cursor-default); }
.btn.primary {
  color: #fff;
  background: var(--accent);
  border-color: transparent;
}
.btn.primary:hover:not(:disabled) { color: #fff; opacity: 0.9; }

/* 操作结果提示 */
.toast {
  position: fixed;
  bottom: 24px;
  left: 50%;
  z-index: 320;
  transform: translateX(-50%);
  padding: 7px 14px;
  border: 1px solid var(--stroke);
  border-radius: 999px;
  background: var(--card);
  color: var(--text-2);
  font-size: 12px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 18%);
}

@keyframes fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
</style>
