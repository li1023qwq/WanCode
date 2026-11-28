<script setup lang="ts">
// 顶栏主菜单：一颗 ☰ → 一列 文件/编辑/视图/帮助 → 悬停或点击向右浮出二级条目。
// 这里是真正的级联菜单，不再把四个分组和条目并排铺成一整块双栏面板。
//
// 原则只有一条——列出来的每一项都必须是真动作，所以按能力过滤：
// 没有 Electron 壳（纯 Vite 开发态）时 wancodeMenu / wancodeShell 是 undefined，
// 相关条目直接不渲染；整组空了就连分组标题都不出现。
//
// 焦点纪律：打开时记住原来的焦点，关闭或执行动作前还回去。
// 「编辑」组的撤销/复制/粘贴作用在 webContents 的当前焦点上，不还焦点就会打在菜单按钮自己身上。
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue"
import { useAppStore } from "../stores/app"
import { useSessionsStore } from "../stores/sessions"
import { usePanes } from "../panes/use-panes"
import type { WancodeEditRole, WancodeViewRole } from "../env"

const emit = defineEmits<{
  (e: "toggle-sidebar"): void
  (e: "new-session"): void
}>()

const app = useAppStore()
const store = useSessionsStore()
const panes = usePanes()

const shell = computed(() => (typeof window !== "undefined" ? window.wancodeShell : undefined))
const menu = computed(() => (typeof window !== "undefined" ? window.wancodeMenu : undefined))

const open = ref(false)
const activeGroup = ref<string>("")
const root = ref<HTMLDivElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
let lastFocus: HTMLElement | null = null

interface Item {
  label: string
  hint?: string
  disabled?: boolean
  run?: () => void
}

function edit(role: WancodeEditRole) {
  return () => void menu.value?.edit(role)
}

function view(role: WancodeViewRole) {
  return () => void menu.value?.view(role)
}

/** 打开当前会话工作区目录；没有会话时这一项不出现 */
const workspaceDir = computed(() => store.current?.location.directory ?? "")

async function openWorkspace() {
  const dir = workspaceDir.value
  if (!dir || !shell.value) return
  const res = await shell.value.openDirectory(dir)
  // 失败也不弹错误框：外层已经有一个"打不开"的自然反馈（资源管理器没出现），
  // 真正需要排查的原因写进控制台，界面保持安静。
  if (!res.ok) console.warn("wancode: 打开工作区文件夹失败", res.reason)
}

const groups = computed(() => {
  const file: Item[] = [{ label: "新建会话", run: () => emit("new-session") }]
  if (shell.value) {
    file.push({ label: "打开工作区文件夹", disabled: !workspaceDir.value, run: openWorkspace })
  }
  file.push({ label: "关闭当前会话", disabled: !store.currentId, run: () => store.closeCurrent() })

  const editItems: Item[] = menu.value
    ? [
        { label: "撤销", hint: "Ctrl+Z", run: edit("undo") },
        { label: "重做", hint: "Ctrl+Y", run: edit("redo") },
        { label: "剪切", hint: "Ctrl+X", run: edit("cut") },
        { label: "复制", hint: "Ctrl+C", run: edit("copy") },
        { label: "粘贴", hint: "Ctrl+V", run: edit("paste") },
        { label: "全选", hint: "Ctrl+A", run: edit("selectAll") },
      ]
    : []

  const viewItems: Item[] = [
    { label: "切换侧栏", run: () => emit("toggle-sidebar") },
    // 面板类条目全部来自 pane 注册表：这一轮只有工作区文件与改动文件，
    // 终端、内置浏览器等到有组件那天自己会出现在这里。
    ...panes.available.value.map((pane) => ({
      label: `显示${pane.title}`,
      hint: pane.shortcut?.label.split(" ").join("+"),
      run: () => panes.toggle(pane.key),
    })),
  ]
  if (menu.value) {
    viewItems.push(
      { label: "重新加载", hint: "Ctrl+R", run: view("reload") },
      { label: "放大", hint: "Ctrl++", run: view("zoomIn") },
      { label: "缩小", hint: "Ctrl+-", run: view("zoomOut") },
      { label: "实际大小", hint: "Ctrl+0", run: view("zoomReset") },
      { label: "开发者工具", hint: "Ctrl+Shift+I", run: view("toggleDevTools") },
    )
  }

  const help: Item[] = [
    { label: "关于 WanCode", run: () => (app.aboutOpen = true) },
    {
      label: "第三方声明",
      run: () => {
        app.aboutNotice = true
        app.aboutOpen = true
      },
    },
  ]

  return [
    { name: "file", title: "文件", items: file },
    { name: "edit", title: "编辑", items: editItems },
    { name: "view", title: "视图", items: viewItems },
    { name: "help", title: "帮助", items: help },
  ].filter((group) => group.items.length > 0)
})

