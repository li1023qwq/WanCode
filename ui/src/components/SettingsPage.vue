<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import Icon from './Icon.vue'
import SelectMenu from './SelectMenu.vue'
import ReleaseNotes from './ReleaseNotes.vue'
import GlobalSettings from './GlobalSettings.vue'
import { useUpdate, sourceName, PROBE_STATE_TEXT } from '../composables/update'
import {
  useTheme,
  type ThemeMode,
  type WindowMaterial,
  MIN_WINDOW_LEVEL,
  MAX_WINDOW_LEVEL,
  DEFAULT_WINDOW_MATERIAL,
  DEFAULT_WINDOW_LEVEL,
} from '../composables/theme'
import { useSettings, autoCheckUpdates, setAutoCheckUpdates } from '../composables/settings'
import { useWorkspaces } from '../composables/workspaces'
import { useLegal } from '../composables/legal'
import { useIntegrations, keyIntegrations, isConnected, load as loadIntegrations, connectKey, type IntegrationInfo } from '../composables/integrations'
import { friendlyError } from '../composables/errors'

const props = defineProps<{ section: string }>()

const titles: Record<string, string> = {
  updates: '更新',
  general: '通用',
  engine: '引擎',
  appearance: '外观',
  keys: '服务密钥',
  about: '关于',
}

const {
  mode,
  label,
  backdrop,
  windowMaterial,
  windowLevel,
  set: setTheme,
  setBackdrop,
  setWindowMaterial,
  setWindowLevel,
} = useTheme()

const themeOptions: { value: ThemeMode; label: string; icon: string }[] = [
  { value: 'system', label: '跟随系统', icon: 'monitor' },
  { value: 'light', label: '浅色', icon: 'sun' },
  { value: 'dark', label: '深色', icon: 'moon' },
]

/** 窗口背景材质：决定 Mica 之下的雾化方式，none 为实色。 */
const materialOptions: { value: WindowMaterial; label: string; desc: string }[] = [
  { value: 'mica', label: 'Mica', desc: '系统 Mica 材质，按桌面取色（推荐）' },
  { value: 'acrylic', label: 'AcrylicBlur', desc: '亚克力模糊，透色更浓' },
  { value: 'blur', label: 'Blur', desc: '普通模糊，兼容性最好' },
  { value: 'transparent', label: 'Transparent', desc: '全透明，无雾化' },
  { value: 'none', label: 'None', desc: '实色，不透明' },
]

/** 当前材质的描述文案，给下拉下方一行提示用。 */
const materialDesc = computed(
  () => materialOptions.find((m) => m.value === windowMaterial.value)?.desc ?? '',
)

/** 主题卡片按单选项处理：方向键在三个模式间循环。 */
function onThemeKeydown(event: KeyboardEvent) {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
  if (!keys.includes(event.key)) return
  event.preventDefault()
  const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
  const current = themeOptions.findIndex(option => option.value === mode.value)
  const next = (current + step + themeOptions.length) % themeOptions.length
  setTheme(themeOptions[next].value)
  const grid = (event.currentTarget as HTMLElement).parentElement
  grid?.querySelectorAll<HTMLButtonElement>('.theme-card')[next]?.focus()
}

function resetAppearance() {
  setTheme('system')
  setBackdrop(true)
  setWindowMaterial(DEFAULT_WINDOW_MATERIAL)
  setWindowLevel(DEFAULT_WINDOW_LEVEL)
}

/* ---------- 更新 ---------- */
interface ReleaseInfo {
  tag: string
  name: string
  body: string
  published_at: string | null
  html_url: string
  prerelease: boolean
}

const {
  phase, currentVersion, latestVersion, releaseDate, releaseNotes, error, errorStage,
  checkedAt, progress, downloadedBytes, totalBytes,
  probes, probing, isWindows, checkForUpdates, probeSources, downloadAndInstall, restartToUpdate,
} = useUpdate()

/** 探测状态的中文说明 */
function probeStateText(state: string): string {
  return PROBE_STATE_TEXT[state] ?? state
}

const releases = ref<ReleaseInfo[]>([])
const releasesLoading = ref(false)
const releasesError = ref<string | null>(null)
let releasesLoaded = false

async function loadReleases(force = false) {
  if (releasesLoading.value || (releasesLoaded && !force)) return
  releasesLoading.value = true
  releasesError.value = null
  try {
    releases.value = await invoke<ReleaseInfo[]>('list_releases', { limit: 20 })
    releasesLoaded = true
  } catch (e) {
    releasesError.value = friendlyError(e, '无法加载更新日志')
  } finally {
    releasesLoading.value = false
  }
}

const statusIcon = computed(() => {
  switch (phase.value) {
    case 'checking':
    case 'downloading': return 'loader'
    case 'latest':
    case 'ready': return 'check'
    case 'available': return 'download'
    case 'error': return 'close'
    default: return 'refresh'
  }
})

const statusTitle = computed(() => {
  switch (phase.value) {
    case 'checking': return '正在检查更新'
    case 'latest': return '已是最新版本'
    case 'available': return `发现新版本 v${latestVersion.value ?? ''}`
    case 'downloading': return `正在下载 v${latestVersion.value ?? ''}`
    case 'ready': return isWindows ? '正在安装更新' : '更新已就绪'
    case 'error': return errorStage.value === 'download' ? '更新安装失败' : '检查更新失败'
    default: return '检查应用更新'
  }
})

