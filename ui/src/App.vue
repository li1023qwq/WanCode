<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import TitleBar from './components/TitleBar.vue'
import RailBar from './components/RailBar.vue'
import SideBar from './components/SideBar.vue'
import HomePage from './components/HomePage.vue'
import WorkspacePage from './components/WorkspacePage.vue'
import SettingsPage from './components/SettingsPage.vue'
import InspectorPanel from './components/InspectorPanel.vue'
import SharkBackdrop from './components/SharkBackdrop.vue'
import LegalViewer from './components/LegalViewer.vue'
import BootScreen from './components/BootScreen.vue'
import { useEngine } from './composables/engine'
import { useWorkspaces } from './composables/workspaces'
import { useTheme, type ThemeMode } from './composables/theme'
import { useUpdate } from './composables/update'
import { useHistory, type ViewSnapshot } from './composables/history'
import { useSessions } from './composables/sessions'
import { usePanels } from './composables/panels'
import { useLegal } from './composables/legal'

type View = 'home' | 'workspace' | 'settings'

const view = ref<View>('home')
const section = ref('general')

// 侧栏折叠状态记在本机，重启后保持。
// 只有工作区页能收起侧栏：设置页的侧栏是设置导航，永远展开，
// 所以记住的状态只作用在工作区页。
const SIDEBAR_KEY = 'wancode.sidebarOpen'
const sidebarOpen = ref(localStorage.getItem(SIDEBAR_KEY) !== '0')

watch(sidebarOpen, (open) => {
  localStorage.setItem(SIDEBAR_KEY, open ? '1' : '0')
})

const inspectorOpen = ref(false)
const { boot, phase, sessionId, closeSession, sessions: engineSessions } = useEngine()
const { active, ensureLoaded } = useWorkspaces()
const theme = useTheme()
const { backdrop } = theme
const { initUpdateChecker } = useUpdate()

// 引擎还在起来的路上：这段时间先给 splash，别让人对着一个空界面。
const booting = computed(() => phase.value === 'idle' || phase.value === 'starting')
// 引擎彻底起不来：占满内容区，把原因和下一步摆出来。
const offline = computed(() => phase.value === 'error')

// 右侧停靠面板（文件 / 终端）：多开、分屏、整屏
const panels = usePanels()

// 随包文本（第三方声明 / 许可证）的弹窗：全局只挂一个，谁喊开都开它
const legal = useLegal()

// —— 视图历史：后退 / 前进 ——
// 快照只记四个维度：在哪个页面、开哪个设置分区、看哪个会话、右侧面板开没开。
// 回放期间不记录，否则后退会自己写回历史，形成回环。
const history = useHistory()
const { openWithWorkspace, current: currentSession } = useSessions()
const applying = ref(false)

/**
 * 标题栏上显示的名字。
 *
 * 工作区页显示当前会话的标题，没开会话时才显示「工作区」。
 */
const pageLabel = computed(() => {
  if (view.value === 'home') return '首页'
  if (view.value === 'settings') return '设置'
  const id = sessionId.value
  if (!id) return '工作区'
  return (
    currentSession()?.title ||
    engineSessions.value.find((s) => s.id === id)?.title ||
    '工作区'
  )
})

watch(
  [view, section, () => sessionId.value, inspectorOpen, () => panels.sideOpen, () => panels.active],
  ([nextView, nextSection, id, inspector, panelOpen, panelActive]) => {
    history.record(
      {
        view: nextView,
        section: nextSection,
        sessionId: id ?? null,
        inspector,
        panel: { open: panelOpen, active: panelActive ?? null },
      },
      () => applying.value,
    )
  },
)

/** 回放一个快照：切页面、切会话、开合右侧面板。 */
async function applySnapshot(snapshot: ViewSnapshot | null) {
  if (!snapshot) return
  applying.value = true
  try {
    const id = snapshot.sessionId
    if (id !== (sessionId.value ?? null)) {
      if (id) {
        // 会话可能已经被删了：打不开就留在当前会话，不打断导航
        await openWithWorkspace(id).catch(() => undefined)
      } else {
        await closeSession()
      }
    }
    view.value = snapshot.view
    section.value = snapshot.section
    inspectorOpen.value = snapshot.inspector
    // 停靠面板：回到那一步时的开合与当前标签
    panels.setSide(snapshot.panel.open)
    if (snapshot.panel.active) panels.select(snapshot.panel.active)
    // 等一拍，让上面这些改动触发完 watch 再解除回放标记
    await nextTick()
  } finally {
    applying.value = false
  }
}

function goBack() {
  void applySnapshot(history.back())
}

function goForward() {
  void applySnapshot(history.forward())
}

// 主题循环：浅色 → 深色 → 跟随系统
const THEME_ORDER: ThemeMode[] = ['light', 'dark', 'system']

function cycleTheme() {
  const index = THEME_ORDER.indexOf(theme.mode.value)
  theme.set(THEME_ORDER[(index + 1) % THEME_ORDER.length])
}

/** 侧栏开关：只有工作区页能收起，设置页的侧栏是设置导航，永远展开。 */
function toggleSidebar() {
  if (view.value !== 'workspace') return
  sidebarOpen.value = !sidebarOpen.value
}