const shown = computed(() => groups.value.find((group) => group.name === activeGroup.value) ?? groups.value[0])

function groupButtons() {
  return Array.from(root.value?.querySelectorAll<HTMLButtonElement>(".am-group") ?? [])
}

function itemButtons() {
  return Array.from(root.value?.querySelectorAll<HTMLButtonElement>(".am-items .am-item") ?? [])
}

/** 鼠标点分组时把焦点也落过去，后续方向键从眼前这一组继续走 */
function focusGroup(name: string, event: MouseEvent) {
  activeGroup.value = name
  ;(event.currentTarget as HTMLElement | null)?.focus()
}

function openMenu(name?: string) {
  if (!groups.value.length) return
  lastFocus = (document.activeElement as HTMLElement | null) ?? null
  open.value = true
  activeGroup.value = name ?? groups.value[0]?.name ?? ""
  void nextTick(() => groupButtons()[0]?.focus())
}

function toggleMenu() {
  if (open.value) close()
  else openMenu()
}

function restoreFocus() {
  const target = lastFocus && document.contains(lastFocus) ? lastFocus : trigger.value
  target?.focus()
}

function runItem(item: Item) {
  if (item.disabled || !item.run) return
  // 先还焦点再执行：编辑类动作必须作用在原来的输入框上
  open.value = false
  restoreFocus()
  item.run()
}

function close(restore = true) {
  const inside = Boolean((document.activeElement as HTMLElement | null)?.closest?.(".app-menu"))
  open.value = false
  if (restore && inside) restoreFocus()
}

// —— 键盘：方向键在分组与二级条目之间移动，Esc 逐层退出 ——
function onMenuKeydown(event: KeyboardEvent) {
  if (!open.value) return
  const target = event.target as HTMLElement | null
  const inSub = Boolean(target?.closest?.(".am-items"))
  const inGroup = Boolean(target?.closest?.(".am-group"))
  const buttons = inSub ? itemButtons() : groupButtons()

  if (event.key === "Escape") {
    if (inSub) {
      const current = groupButtons().find((button) => button.dataset.group === activeGroup.value)
      current?.focus()
      event.preventDefault()
      event.stopPropagation()
      return
    }
    close()
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (event.key === "ArrowRight" && inGroup) {
    const items = itemButtons()
    if (items.length) {
      items[0]?.focus()
      event.preventDefault()
    }
    return
  }

  if (event.key === "ArrowLeft" && inSub) {
    const current = groupButtons().find((button) => button.dataset.group === activeGroup.value)
    current?.focus()
    event.preventDefault()
    return
  }

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!buttons.length) return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === "ArrowDown" ? 1 : -1
    const next = buttons[(index + delta + buttons.length) % buttons.length]
    next?.focus()
    if (inGroup && next?.dataset.group) activeGroup.value = next.dataset.group
    event.preventDefault()
  }
}

function onFocusOut(event: FocusEvent) {
  if (!open.value) return
  const next = event.relatedTarget as Element | null
  if (next && (next.closest?.(".app-menu") ?? false)) return
  close(false)
}

function onKeydown(event: KeyboardEvent) {
  if (!open.value || event.key !== "Escape") return
  // 焦点在二级条目里时留给组件内的逐层退出（先回分组，再关菜单）
  const inSub = Boolean((document.activeElement as HTMLElement | null)?.closest?.(".am-items"))
  if (inSub) return
  close()
  event.stopPropagation()
}