const statusHint = computed(() => {
  const current = currentVersion.value ? `当前版本 v${currentVersion.value}` : ''
  switch (phase.value) {
    case 'checking': return '正在连接更新源…'
    case 'latest':
      return current + (checkedAt.value ? ` · 上次检查 ${formatTime(checkedAt.value)}` : '')
    case 'available':
      return [current, releaseDate.value ? `新版本发布于 ${formatDate(releaseDate.value)}` : '']
        .filter(Boolean).join(' · ')
    case 'downloading': {
      if (progress.value === null) return '准备下载…'
      return `${progress.value}% · ${formatBytes(downloadedBytes.value)}${totalBytes.value ? ` / ${formatBytes(totalBytes.value)}` : ''}`
    }
    case 'ready':
      // Windows 上安装器启动后应用会退出，不需要用户再点一次重启
      return isWindows
        ? '安装包已下载，正在启动安装程序，应用即将退出…'
        : '重启应用即可完成安装'
    case 'error':
      return error.value ?? '请稍后重试'
    default:
      return current ? `${current} · 尚未检查` : '尚未检查更新'
  }
})

const primaryLabel = computed(() => {
  switch (phase.value) {
    case 'checking': return '正在检查…'
    case 'available': return '下载并安装'
    case 'downloading': return `下载中 ${progress.value ?? 0}%`
    case 'ready': return isWindows ? '正在启动安装程序…' : '重启并更新'
    case 'error': return errorStage.value === 'download' ? '重新下载' : '重试检查'
    default: return '检查更新'
  }
})

const primaryDisabled = computed(
  () => phase.value === 'checking' || phase.value === 'downloading'
    // Windows 上「正在安装」时应用马上就会退出，重启按钮没有意义
    || (phase.value === 'ready' && isWindows),
)

function primaryAction() {
  if (primaryDisabled.value) return
  if (phase.value === 'available') return void downloadAndInstall()
  if (phase.value === 'ready') return void restartToUpdate()
  if (phase.value === 'error' && errorStage.value === 'download') {
    // 下载失败后直接重试下载，不需要重新走一遍检查
    return void downloadAndInstall()
  }
  return void checkForUpdates()
}

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function displayVersion(tag: string): string {
  const match = /^rust[-_]?v?(.+)$/i.exec(tag)
  return match ? `v${match[1]}` : tag
}

/* ---------- 服务密钥 ---------- */
const { loading: keysLoading, error: keysError, busy: keysBusy } = useIntegrations()
/** 每个服务商对应的输入草稿：提交后清空对应项，不留密钥副本。 */
const keyDrafts = ref<Record<string, string>>({})
const keyQuery = ref('')
const keyRows = computed<IntegrationInfo[]>(() => {
  const all = keyIntegrations()
  const q = keyQuery.value.trim().toLowerCase()
  if (!q) return all
  return all.filter(
    (item) => item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q),
  )
})
const connectedCount = computed(() => keyIntegrations().filter(isConnected).length)

async function submitKey(item: IntegrationInfo) {
  const ok = await connectKey(item.id, keyDrafts.value[item.id] ?? '')
  if (ok) keyDrafts.value = { ...keyDrafts.value, [item.id]: '' }
}

/* ---------- 通用：默认工作区 ---------- */
const { loadSettings, patchSettings } = useSettings()
const { refresh: refreshWorkspaces, basename } = useWorkspaces()

const defaultWorkspace = ref<string | null>(null)
const workspacePaths = ref<string[]>([])

async function loadWorkspaceSettings(force = false) {
  const s = await loadSettings(force)
  defaultWorkspace.value = s?.default_workspace ?? null
  workspacePaths.value = s?.workspaces ?? []
}

const defaultWorkspaceName = computed(() => {
  const path = defaultWorkspace.value
  return path ? basename(path) : '未设置'
})

/** 选一个目录作为默认工作区（同时登记进工作区列表） */
async function pickDefaultWorkspace() {
  const picked = await invoke<string | null>('pick_workspace')
  if (!picked) return
  await invoke('set_default_workspace', { path: picked })
  await loadWorkspaceSettings(true)
  await refreshWorkspaces()
}

/** 把已登记的工作区设为默认 */
async function setDefaultWorkspace(path: string) {
  await invoke('set_default_workspace', { path })
  await loadWorkspaceSettings(true)
  await refreshWorkspaces()
}

async function openDefaultWorkspace() {
  if (!defaultWorkspace.value) return
  await invoke('open_folder', { path: defaultWorkspace.value })
}

/* ---------- 引擎 ---------- */
interface EngineStatus {
  running: boolean
  port: number | null
  workspace: string | null
}

const cliPath = ref('')
const cliPathState = ref<'idle' | 'saved' | 'error'>('idle')
const engineStatus = ref<EngineStatus | null>(null)
const engineBusy = ref(false)
const engineError = ref<string | null>(null)

async function loadEngineSettings() {
  const s = await loadSettings()
  cliPath.value = s?.opencode_cli_path ?? ''
  await refreshEngineStatus()
}

