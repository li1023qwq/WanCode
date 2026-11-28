<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { useAppStore } from "./stores/app"
import { useSessionsStore } from "./stores/sessions"
import { useThemeStore } from "./stores/theme"
import { currentOverlay, useHistoryStore, type ViewSnapshot } from "./stores/history"
import { usePanelsStore } from "./stores/panels"
import { usePanes } from "./panes/use-panes"
import { openEventStream, type EventStreamHandle } from "./api/client"
import AppSidebar from "./components/AppSidebar.vue"
import NavRail from "./components/NavRail.vue"
import TitleBar from "./components/TitleBar.vue"
import SidePanel from "./components/SidePanel.vue"
import ChatTimeline from "./components/ChatTimeline.vue"
import Composer from "./components/Composer.vue"
import NewSessionDialog from "./components/NewSessionDialog.vue"
import PermissionDialog from "./components/PermissionDialog.vue"
import FormDialog from "./components/FormDialog.vue"
import AboutDialog from "./components/AboutDialog.vue"
import BrandMark from "./components/BrandMark.vue"
import SharkBackdrop from "./components/SharkBackdrop.vue"
import ProjectFolders from "./components/ProjectFolders.vue"
import LocalModelGuide from "./components/LocalModelGuide.vue"
import SettingsView from "./components/SettingsView.vue"
import { useSettingsStore } from "./stores/settings"

const app = useAppStore()
const store = useSessionsStore()
const settings = useSettingsStore()
const theme = useThemeStore()
const newOpen = ref(false)
const booting = ref(true)
const bootError = ref("")

// 侧栏只有一个开关：开就坐在布局里（宽度由 PanelResizer 拖并记忆），关就整块让位给主区。
// 之前是「钉住 + 浮层唤出」两态，浮层被导航栗压住一半，而且选完会话就自己收回去了；
// 现在点一下直接出来、就停在那儿，不自动收。
const sidebarOpen = ref(localStorage.getItem("wancode.sidebarOpen") !== "0")

function toggleSidebar() {
  sidebarOpen.value = !sidebarOpen.value
  localStorage.setItem("wancode.sidebarOpen", sidebarOpen.value ? "1" : "0")
}

function openSettings() {
  settings.open = true
}

// —— 视图历史：后退/前进在「会话 × 覆盖层」之间来回 ——
// 快照只有两个维度（在哪个会话、开着哪个覆盖层），比记 DOM 稳，也不会把滚动位置之类
// 一次性状态当成历史。applying 期间停止记录，否则 back/forward 自己会写回一条新历史形成回环。
const history = useHistoryStore()
const panels = usePanelsStore()
const panes = usePanes()
const applying = ref(false)

const overlay = computed(() =>
  currentOverlay({
    settings: settings.open,
    // 面板属于某个会话：没有会话时它是隐藏的，也就不该被当成"当前覆盖层"记进历史
    sideOpen: panels.sideOpen && Boolean(store.currentId),
    // 历史按 pane 类型记，不绑定某个实例：后退回来时聚焦到同类型最近的标签即可
    active: panels.activeKey,
  }),
)

// 会话切换后目录可能没了（关闭会话），把此刻打不开的标签摘掉。
// 只在真开着会话时摘：刚启动、还没选会话的这一刻 availableKeys 是空的，
// 若无条件 prune 会把上次记住的面板状态直接抹掉。
watch(panes.availableKeys, (keys) => {
  if (store.currentId) panels.prune(keys)
})

watch([() => store.currentId, overlay], ([id, name]) => {
  history.record({ sessionId: id || null, overlay: name }, () => applying.value)
})

async function applySnapshot(snapshot: ViewSnapshot | null) {
  if (!snapshot) return
  applying.value = true
  const id = snapshot.sessionId ?? ""
  if (id !== store.currentId) {
    if (id) await store.selectSession(id)
    else store.closeCurrent()
  }
  settings.open = snapshot.overlay === "settings"
  // 覆盖层要么是设置页，要么是面板里的某个标签；标签内容由 pane 自己按需拉数据
  const pane = snapshot.overlay && snapshot.overlay !== "settings" ? snapshot.overlay : null
  if (pane) panes.focus(pane)
  else panels.closeSide()
  // 上面这些赋值会排队触发 watch，等它们跑完再解除 applying，避免最后一条被记进历史
  await nextTick()
  applying.value = false
}

function goBack() {
  void applySnapshot(history.back())
}

function goForward() {
  void applySnapshot(history.forward())
}

let stream: EventStreamHandle | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let catalogTimer: ReturnType<typeof setTimeout> | undefined