function onPointerDown(event: PointerEvent) {
  if (!open.value) return
  if ((event.target as Element | null)?.closest(".app-menu")) return
  close(false)
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown, true)
  window.addEventListener("pointerdown", onPointerDown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true)
  window.removeEventListener("pointerdown", onPointerDown, true)
})
</script>

<template>
  <div class="app-menu" ref="root" @keydown="onMenuKeydown" @focusout="onFocusOut">
    <button
      ref="trigger"
      type="button"
      class="icon-btn icon-btn-ghost"
      :class="{ 'is-open': open }"
      title="主菜单"
      aria-label="主菜单"
      aria-haspopup="menu"
      :aria-expanded="open"
      @mousedown.prevent
      @click="toggleMenu"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.2 H13.2 M2.8 8 H13.2 M2.8 11.8 H13.2" /></svg>
    </button>

    <div v-if="open && shown" class="am-pop" role="menu" aria-label="主菜单">
      <div v-for="group in groups" :key="group.name" class="am-row">
        <button
          type="button"
          class="am-group"
          :class="{ 'is-active': shown.name === group.name }"
          :data-group="group.name"
          :aria-expanded="shown.name === group.name"
          aria-haspopup="menu"
          @mousedown.prevent
          @mouseenter="activeGroup = group.name"
          @focus="activeGroup = group.name"
          @click="focusGroup(group.name, $event)"
        >
          <span>{{ group.title }}</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 L8 6 L4.5 9.5" /></svg>
        </button>

        <!-- 二级浮层贴着所属分组向右展开；悬停进入浮层时仍算在这个分组里 -->
        <div v-if="shown.name === group.name" class="am-sub" role="menu" :aria-label="group.title">
          <div class="am-items">
            <button
              v-for="item in shown.items"
              :key="item.label"
              type="button"
              role="menuitem"
              class="am-item"
              :disabled="item.disabled"
              @mousedown.prevent
              @click="runItem(item)"
            >
              <span>{{ item.label }}</span>
              <span v-if="item.hint" class="am-hint">{{ item.hint }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app-menu {
  position: relative;
  display: flex;
  align-items: center;
}

.am-pop {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 70;
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 124px;
  padding: var(--sp-1);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-panel);
  box-shadow: var(--shadow-pop);
  animation: rise var(--dur-1) var(--ease) both;
  /* 整条顶栏是 drag 区，浮层必须显式 no-drag，否则 Windows 上点不动也拖不走 */
  -webkit-app-region: no-drag;
}

.am-row {
  position: relative;
}

.am-group {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text-dim);
  font-family: inherit;
  font-size: var(--fs-caption);
  text-align: left;
  padding: 5px var(--sp-2);
  border-radius: var(--r-sm);
  cursor: pointer;
  white-space: nowrap;
}

.am-group:hover,
.am-group.is-active {
  background: var(--bg-hover);
  color: var(--text);
}

.am-group svg {
  width: 9px;
  height: 9px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--text-faint);
}

/* 二级浮层：与一级分组行同高起步，向右展开；左侧留一条透明悬停桥 */
.am-sub {
  position: absolute;
  top: -5px;
  left: calc(100% + 7px);
  z-index: 71;
  min-width: 220px;
  padding: var(--sp-1);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--bg-panel);
  box-shadow: var(--shadow-pop);
  animation: pop-in var(--dur-1) var(--ease) both;
  -webkit-app-region: no-drag;
}

.am-sub::before {
  content: "";
  position: absolute;
  top: 0;
  left: -7px;
  width: 7px;
  height: 100%;
}

.am-items {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: min(70vh, 480px);
  overflow-y: auto;
}

.am-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-4);
  border: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: var(--fs-caption);
  text-align: left;
  padding: 5px var(--sp-2);
  border-radius: var(--r-sm);
  cursor: pointer;
  white-space: nowrap;
}

.am-item:hover:not(:disabled),
.am-item:focus-visible {
  background: var(--bg-hover);
}

.am-item:disabled {
  color: var(--text-faint);
  cursor: default;
}

.am-hint {
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: var(--fs-micro);
}
</style>