async function refreshEngineStatus() {
  try {
    engineStatus.value = await invoke<EngineStatus>('engine_status')
  } catch {
    engineStatus.value = null
  }
}

/** 保存 CLI 路径；改完需要重启引擎才会生效 */
async function saveCliPath() {
  const value = cliPath.value.trim()
  const ok = await patchSettings({ opencode_cli_path: value || null })
  cliPathState.value = ok ? 'saved' : 'error'
  if (ok) window.setTimeout(() => (cliPathState.value = 'idle'), 2000)
}

/** 重启引擎：换过 CLI 路径或工作区后需要重连 */
async function restartEngine() {
  engineBusy.value = true
  engineError.value = null
  try {
    await invoke('engine_stop')
    await invoke('engine_start', { workspace: null, cliPath: null, port: null })
  } catch (e) {
    engineError.value = friendlyError(e, '引擎重启失败')
  } finally {
    engineBusy.value = false
    await refreshEngineStatus()
  }
}

const engineStatusText = computed(() => {
  const status = engineStatus.value
  if (!status) return '状态未知'
  if (!status.running) return '未运行'
  return status.port ? `运行中 · 端口 ${status.port}` : '运行中'
})

/* ---------- 关于 ---------- */
const repoUrl = 'https://github.com/li1023qwq/WanCode'

async function openRepo() {
  await invoke('open_external', { url: repoUrl })
}

// —— 关于：运行时、引擎版本、数据落在哪儿 ——

/** 后端报出来的应用目录（`app_paths` 命令）。 */
interface AppPaths {
  settingsDir: string
  settingsFile: string
  /** 共用引擎模式下为 null：那份数据归用户自己的 opencode 管。 */
  dataDir: string | null
}

const paths = ref<AppPaths | null>(null)
const engineVersion = ref('')
/** 刚复制过的是哪一条：按钮上回一句「已复制」。 */
const copied = ref('')
/**
 * 读取失败：后端命令本身没跑通。
 * 这时候不能顺嘴说「共用引擎模式」——那是关于用户环境的一句具体断言，
 * 读不出来的时候说「读取失败」才是实话。
 */
const aboutFailed = ref(false)

/** 桌面运行时：Tauri 2 + Rust。 */
const runtimeLabel = 'Tauri 2 · Rust'

const dataDir = computed(() => paths.value?.dataDir ?? '')
const settingsDir = computed(() => paths.value?.settingsDir ?? '')

async function loadAboutInfo() {
  aboutFailed.value = false
  try {
    paths.value = await invoke<AppPaths>('app_paths')
  } catch {
    // 命令没跑通 ≠ 用户在共用引擎模式。分清楚，别替用户下结论。
    paths.value = null
    aboutFailed.value = true
  }
  try {
    const info = await invoke<{ version: string }>('server_info')
    engineVersion.value = info?.version ?? ''
  } catch {
    // 引擎没起来就没有版本号：显示「未运行」就行，不算错误
    engineVersion.value = ''
  }
}

/** 把路径复制到剪贴板（WebView2 里页面脚本写剪贴板不稳，走后端）。 */
async function copyPath(kind: string, path: string) {
  if (!path) return
  try {
    await invoke('write_clipboard_text', { text: path })
    copied.value = kind
    window.setTimeout(() => (copied.value = ''), 2000)
  } catch {
    copied.value = ''
  }
}

/** 随包文本的弹窗挂在根组件上，这里只管喊开。 */
const legal = useLegal()

const aboutUpdateHint = computed(() => {
  switch (phase.value) {
    case 'checking': return '正在检查…'
    case 'available': return `发现新版本 v${latestVersion.value}`
    case 'latest': return '已是最新版本'
    case 'downloading': return `正在下载 v${latestVersion.value}`
    case 'ready': return '更新已就绪，重启即可安装'
    case 'error': return error.value ?? '检查失败'
    default: return '从 GitHub Releases 获取最新版本'
  }
})

watch(
  () => props.section,
  section => {
    if (section === 'updates') void loadReleases()
    if (section === 'general') void loadWorkspaceSettings()
    if (section === 'engine') void loadEngineSettings()
    if (section === 'keys') void loadIntegrations()
    if (section === 'about') void loadAboutInfo()
  },
  { immediate: true },
)
</script>