/**
 * 快捷键。
 *
 * Alt+← / Alt+→             视图后退 / 前进
 * Ctrl+1 / Ctrl+2 / Ctrl+3  主题循环 / 侧栏开关 / 设置页
 * Ctrl+Alt+E / Ctrl+Shift+J 打开工作区文件 / 终端
 */
function onKeydown(event: KeyboardEvent) {
  // 后退 / 前进
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      goBack()
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      goForward()
      return
    }
  }

  // 面板快捷键：面板只长在工作区页，别的地方按了也没用
  if (view.value === 'workspace' && panels.runShortcut(event)) {
    event.preventDefault()
    return
  }

  // Ctrl+1 / Ctrl+2 / Ctrl+3
  if (!event.ctrlKey && !event.metaKey) return
  if (event.altKey || event.shiftKey) return
  if (event.key === '1') {
    cycleTheme()
    event.preventDefault()
    return
  }
  if (event.key === '2') {
    toggleSidebar()
    event.preventDefault()
    return
  }
  if (event.key === '3') {
    view.value = 'settings'
    event.preventDefault()
  }
}

function openAbout(payload?: { kind: 'notice' | 'license' }) {
  if (payload?.kind) {
    // 主菜单点「第三方声明」或「OpenCode 许可证」直接打开对应文本
    legal.open(payload.kind)
    return
  }
  // 没给 kind 就是「关于 WanCode」：进设置页的 about 分区
  section.value = 'about'
  view.value = 'settings'
}

function openUpdates() {
  section.value = 'updates'
  view.value = 'settings'
}

function openAppearance() {
  section.value = 'appearance'
  view.value = 'settings'
}

/** 引擎起不来时的出口：直奔设置页的引擎分区。 */
function openEngineSettings() {
  section.value = 'engine'
  view.value = 'settings'
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  await ensureLoaded()
  await boot(active.value ?? undefined)
  initUpdateChecker()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="shell">
    <SharkBackdrop v-if="backdrop" />
    <TitleBar
      v-model:sidebar="sidebarOpen"
      v-model:inspector="inspectorOpen"
      :view="view"
      :current="pageLabel"
      :can-back="history.canBack"
      :can-forward="history.canForward"
      @back="goBack"
      @forward="goForward"
      @navigate="view = $event"
      @about="openAbout"
    />
    <div class="stage">
      <RailBar
        :view="view"
        @navigate="view = $event"
        @open-updates="openUpdates"
        @about="openAbout"
      />
      <SideBar
        v-if="view === 'settings' || (view === 'workspace' && sidebarOpen)"
        :view="view"
        :section="section"
        @select="section = $event"
        @navigate="view = $event"
      />
      <!-- 内容卡片：圆角 + 四周留白，其余区域透出毛玻璃底 -->
      <main class="canvas">
        <!-- 引擎在起来的路上，或者彻底起不来：这两段各占满内容区。
             设置页永远不给挡住 —— 引擎起不来的时候，那里正是要改的地方。 -->
        <BootScreen v-if="view !== 'settings' && booting" mode="booting" />
        <BootScreen
          v-else-if="view !== 'settings' && offline"
          mode="offline"
          @settings="openEngineSettings"
        />
        <HomePage
          v-else-if="view === 'home'"
          @navigate="view = $event"
          @appearance="openAppearance"
        />
        <WorkspacePage v-else-if="view === 'workspace'" />
        <SettingsPage v-else :section="section" />
      </main>
      <InspectorPanel v-if="view !== 'settings' && inspectorOpen" />
    </div>

    <!-- 第三方声明 / 许可证：全局只挂这一个，设置页与主菜单打开的是同一扇窗 -->
    <LegalViewer
      :open="legal.kind !== null"
      :kind="legal.kind ?? 'notice'"
      @close="legal.close()"
    />
  </div>
</template>

<style scoped>
.shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* 让游鱼背景的层级可以贴在应用壳下面 */
  position: relative;
  isolation: isolate;
}
.stage {
  flex: 1;
  display: flex;
  min-height: 0;
}
.canvas {
  flex: 1;
  min-width: 0;
  /* 左边留一点点空隙，别让内容卡片紧贴工具栏 */
  margin: 0 12px 12px 12px;
  /* 实色底板交给 ::before，游鱼在其上一层，正文保持正常文档流 */
  position: relative;
  background: transparent;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  display: flex;
  flex-direction: column;
  padding: 20px;
  gap: 16px;
  overflow: hidden;
}
.canvas::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -2;
  border-radius: inherit;
  /* 底板跟窗口透明度联动：--canvas 自带 alpha（级别越低越透），
     再叠加 backdrop-filter 模糊，整个窗口就成了一块毛玻璃——
     桌面/别的窗口看得见但看不清。关闭窗口透明时 --canvas 改回实色。
     saturate 拉高一档，让桌面色彩透过雾化后依然鲜艳不发闷。 */
  background: var(--canvas);
  backdrop-filter: blur(30px) saturate(1.7);
  -webkit-backdrop-filter: blur(30px) saturate(1.7);
  pointer-events: none;
}
</style>
