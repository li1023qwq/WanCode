<script setup lang="ts">
// 右侧边栏：只承载面板内容（文件 / 改动 / 终端，由顶栏那排键控制显隐）。
//
// 右下角三个小按钮（状态 / 当前会话 / 工作目录）：点哪个就在按钮上方弹一个小窗
// 显示对应信息，不点不占页面位置。三条信息不再常驻页面里。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { useEngine } from '../composables/engine'
import { useModels } from '../composables/models'
import { formatCost, formatTokens, useSession } from '../composables/session'
import { usePanels, paneDef, type PaneKey } from '../composables/panels'
import { useWorkspaces } from '../composables/workspaces'
import FilesPane from './FilesPane.vue'
import DiffPane from './DiffPane.vue'
import TerminalPane from './TerminalPane.vue'
import Icon from './Icon.vue'
const { sessionId, phase, messages, current } = useEngine()
const { currentLabel, currentAgent } = useModels()
const { currentPreset, usedTokens, contextLimit, contextPercent, cost } = useSession()
const panels = usePanels()
const { active: workspace } = useWorkspaces()

const phaseText = computed(
  () =>
    ({ idle: '未启动', starting: '连接中', ready: '已连接', error: '错误' })[phase.value] ??
    '—',
)

/** 当前会话的目录：会话没开就没有。 */
const directory = computed(() => current()?.location?.directory ?? '')

/** 上下文那一行的文案：知道上限就报百分比，不知道就报已用 token。 */
const contextText = computed(() =>
  contextLimit.value ? `${contextPercent.value}%` : formatTokens(usedTokens.value),
)
const contextTitle = computed(() =>
  contextLimit.value
    ? `上下文 ${formatTokens(usedTokens.value)} / ${formatTokens(contextLimit.value)}`
    : `已用 ${formatTokens(usedTokens.value)} token`,
)

/** 面板里的一行：一个名字、一个值，值可以带个悬停提示。 */
interface Row {
  label: string
  value: string
  title?: string
}

const statusRows = computed<Row[]>(() => [
  { label: '引擎', value: phaseText.value },
  { label: '消息数', value: String(messages.value.length) },
  {
    label: '会话 ID',
    value: sessionId.value ? sessionId.value.slice(-8) : '—',
    title: sessionId.value ?? '',
  },
])

const sessionRows = computed<Row[]>(() => {
  const s = current()
  if (!s) return []
  return [
    { label: '模型', value: currentLabel.value || '—' },
    { label: 'Agent', value: currentAgent.value || '—' },
    { label: '权限', value: currentPreset.value.label, title: currentPreset.value.note },
    { label: '上下文', value: contextText.value, title: contextTitle.value },
    { label: '花费', value: cost.value ? formatCost(cost.value) : '—' },
  ]
})

/** 复制目录路径 / 在资源管理器里打开。 */
const copied = ref('')

/** 面板内容看的目录：当前工作区。 */
const paneDirectory = computed(() => workspace.value ?? '')

/** 面板内容是否展开：边栏加宽、显示面板主体就靠它。 */
const paneOpen = computed(() => panels.sideOpen && panels.tabs.length > 0)

/** 按类型取图标，给标签条用。 */
function paneIcon(key: PaneKey): string {
  return paneDef(key)?.icon ?? 'spark'
}

async function copyDirectory() {
  if (!directory.value) return
  try {
    await invoke('write_clipboard_text', { text: directory.value })
    copied.value = 'copied'
    window.setTimeout(() => (copied.value = ''), 2000)
  } catch {
    copied.value = ''
  }
}

async function openDirectory() {
  if (!directory.value) return
  try {
    await invoke('open_folder', { path: directory.value })
  } catch {
    /* 打不开就算了，不打扰用户 */
  }
}

/* ---------- 右下角三个信息小窗 ---------- */

/** 当前弹出的是哪条信息：null = 全收起。 */
type InfoKey = 'status' | 'session' | 'directory'
const infoOpen = ref<InfoKey | null>(null)
const infoRoot = ref<HTMLElement | null>(null)