<template>
  <div class="settings">
    <div class="content">
      <h2>{{ titles[props.section] ?? '设置' }}</h2>

      <!-- 更新：顶部状态卡 + 下方 GitHub 更新日志（同一栅格宽度） -->
      <template v-if="props.section === 'updates'">
        <section class="update-card">
          <div class="status-row">
            <div class="status-icon" :class="phase">
              <Icon :name="statusIcon" :size="20" />
            </div>
            <div class="status-copy">
              <div class="status-title">{{ statusTitle }}</div>
              <div class="status-hint" :class="{ wrap: phase === 'error' }">{{ statusHint }}</div>
            </div>
            <div class="status-actions">
              <button class="btn primary" :disabled="primaryDisabled" @click="primaryAction">
                {{ primaryLabel }}
              </button>
            </div>
          </div>

          <div v-if="phase === 'downloading'" class="download-track">
            <span :style="{ width: (progress ?? 0) + '%' }" />
          </div>

          <div v-if="phase === 'available' && releaseNotes" class="available-notes">
            <div class="notes-label">新版本更新内容</div>
            <ReleaseNotes :body="releaseNotes" />
          </div>

          <!-- 失败时才展开：逐个源说清楚是网络不通，还是更新包还没发布 -->
          <div v-if="phase === 'error' && probes.length" class="probe-list">
            <div v-for="probe in probes" :key="probe.url" class="probe" :class="probe.state">
              <span class="probe-dot" />
              <span class="probe-name">{{ sourceName(probe.url) }}</span>
              <span class="probe-state">{{ probeStateText(probe.state) }}</span>
              <span v-if="probe.version" class="probe-extra">v{{ probe.version }}</span>
              <span v-if="probe.detail" class="probe-detail">{{ probe.detail }}</span>
            </div>
          </div>
          <button
            v-if="phase === 'error'"
            class="link-btn"
            :disabled="probing"
            @click="probeSources()"
          >
            {{ probing ? '正在检测更新源…' : '重新检测更新源' }}
          </button>
        </section>

        <section class="group update-auto">
          <div class="row-card" :class="{ off: !autoCheckUpdates }">
            <span class="row-icon"><Icon name="refresh" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">自动检查更新</span>
              <span class="row-desc">启动时以及每 4 小时检查一次 GitHub Releases</span>
            </span>
            <button
              class="switch"
              role="switch"
              :aria-checked="autoCheckUpdates"
              aria-label="自动检查更新"
              @click="setAutoCheckUpdates(!autoCheckUpdates)"
            >
              <span class="knob" />
            </button>
          </div>
        </section>

        <section class="changelog">
          <header class="section-head">
            <div>
              <h3>更新日志</h3>
              <p>发布在 GitHub Releases 上的版本记录，安装包也由 GitHub Actions 构建。</p>
            </div>
            <button class="btn ghost" :disabled="releasesLoading" @click="loadReleases(true)">
              <Icon name="refresh" :size="13" />
              {{ releasesLoading ? '刷新中…' : '刷新' }}
            </button>
          </header>

          <template v-if="releasesError">
            <p class="empty-row">
              {{ releasesError }}
              <button class="link-btn" @click="loadReleases(true)">重试</button>
            </p>
          </template>
          <template v-else-if="releasesLoading && !releases.length">
            <p class="empty-row">正在加载更新日志…</p>
          </template>
          <template v-else-if="!releases.length">
            <p class="empty-row">还没有发布记录。</p>
          </template>
          <template v-else>
            <article v-for="release in releases" :key="release.tag" class="release">
              <header class="release-head">
                <span class="release-version">{{ displayVersion(release.tag) }}</span>
                <span v-if="release.prerelease" class="pre-tag">预览版</span>
                <span class="release-date">{{ formatDate(release.published_at) }}</span>
              </header>
              <ReleaseNotes :body="release.body || '本次发布没有填写说明。'" />
            </article>
          </template>
          <p class="changelog-foot">只显示 Rust 版（rust-v*）的发布记录。</p>
        </section>
      </template>

      <template v-else-if="props.section === 'general'">
        <section class="group">
          <div class="group-head">
            <span class="group-title">默认工作区</span>
            <span class="group-note">启动引擎与新建会话时使用</span>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="folder" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">{{ defaultWorkspaceName }}</span>
              <span class="row-desc">{{ defaultWorkspace ?? '尚未选择目录' }}</span>
            </span>
            <div class="row-actions-inline">
              <button class="btn ghost" @click="pickDefaultWorkspace">浏览…</button>
              <button
                class="btn ghost"
                :disabled="!defaultWorkspace"
                @click="openDefaultWorkspace"
              >
                打开
              </button>
            </div>
          </div>

          <div v-if="workspacePaths.length" class="picker">
            <span class="picker-label">已登记的工作区</span>
            <div class="chips">
              <button
                v-for="path in workspacePaths"
                :key="path"
                class="chip"
                :class="{ active: path === defaultWorkspace }"
                :title="path"
                @click="setDefaultWorkspace(path)"
              >
                {{ basename(path) }}
              </button>
            </div>
          </div>

          <p class="hint">
            默认工作区会在启动 OpenCode 引擎时作为工作目录；切换后请到「引擎」重新连接。
          </p>
        </section>

        <GlobalSettings />
      </template>

      <template v-else-if="props.section === 'engine'">
        <section class="group">
          <div class="group-head">
            <span class="group-title">引擎状态</span>
            <span class="group-note">{{ engineStatusText }}</span>
          </div>

          <div class="row-card" :class="{ off: !engineStatus?.running }">
            <span class="row-icon"><Icon name="spark" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">OpenCode 引擎</span>
              <span class="row-desc">
                {{ engineStatus?.workspace ?? '尚未连接' }}
              </span>
            </span>
            <button class="btn ghost" :disabled="engineBusy" @click="restartEngine">
              {{ engineBusy ? '连接中…' : '重新连接' }}
            </button>
          </div>

          <p v-if="engineError" class="hint error">{{ engineError }}</p>
        </section>

        <section class="group">
          <div class="group-head">
            <span class="group-title">OpenCode CLI 路径</span>
          </div>

          <label class="field">
            <span>可执行文件</span>
            <input
              v-model="cliPath"
              type="text"
              placeholder="留空则使用随包内嵌或 PATH 中的 opencode"
              spellcheck="false"
            />
          </label>

          <div class="actions">
            <button class="btn primary" @click="saveCliPath">保存</button>
            <span v-if="cliPathState === 'saved'" class="hint ok">已保存</span>
            <span v-else-if="cliPathState === 'error'" class="hint error">保存失败，请重试</span>
            <span v-else class="hint">改动后需要「重新连接」引擎才会生效。</span>
          </div>
        </section>
      </template>

      <template v-else-if="props.section === 'appearance'">
        <section class="group">
          <div class="group-head">
            <span class="group-title">主题</span>
            <span class="group-note">当前：{{ label }}</span>
          </div>

          <div class="theme-grid" role="radiogroup" aria-label="主题模式">
            <button
              v-for="opt in themeOptions"
              :key="opt.value"
              class="theme-card"
              :class="{ active: mode === opt.value }"
              role="radio"
              :aria-checked="mode === opt.value"
              :tabindex="mode === opt.value ? 0 : -1"
              @click="setTheme(opt.value)"
              @keydown="onThemeKeydown"
            >
              <span
                v-if="opt.value === 'system'"
                class="preview is-system"
                aria-hidden="true"
              >
                <span class="pv-system-badge"><Icon name="monitor" :size="18" /></span>
              </span>
              <span v-else class="preview" :class="`is-${opt.value}`" aria-hidden="true">
                <span class="pv-rail" />
                <span class="pv-main">
                  <span class="pv-line pv-w1" />
                  <span class="pv-line pv-w2" />
                  <span class="pv-fish">><((((º></span>
                </span>
              </span>
              <span class="theme-meta">
                <Icon :name="opt.icon" :size="14" />
                <span class="theme-name">{{ opt.label }}</span>
                <Icon v-if="mode === opt.value" name="check" :size="14" class="theme-check" />
              </span>
            </button>
          </div>

          <p class="hint">
            跟随系统会随 Windows 的浅色 / 深色模式自动切换；手动选择后将固定主题，不再随系统变化。
          </p>
        </section>

        <section class="group">
          <div class="group-head">
            <span class="group-title">背景</span>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="monitor" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">背景材质</span>
              <span class="row-desc">Mica 按桌面取色，Acrylic 模糊更浓，None 为实色</span>
            </span>
            <SelectMenu
              v-model="windowMaterial"
              :options="materialOptions"
              label="背景材质"
              @change="(v) => setWindowMaterial(v as WindowMaterial)"
            />
          </div>

          <div class="row-card" :class="{ off: windowMaterial === 'none' }">
            <span class="row-icon"><Icon name="sun" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">背景不透明度</span>
              <span class="row-desc">
                {{ windowMaterial === 'none' ? 'None 为纯实色，无可调不透明度' : materialDesc }}
              </span>
            </span>
            <span class="opacity-value">{{ windowLevel }}%</span>
            <input
              type="range"
              class="slider"
              :min="MIN_WINDOW_LEVEL"
              :max="MAX_WINDOW_LEVEL"
              :disabled="windowMaterial === 'none'"
              :value="windowLevel"
              aria-label="背景不透明度"
              @input="setWindowLevel(Number(($event.target as HTMLInputElement).value))"
            />
          </div>

          <div class="row-card" :class="{ off: !backdrop }">
            <span class="row-icon"><Icon name="fish" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">游鱼背景</span>
              <span class="row-desc">原版的 ASCII 鱼群彩蛋，会缓缓游过界面底部</span>
            </span>
            <button
              class="switch"
              role="switch"
              :aria-checked="backdrop"
              aria-label="游鱼背景"
              @click="setBackdrop(!backdrop)"
            >
              <span class="knob" />
            </button>
          </div>

          <p class="hint">
            材质决定雾化方式，不透明度控制底色厚薄；选 None 时使用实色主题，游鱼背景与二者独立。
          </p>
        </section>

        <div class="actions">
          <button class="reset-btn" @click="resetAppearance">恢复默认外观</button>
          <span class="hint">外观偏好保存在本机，重启后仍然生效。</span>
        </div>
      </template>

      <template v-else-if="props.section === 'keys'">
        <section class="group">
          <div class="group-head">
            <span class="group-title">服务密钥</span>
            <span class="group-note">
              {{ connectedCount ? `已接 ${connectedCount} 家` : '密钥由引擎保管，本地不留副本' }}
            </span>
          </div>

          <p class="hint">
            给模型服务商填 API Key。密钥提交后由引擎收进自己的凭据库，WanCode 不保存副本。
          </p>

          <div class="keys-toolbar">
            <input
              v-model="keyQuery"
              class="field-input"
              type="search"
              placeholder="搜索服务商"
              aria-label="搜索服务商"
            />
            <button class="btn ghost" :disabled="keysLoading" @click="loadIntegrations()">
              <Icon name="refresh" :size="13" />
              {{ keysLoading ? '读取中…' : '刷新' }}
            </button>
          </div>

          <p v-if="keysError" class="hint error">{{ keysError }}</p>
          <p v-else-if="keysLoading && !keyRows.length" class="hint">正在读取服务商列表…</p>
          <p v-else-if="!keyRows.length" class="hint">
            {{ keyQuery ? '没有匹配的服务商。' : '引擎没有返回可用密钥的服务商。' }}
          </p>

          <div v-else class="key-list">
            <div v-for="item in keyRows" :key="item.id" class="row-card key-row">
              <span class="row-icon"><Icon name="key-round" :size="16" /></span>
              <span class="row-text">
                <span class="row-title">
                  {{ item.name }}
                  <span v-if="isConnected(item)" class="key-badge">
                    <Icon name="check" :size="11" />
                    已连接
                  </span>
                </span>
                <span class="row-desc">{{ item.id }}</span>
              </span>
              <span class="key-form">
                <input
                  v-model="keyDrafts[item.id]"
                  class="field-input"
                  type="password"
                  :placeholder="isConnected(item) ? '换成新密钥' : '粘贴 API Key'"
                  :disabled="keysBusy === item.id"
                  spellcheck="false"
                  @keyup.enter="submitKey(item)"
                />
                <button
                  class="btn primary"
                  :disabled="keysBusy === item.id || !(keyDrafts[item.id] ?? '').trim()"
                  @click="submitKey(item)"
                >
                  <Icon v-if="keysBusy === item.id" name="loader" :size="12" />
                  {{ keysBusy === item.id ? '提交中' : '连接' }}
                </button>
              </span>
            </div>
          </div>
        </section>
      </template>

      <template v-else-if="props.section === 'about'">
        <section class="group">
          <div class="about-head">
            <img class="about-logo" src="/logo.png" alt="WanCode" />
            <div class="about-meta">
              <div class="about-name">WanCode</div>
              <div class="about-version">
                版本 v{{ currentVersion || '1.0.0' }} · Rust + Tauri 2 + Vue 3
              </div>
            </div>
          </div>
          <p class="hint">
            本地 AI 编码助手：OpenCode 作为推理引擎运行在本地，Tauri 负责桌面外壳与自动更新。
          </p>
        </section>

        <!-- 运行环境：引擎版本、桌面运行时、数据落在哪儿 -->
        <section class="group">
          <div class="group-head">
            <span class="group-title">运行环境</span>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="spark" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">引擎版本</span>
              <span class="row-desc">
                {{
                  engineVersion
                    ? `OpenCode ${engineVersion}`
                    : aboutFailed
                      ? '读取失败'
                      : '引擎未运行'
                }}
              </span>
            </span>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="monitor" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">桌面运行时</span>
              <span class="row-desc">{{ runtimeLabel }}</span>
            </span>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="folder" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">会话数据目录</span>
              <span class="row-desc path">
                {{
                  aboutFailed
                    ? '读取失败'
                    : dataDir || '共用引擎模式：数据由你自己的 opencode 管理'
                }}
              </span>
            </span>
            <button
              v-if="dataDir"
              class="btn ghost"
              @click="copyPath('data', dataDir)"
            >
              {{ copied === 'data' ? '已复制' : '复制' }}
            </button>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="settings" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">设置目录</span>
              <span class="row-desc path">
                {{ aboutFailed ? '读取失败' : settingsDir || '—' }}
              </span>
            </span>
            <button
              v-if="settingsDir"
              class="btn ghost"
              @click="copyPath('settings', settingsDir)"
            >
              {{ copied === 'settings' ? '已复制' : '复制' }}
            </button>
          </div>

          <!-- 读不出来就说读不出来，别拿「共用引擎模式」糊弄用户 -->
          <div v-if="aboutFailed" class="row-card">
            <span class="row-icon"><Icon name="refresh" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">读取失败</span>
              <span class="row-desc">没能从后端拿到运行环境信息，再试一次。</span>
            </span>
            <button class="btn ghost" @click="loadAboutInfo">重新读取</button>
          </div>

          <p v-if="!aboutFailed" class="hint">
            <template v-if="dataDir">
              会话与凭据写在引擎数据目录里，WanCode 自己的设置写在设置目录的 settings.json。
            </template>
            <template v-else>
              共用引擎模式：WanCode 只读不写你自己的 opencode 配置，不接管会话数据。
            </template>
          </p>
        </section>

        <!-- 许可与声明 -->
        <section class="group">
          <div class="group-head">
            <span class="group-title">许可与声明</span>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="file" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">第三方声明</span>
              <span class="row-desc">本应用用到的开源组件与授权说明</span>
            </span>
            <button class="btn ghost" @click="legal.open('notice')">查看</button>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="file" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">OpenCode 许可证</span>
              <span class="row-desc">推理引擎基于 OpenCode（MIT 许可）构建</span>
            </span>
            <button class="btn ghost" @click="legal.open('license')">查看</button>
          </div>
        </section>

        <section class="group">
          <div class="group-head">
            <span class="group-title">更多</span>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="external-link" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">项目主页</span>
              <span class="row-desc">github.com/li1023qwq/WanCode</span>
            </span>
            <button class="btn ghost" @click="openRepo">打开</button>
          </div>

          <div class="row-card">
            <span class="row-icon"><Icon name="refresh" :size="16" /></span>
            <span class="row-text">
              <span class="row-title">检查更新</span>
              <span class="row-desc">{{ aboutUpdateHint }}</span>
            </span>
            <button
              class="btn ghost"
              :disabled="phase === 'checking'"
              @click="checkForUpdates()"
            >
              {{ phase === 'checking' ? '检查中…' : '检查' }}
            </button>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
.settings {
  flex: 1;
  min-height: 0;
  display: flex;
  /* 设置页所有内容都收进这一列宽，标题、卡片、按钮组对齐同一条线 */
  --settings-col: 760px;
}
.content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 2px 4px 24px 0;
}
/* 每个直接子块都占满这一列：宽度统一，居中落在列上 */
.content > * {
  width: 100%;
  max-width: var(--settings-col);
}
.content h2 {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-1);
  margin-bottom: 4px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
}
.field input {
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-1);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  transition: border-color 120ms ease;
}
.field input:focus { border-color: var(--accent); }
.empty, .hint {
  font-size: 13px;
  color: var(--text-3);
}

/* ---------- 外观分组 ---------- */
.group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.group + .group {
  margin-top: 10px;
  padding-top: 22px;
  border-top: 1px solid var(--stroke);
}
.group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.group-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.group-note {
  font-size: 12px;
  color: var(--text-3);
}

/* 主题三选一 */
.theme-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.theme-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--stroke);
  border-radius: 12px;
  background: var(--card);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease;
}
.theme-card:hover { border-color: var(--stroke-strong); }
.theme-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.theme-card.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent), 0 6px 16px rgba(0, 0, 0, 0.08);
}
.theme-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 1px 4px 3px;
  font-size: 12.5px;
  color: var(--text-2);
}
.theme-card.active .theme-meta {
  color: var(--text-1);
  font-weight: 600;
}
.theme-name { flex: 1; }
.theme-check { color: var(--accent); }

