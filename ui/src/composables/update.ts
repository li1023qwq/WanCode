// 更新状态：设置页与左侧工具栏共享同一份检查/下载进度
//
// 更新源完全托管在 GitHub Releases：
//   Rust 侧 check_update 默认读取 releases/latest/download/latest.json（正式版通道）；
//   开启「接收预览版更新」后改读最新 rust-v* 发布（含预览版）的 latest.json。
//   下载 NSIS 安装包并校验签名，Windows 上启动安装器后应用自动退出。
//
// 官方源连不上时会自动退回到镜像源（两个地址都写在 tauri.conf.json 里）。
// 检查失败时用 Rust 侧的 probe_update_endpoints 逐个探测更新源，
// 把「网络不通 / 还没发布更新包」翻译成能看懂的中文。
import { computed, ref } from 'vue'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { getVersion } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { autoCheckUpdates, allowPrereleaseUpdates } from './settings'

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'latest'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error'

/** 单个更新源的探测结果（Rust 侧 probe_update_endpoints 返回） */
export interface UpdateEndpointProbe {
  /** 更新清单地址 */
  url: string
  /** ok / up_to_date / no_manifest / unreachable / signature / target / error */
  state: string
  /** 源上的版本号 */
  version: string | null
  /** 中文原因 */
  detail: string | null
  /** 底层原始报错，排障时用 */
  raw: string | null
}

/** Rust 侧 check_update 返回的更新信息 */
interface UpdateInfo {
  version: string
  currentVersion: string
  date: string | null
  body: string | null
}

/** 下载进度事件（Rust 侧 UpdateDownloadEvent 的序列化结果） */
type UpdateDownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' }

/** 探测状态的中文说明 */
export const PROBE_STATE_TEXT: Record<string, string> = {
  ok: '可用（有新版本）',
  up_to_date: '可用（已是最新）',
  no_manifest: '可以访问，但还没有发布更新包',
  unreachable: '无法连接',
  signature: '签名校验失败',
  target: '没有匹配当前系统的安装包',
  error: '出错了',
}

const phase = ref<UpdatePhase>('idle')
/**
 * Windows 上安装器启动成功后进程会直接退出（tauri-plugin-updater 里是 process::exit(0)），
 * 所以「已就绪」在 Windows 上其实是「正在安装」；其它平台才是「等用户手动重启」。
 */
const isWindows = /windows/i.test(navigator.userAgent ?? '')
const currentVersion = ref('')
const latestVersion = ref<string | null>(null)
const releaseDate = ref<string | null>(null)
const releaseNotes = ref('')
const error = ref<string | null>(null)
const errorStage = ref<'check' | 'download' | null>(null)
const checkedAt = ref<number | null>(null)
const downloadedBytes = ref(0)
const totalBytes = ref<number | null>(null)
const probes = ref<UpdateEndpointProbe[]>([])
const probing = ref(false)

const progress = computed(() => {
  if (phase.value !== 'downloading') return null
  if (!totalBytes.value) return null
  return Math.min(100, Math.round((downloadedBytes.value / totalBytes.value) * 100))
})

/** 有可安装的新版本（含正在下载、等待重启）时，工具栏显示更新入口 */
const hasUpdate = computed(
  () => phase.value === 'available' || phase.value === 'downloading' || phase.value === 'ready',
)

let pending: UpdateInfo | null = null
let initialized = false
let checking = false

function messageOf(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  return '未知错误'
}