function toggleInfo(key: InfoKey) {
  infoOpen.value = infoOpen.value === key ? null : key
}

/** 点别处收起小窗。 */
function onDocPointerDown(e: PointerEvent) {
  if (!infoOpen.value) return
  if (infoRoot.value?.contains(e.target as Node)) return
  infoOpen.value = null
}

onMounted(() => document.addEventListener('pointerdown', onDocPointerDown, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointerDown, true))
</script>

<template>
  <aside class="inspector" :class="{ 'has-pane': paneOpen }">
    <!-- 面板内容：切标签只隐藏不销毁，终端的 PTY 跟着标签走 -->
    <div v-if="paneOpen" class="pane-host">
      <div class="pane-tabs">
        <div class="pane-tablist" role="tablist" aria-label="面板标签">
          <button
            v-for="tab in panels.tabs"
            :key="tab.id"
            type="button"
            role="tab"
            class="pane-tab"
            :class="{ on: panels.active === tab.id }"
            :aria-selected="panels.active === tab.id"
            @click="panels.select(tab.id)"
          >
            <Icon :name="paneIcon(tab.key)" :size="12" />
            <span>{{ panels.tabTitles.get(tab.id) }}</span>
          </button>
        </div>
        <button
          v-if="panels.activeTab"
          type="button"
          class="pane-tab-close"
          title="关闭标签"
          aria-label="关闭标签"
          @click="panels.closeTab(panels.activeTab.id)"
        >
          <Icon name="close" :size="10" />
        </button>
      </div>
      <div class="pane-body">
        <FilesPane
          v-if="panels.activeKey === 'files'"
          :directory="paneDirectory"
        />
        <DiffPane v-else-if="panels.activeKey === 'diff'" />
        <TerminalPane v-else-if="panels.activeKey === 'terminal'" />
      </div>
    </div>

    <div class="inspector-foot">
      <span class="foot-spacer" />

      <!-- 右下角三个信息按钮 + 对应的小窗 -->
      <div ref="infoRoot" class="info-root">
        <div v-if="infoOpen" class="info-pop" role="dialog" aria-label="信息">
          <!-- 状态 -->
          <template v-if="infoOpen === 'status'">
            <div class="info-title">状态</div>
            <div class="row" v-for="s in statusRows" :key="s.label">
              <span class="k">{{ s.label }}</span>
              <span class="v" :title="s.title ?? s.value">{{ s.value }}</span>
            </div>
          </template>

          <!-- 当前会话 -->
          <template v-else-if="infoOpen === 'session'">
            <div class="info-title">当前会话</div>
            <template v-if="sessionRows.length">
              <template v-for="s in sessionRows" :key="s.label">
                <div class="row">
                  <span class="k">{{ s.label }}</span>
                  <span class="v" :title="s.title ?? s.value">{{ s.value }}</span>
                </div>
                <!-- 上下文占比的细条：紧跟在「上下文」那一行下面 -->
                <div v-if="s.label === '上下文' && contextLimit" class="meter" :title="contextTitle">
                  <div class="meter-fill" :style="{ width: `${contextPercent}%` }" />
                </div>
              </template>
            </template>
            <p v-else class="hint">
              <Icon name="spark" :size="12" />
              还没有打开会话。开了之后这里会显示模型、权限、上下文占用这些。
            </p>
          </template>

          <!-- 工作目录 -->
          <template v-else>
            <div class="info-title">工作目录</div>
            <p class="path" :title="directory">{{ directory || '—' }}</p>
            <div v-if="directory" class="actions">
              <button class="mini" :disabled="copied === 'copied'" @click="copyDirectory">
                <Icon name="copy" :size="12" />
                {{ copied === 'copied' ? '已复制' : '复制路径' }}
              </button>
              <button class="mini" @click="openDirectory">
                <Icon name="folder-open" :size="12" />
                打开目录
              </button>
            </div>
          </template>
        </div>

        <button
          type="button"
          class="info-btn"
          :class="{ on: infoOpen === 'status' }"
          title="状态"
          aria-label="状态"
          @click="toggleInfo('status')"
        >
          <Icon name="activity" :size="15" />
        </button>
        <button
          type="button"
          class="info-btn"
          :class="{ on: infoOpen === 'session' }"
          title="当前会话"
          aria-label="当前会话"
          @click="toggleInfo('session')"
        >
          <Icon name="session" :size="15" />
        </button>
        <button
          type="button"
          class="info-btn"
          :class="{ on: infoOpen === 'directory' }"
          title="工作目录"
          aria-label="工作目录"
          @click="toggleInfo('directory')"
        >
          <Icon name="folder-open" :size="15" />
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.inspector {
  /* 没面板时收成一条窄轨，刚好容下右下角三个信息按钮，不留大片空白 */
  width: 104px;
  display: flex;
  flex-direction: column;
  padding: 8px 8px 12px;
  gap: 4px;
  flex-shrink: 0;
  /* 内容全靠 flex 约束，外层不再滚动，避免和面板内部滚动条叠成两条 */
  overflow: hidden;
  position: relative;
}
/* 面板展开时加宽：文件树和终端需要 320px 以上才好用。
   min-width 是硬底线——横向空间紧时也不会被挤成一条窄缝看不清内容。 */