/* 卡片里的小窗口预览：颜色写死，才能同时展示另一套主题 */
.preview {
  display: flex;
  height: 84px;
  border-radius: 8px;
  border: 1px solid rgba(0, 0, 0, 0.1);
  overflow: hidden;
  background: var(--pv-main-bg);
}
.preview.is-light {
  --pv-rail-bg: #ececea;
  --pv-main-bg: #fbfbfa;
  --pv-line: #d8d8d5;
  --pv-text: #2b6fe0;
}
.preview.is-dark {
  --pv-rail-bg: #171719;
  --pv-main-bg: #1b1b1d;
  --pv-line: #3a3a40;
  --pv-text: #6ba8ff;
}
.preview.is-system {
  display: grid;
  place-items: center;
  background: linear-gradient(90deg, #fbfbfa 0 50%, #1b1b1d 50% 100%);
}
.pv-system-badge {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: #2b6fe0;
  color: #fff;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.18);
}
.pv-rail {
  width: 17%;
  height: 100%;
  background: var(--pv-rail-bg);
  border-right: 1px solid rgba(0, 0, 0, 0.08);
}
.pv-main {
  flex: 1;
  min-width: 0;
  margin: 8px 8px 8px 6px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  border-radius: 5px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  background: var(--pv-main-bg);
  overflow: hidden;
}
.pv-line {
  height: 4px;
  border-radius: 2px;
  background: var(--pv-line);
}
.pv-w1 { width: 64%; }
.pv-w2 { width: 40%; }
.pv-fish {
  margin-top: 2px;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  color: var(--pv-text);
}

/* 游鱼背景开关 */
.row-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  background: var(--card);
}
.row-icon {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  transition: color 120ms ease, background 120ms ease;
}
.row-card.off .row-icon {
  background: var(--inset);
  color: var(--text-3);
}
.row-text {
  flex: 1;
  min-width: 0;
}
.row-title {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.row-desc {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-3);
}
/* 路径要能折行：Windows 的目录名经常比一行长 */
.row-desc.path {
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.6;
  word-break: break-all;
}