function onEvent(event: Parameters<typeof store.handleEvent>[0]) {
  if (/^(agent|model)\.updated$/.test(event.type)) {
    if (catalogTimer) clearTimeout(catalogTimer)
    catalogTimer = setTimeout(() => {
      void app.refreshCatalog()
    }, 300)
  }
  store.handleEvent(event)
}

// 面板快捷键：Ctrl+Alt+E 工作区文件、Ctrl+Alt+D 改动文件。
// 键位只写在 panes/registry 一处，这里负责命中；设置页是整页，开着时不放面板进来。
function onKeydown(event: KeyboardEvent) {
  if (settings.open) return
  if (panes.runShortcut(event)) event.preventDefault()

  // 导航栗上写的三个键位要真的能用：主题循环 / 侧栏开关 / 设置弹窗。
  // 之前这三行只是文案，代码里没有任何实现，等于留了三个死提示。
  if (!event.ctrlKey && !event.metaKey) return
  if (event.altKey || event.shiftKey) return
  if (event.key === "1") {
    theme.cycle()
    event.preventDefault()
    return
  }
  if (event.key === "2") {
    toggleSidebar()
    event.preventDefault()
    return
  }
  if (event.key === "3") {
    openSettings()
    event.preventDefault()
  }
}

onMounted(async () => {
  window.addEventListener("keydown", onKeydown)
  try {
    await settings.loadConfig()
    await app.init()
    await store.loadSessions()
    stream = openEventStream(
      (event) => onEvent(event),
      (connected) => {
        app.eventStreamConnected = connected
      },
    )
  } catch {
    bootError.value = "offline"
  } finally {
    booting.value = false
  }
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown)
  stream?.stop()
  if (pollTimer) clearInterval(pollTimer)
})

watch(
  () => store.running,
  (running) => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (!running) return
    // 轮询只是兜底：正在逐字输出时不重复拉全量消息
    pollTimer = setInterval(() => {
      if (store.liveParts.length) return
      void store.refreshAll()
    }, 2500)
  },
)
</script>

<template>
  <div class="app-shell" :class="{ 'sidebar-collapsed': !sidebarOpen }">
    <SharkBackdrop />
    <TitleBar
      :sidebar-open="sidebarOpen"
      @toggle-sidebar="toggleSidebar"
      @new-session="newOpen = true"
      @back="goBack"
      @forward="goForward"
    />

    <div class="app-body">
      <NavRail @sessions="toggleSidebar" @settings="openSettings" @about="app.aboutOpen = true" />
      <AppSidebar v-if="sidebarOpen" @new-session="newOpen = true" />

      <main class="main">
        <!-- 顶栏收下了全部 chrome，这里不再有一行 44px 的会话头；
             整屏时聊天列留而不显，输入框的草稿状态不丢 -->
        <div v-show="!(panels.sideOpen && panels.full)" class="chat-col">
          <div v-if="bootError" class="boot-error">
            <BrandMark :size="40" />
            <div class="boot-error-title">暂时连不上本地服务</div>
            <p>请重新打开 WanCode；如果一直没有反应，检查一下应用是否已在运行。</p>
          </div>

          <div v-else-if="booting" class="boot-splash">
            <BrandMark :size="44" />
            <div class="boot-splash-hint">正在准备本地服务…</div>
          </div>

          <template v-else-if="store.currentId">
            <ChatTimeline :key="store.currentId" />
            <Composer />
          </template>

          <div v-else class="welcome">
            <div class="welcome-head">
              <BrandMark :size="64" />
              <div class="welcome-mark">WanCode</div>
            </div>
            <p class="welcome-sub">一个与你一起读、写、验证代码的本地智能体</p>
            <div class="welcome-actions">
              <t-button theme="primary" size="large" @click="newOpen = true">新建会话</t-button>
            </div>
            <p class="welcome-hint">在任意项目目录中开始，WanCode 会跟随你的每一步。</p>
            <div class="kbd-row">
              <span><kbd class="kbd">Enter</kbd> 发送</span>
              <span><kbd class="kbd">Shift</kbd> + <kbd class="kbd">Enter</kbd> 换行</span>
            </div>
            <ProjectFolders v-if="store.sessions.length" />
            <LocalModelGuide v-if="app.models.length" class="welcome-guide" />
          </div>
        </div>

        <SidePanel v-if="panels.sideOpen && store.currentId" />

        <SettingsView v-if="settings.open" @close="settings.open = false" />
      </main>
    </div>

    <NewSessionDialog v-model:visible="newOpen" />
    <PermissionDialog />
    <FormDialog />
    <AboutDialog />
  </div>
</template>