.inspector.has-pane {
  width: 380px;
  min-width: 320px;
  padding: 8px 16px 12px;
}

/* 面板主体：标签条 + 内容，撑满边栏整列高度 */
.pane-host {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  margin-bottom: 4px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  background: var(--card);
  overflow: hidden;
}
.pane-tabs {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 0 4px;
  border-bottom: 1px solid var(--stroke);
}
.pane-tablist {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
}
.pane-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: var(--cursor-pointer);
}
.pane-tab:hover { color: var(--text-1); }
.pane-tab.on { background: var(--accent-soft); color: var(--accent); }
.pane-tab-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-3);
  cursor: var(--cursor-pointer);
}
.pane-tab-close:hover { background: var(--stroke); color: var(--text-1); }
.pane-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
/* 面板自己管宽度，进来铺满这块容器（横向 flex 下要显式撑满高度） */
.pane-body :deep(.pane) {
  width: 100%;
  height: 100%;
  min-width: 0;
  flex: 1;
  border-left: 0;
}

/* 底部：面板备注 + 右下角信息按钮 */
.inspector-foot {
  margin-top: auto;
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 4px;
}
.foot-spacer {
  flex: 1;
}

.info-root {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
}
.info-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-3);
  cursor: var(--cursor-pointer);
  transition: background 120ms ease, color 120ms ease;
}
.info-btn:hover { background: var(--inset); color: var(--text-1); }
.info-btn.on { background: var(--accent-soft); color: var(--accent); }

/* 信息小窗：贴在按钮上方 */
.info-pop {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: 40;
  width: 232px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  background: var(--card);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 16px 40px rgba(0, 0, 0, 0.2);
}
.info-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  margin-bottom: 2px;
}
.row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.k { color: var(--text-3); }
.v {
  color: var(--text-1);
  font-weight: 600;
  max-width: 120px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meter {
  height: 3px;
  border-radius: 999px;
  background: var(--inset);
  overflow: hidden;
}
.meter-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent);
  transition: width 0.2s ease;
}
.path {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-2);
  word-break: break-all;
}
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.mini {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  font-size: 11px;
  border-radius: var(--radius-card);
  border: 1px solid var(--stroke);
  background: transparent;
  color: var(--text-2);
  cursor: var(--cursor-pointer);
}
.mini:hover:not(:disabled) {
  background: var(--inset);
  color: var(--text-1);
}
.mini:disabled { opacity: 0.5; cursor: var(--cursor-default); }
.hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  margin: 0;
}
</style>