/* 背景不透明度拉杆 + 数值 */
.opacity-value {
  flex-shrink: 0;
  min-width: 38px;
  text-align: right;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
}
.slider {
  flex-shrink: 0;
  width: 120px;
  height: 4px;
  margin: 0;
  border-radius: 999px;
  background: var(--stroke-strong);
  appearance: none;
  cursor: var(--cursor-pointer);
}
.slider::-webkit-slider-thumb {
  width: 16px;
  height: 16px;
  border: none;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  appearance: none;
}
.slider::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border: none;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
}
.slider:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.slider:disabled {
  cursor: var(--cursor-not-allowed);
  opacity: 0.45;
}

.switch {
  position: relative;
  width: 38px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--stroke-strong);
  transition: background 140ms ease;
}
.switch[aria-checked='true'] { background: var(--accent); }
.switch:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 140ms ease;
}
.switch[aria-checked='true'] .knob { transform: translateX(16px); }

.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 4px;
}
.reset-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-2);
  font-size: 12px;
  transition: color 120ms ease, border-color 120ms ease, background 120ms ease;
}
.reset-btn:hover {
  color: var(--text-1);
  border-color: var(--stroke-strong);
  background: var(--inset);
}
.reset-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* 行内操作按钮组 */
.row-actions-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* 工作区选择 */
.picker {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.picker-label {
  font-size: 12px;
  color: var(--text-3);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.chip {
  height: 28px;
  max-width: 220px;
  padding: 0 12px;
  border: 1px solid var(--stroke);
  border-radius: 100px;
  background: var(--card);
  color: var(--text-2);
  font-family: inherit;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: default;
  transition: color 120ms ease, border-color 120ms ease, background 120ms ease;
}
.chip:hover { color: var(--text-1); border-color: var(--stroke-strong); }
.chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.hint.ok { color: var(--success); }
.hint.error { color: var(--danger); }

/* ---------- 服务密钥 ---------- */
/* 独立输入框（不在 .field 里）：搜索框与密钥框共用 */
.field-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  user-select: text;
  outline: none;
  transition: border-color 120ms ease;
}
.field-input:focus { border-color: var(--accent); }
.field-input:disabled { opacity: 0.55; }

.keys-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.keys-toolbar .field-input { flex: 1; }

.key-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.key-row {
  flex-wrap: wrap;
}
.key-row .row-text { flex: 1; min-width: 140px; }
.key-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--success) 14%, transparent);
  font-size: 10.5px;
  font-weight: 600;
  color: var(--success);
  vertical-align: 1px;
}
.key-form {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.key-form .field-input { width: 180px; }

/* 关于 */
.about-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.about-logo {
  width: 52px;
  height: 52px;
  border-radius: 14px;
  object-fit: cover;
  border: 1px solid var(--stroke);
}
.about-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-1);
}
.about-version {
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-3);
}