/** 更新源的中文名字 */
export function sourceName(url: string): string {
  if (url.includes('gh-proxy.com')) return 'gh-proxy 镜像'
  if (url.includes('github.com')) return 'GitHub 官方'
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function resetRelease() {
  pending = null
  latestVersion.value = null
  releaseDate.value = null
  releaseNotes.value = ''
}

/** 逐个探测更新源，返回每个源的可达性 */
export async function probeSources(): Promise<UpdateEndpointProbe[]> {
  if (!isTauri()) return []
  probing.value = true
  try {
    const list = await invoke<UpdateEndpointProbe[]>('probe_update_endpoints', {
      allowPrerelease: allowPrereleaseUpdates.value,
    })
    probes.value = Array.isArray(list) ? list : []
  } catch {
    probes.value = []
  } finally {
    probing.value = false
  }
  return probes.value
}

/** 把「检查更新失败」翻译成能看懂的中文 */
function explainFailure(raw: string, list: UpdateEndpointProbe[]): string {
  if (!list.length) return raw

  const unreachable = list.filter(p => p.state === 'unreachable')
  const noManifest = list.filter(p => p.state === 'no_manifest')
  const signature = list.find(p => p.state === 'signature')
  const target = list.find(p => p.state === 'target')

  if (signature) {
    return `更新包签名校验失败：${signature.detail ?? '签名与发布密钥不匹配'}。请重新安装最新版本，或联系开发者。`
  }
  if (target) {
    return `更新清单里没有当前系统的安装包：${target.detail ?? '缺少 Windows x64 的安装包'}。`
  }
  if (unreachable.length === list.length) {
    const names = unreachable.map(p => `${sourceName(p.url)}（${p.detail ?? '网络不可达'}）`).join('、')
    return `连不上更新服务器：${names}。请检查网络或代理设置后重试。`
  }
  if (noManifest.length === list.length) {
    return '更新源可以访问，但 GitHub Releases 上还没有发布更新包（latest.json 尚未上传），暂时无法检查更新。'
  }
  // 一部分源通、一部分不通：把每个源的状态各说一句，比丢一串英文报错有用
  const summary = list
    .map(p => `${sourceName(p.url)}：${PROBE_STATE_TEXT[p.state] ?? p.state}`)
    .join('；')
  return `检查更新失败（${summary}）。`
}

/** 把「下载失败」翻译成能看懂的中文 */
function explainDownloadError(raw: string): string {
  const text = raw.toLowerCase()
  if (text.includes('signature') || text.includes('minisign')) {
    return '下载完成但签名校验失败，安装包可能已损坏，请重新检查更新后再试。'
  }
  if (text.includes('403') || text.includes('404') || text.includes('not found')) {
    return '下载链接已经失效，请重新检查更新后再试。'
  }
  if (text.includes('timeout') || text.includes('timed out')) {
    return '下载超时，网络不太稳定，请重试。'
  }
  return `下载失败：${raw}`
}

/** 检查更新；silent 用于启动时的自动检查（失败不打断用户） */
async function checkForUpdates(silent = false) {
  if (checking || phase.value === 'downloading') return
  if (!isTauri()) {
    if (!silent) {
      error.value = '更新检查仅在桌面应用中可用'
      errorStage.value = 'check'
      phase.value = 'error'
    }
    return
  }

  checking = true
  phase.value = 'checking'
  error.value = null
  errorStage.value = null
  try {
    // 由 Rust 侧按「接收预览版」设置选择更新通道：
    // 关闭时只认 GitHub 的正式版清单，开启时允许预览版发布。
    const update = await invoke<UpdateInfo | null>('check_update', {
      allowPrerelease: allowPrereleaseUpdates.value,
    })
    checkedAt.value = Date.now()
    probes.value = []
    if (update) {
      pending = update
      latestVersion.value = update.version
      releaseDate.value = update.date ?? null
      releaseNotes.value = update.body ?? ''
      phase.value = 'available'
    } else {
      resetRelease()
      phase.value = 'latest'
    }
  } catch (e) {
    checkedAt.value = Date.now()
    const raw = messageOf(e)
    if (silent) {
      phase.value = 'idle'
      return
    }
    // 说清楚到底是哪一环出了问题，而不是把英文报错丢给用户
    const list = await probeSources()
    error.value = explainFailure(raw, list)
    errorStage.value = 'check'
    phase.value = 'error'
  } finally {
    checking = false
  }
}

/** 下载并安装新版本；Windows 会启动安装器并退出，其他平台等待重启 */
async function downloadAndInstall() {
  if (phase.value === 'downloading') return
  if (!pending) {
    await checkForUpdates()
    if (!pending) return
  }

  phase.value = 'downloading'
  error.value = null
  errorStage.value = null
  downloadedBytes.value = 0
  totalBytes.value = null
  try {
    const onEvent = new Channel<UpdateDownloadEvent>()
    onEvent.onmessage = event => {
      switch (event.event) {
        case 'Started':
          totalBytes.value = event.data.contentLength ?? null
          break
        case 'Progress':
          downloadedBytes.value += event.data.chunkLength
          break
        case 'Finished':
          // Windows 上下载完就轮到安装器接管，应用随即退出，
          // 这里先把界面切过去，免得用户以为卡在 100%。
          if (isWindows) phase.value = 'ready'
          break
      }
    }
    await invoke('download_and_install_update', { onEvent })
    phase.value = 'ready'
  } catch (e) {
    error.value = explainDownloadError(messageOf(e))
    errorStage.value = 'download'
    phase.value = 'error'
  }
}

/** 重启应用完成安装 */
async function restartToUpdate() {
  await relaunch()
}

/** 应用启动时调用一次：读取当前版本并静默检查更新 */
function initUpdateChecker() {
  if (initialized) return
  initialized = true

  if (isTauri()) {
    void getVersion()
      .then(v => (currentVersion.value = v))
      .catch(() => {})
  }

  // 稍等启动流程结束再联网，避免与引擎启动争抢网络
  if (autoCheckUpdates.value) {
    window.setTimeout(() => void checkForUpdates(true), 1500)
  }
  window.setInterval(() => {
    if (!autoCheckUpdates.value) return
    if (phase.value === 'idle' || phase.value === 'latest') void checkForUpdates(true)
  }, 4 * 60 * 60 * 1000)
}

export function useUpdate() {
  return {
    phase,
    currentVersion,
    latestVersion,
    releaseDate,
    releaseNotes,
    error,
    errorStage,
    checkedAt,
    progress,
    downloadedBytes,
    totalBytes,
    hasUpdate,
    probes,
    probing,
    isWindows,
    checkForUpdates,
    probeSources,
    downloadAndInstall,
    restartToUpdate,
    initUpdateChecker,
  }
}