/* ---------- 更新状态卡 ---------- */
/* 状态卡、自动检查、更新日志都是 .content 的直接子块，列宽由 .content > * 统一收口 */
.update-card,
.update-auto,
.changelog {
  width: 100%;
}
.update-card {
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  background: var(--card);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.status-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}
.status-icon {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  background: var(--inset);
  color: var(--text-2);
}
.status-icon.available { background: var(--accent-soft); color: var(--accent); }
.status-icon.latest, .status-icon.ready {
  background: color-mix(in srgb, var(--success) 12%, transparent);
  color: var(--success);
}
.status-icon.error {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  color: var(--danger);
}
.status-icon.checking svg, .status-icon.downloading svg { animation: spin 1.1s linear infinite; }
.status-copy { flex: 1; min-width: 200px; }
.status-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-1);
}
.status-hint {
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 失败原因通常是一整句，别截断 */
.status-hint.wrap {
  white-space: normal;
  overflow: visible;
  line-height: 1.5;
}
.status-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  margin-left: auto;
}
.btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  font-family: inherit;
  font-size: 12.5px;
  cursor: default;
  transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.btn.primary {
  background: var(--accent);
  color: #fff;
}
.btn.primary:hover { filter: brightness(1.06); }
.btn.primary:disabled { opacity: 0.55; }
.btn.ghost {
  background: transparent;
  border-color: var(--stroke);
  color: var(--text-2);
}
.btn.ghost:hover { background: var(--inset); color: var(--text-1); }
.btn.ghost:disabled { opacity: 0.5; }
.btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.download-track {
  height: 4px;
  border-radius: 2px;
  background: var(--inset);
  overflow: hidden;
}
.download-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 160ms linear;
}
.available-notes {
  border-top: 1px solid var(--stroke);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}
.notes-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  letter-spacing: 0.02em;
}

/* ---------- 更新源诊断（收进状态卡内部） ---------- */
.probe-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.probe {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--inset);
}
.probe-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--text-3);
}
.probe.ok .probe-dot, .probe.up_to_date .probe-dot { background: var(--success); }
.probe.unreachable .probe-dot, .probe.error .probe-dot { background: var(--danger); }
.probe.no_manifest .probe-dot, .probe.target .probe-dot { background: var(--accent); }
.probe-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-1);
}
.probe-state {
  font-size: 12px;
  color: var(--text-2);
}
.probe-extra {
  font-size: 12px;
  color: var(--accent);
}
.probe-detail {
  flex-basis: 100%;
  font-size: 11.5px;
  color: var(--text-3);
  word-break: break-word;
}

/* ---------- 更新日志 ---------- */
.changelog {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 8px;
}
.update-auto {
  margin-top: 4px;
}
.section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.section-head h3 {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.section-head p {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--text-3);
}
.release {
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  background: var(--card);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.release-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.release-version {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.release-date {
  font-size: 11.5px;
  color: var(--text-3);
  margin-left: auto;
}
.pre-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
}
.empty-row {
  font-size: 12.5px;
  color: var(--text-3);
  display: flex;
  align-items: center;
  gap: 8px;
}
.changelog-foot {
  font-size: 11.5px;
  color: var(--text-3);
}
.link-btn {
  border: none;
  background: none;
  padding: 0;
  color: var(--accent);
  font-family: inherit;
  font-size: 12.5px;
  cursor: default;
}
@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 720px) {
  .theme-grid { grid-template-columns: 1fr; }
  .preview { height: 64px; }
  .status-actions { margin-left: 0; }
}
</style>