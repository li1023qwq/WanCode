// 引擎的全局配置：默认模型、全局权限预设、回答语言。
//
// 引擎只提供只读的配置接口，这三项只能落到它自己那份隔离目录里的两个文件：
//   <engine home>/config/opencode/opencode.json —— model / permissions
//   <engine home>/config/opencode/AGENTS.md     —— 中文回复约定（托管块）
// 引擎会监听这两个文件，所以改完即时生效，不用重启。
//
// 共用引擎模式（WANCODE_ENGINE_SHARED）下 WanCode 不碰这些文件，
// 后端会把 writable 置成 false，界面只读。
import { invoke } from '@tauri-apps/api/core'
import { ref, readonly } from 'vue'
import { friendlyError } from './errors'

/** 一条权限规则（与引擎同形：action / resource / effect）。 */
export interface PermissionRule {
  action: string
  resource: string
  effect: string
}

/** 引擎全局配置的读回结果。 */
export interface EngineConfig {
  /** 共用引擎模式下不可写：配置归用户自己的 opencode 管。 */
  writable: boolean
  /** 默认模型：`provider/model`；null = 交给引擎自己挑。 */
  model: string | null
  /** 配置文件里的规则原文。 */
  permissions: PermissionRule[]
  /** 命中的预设 key；`custom` = 配置文件里是自定义规则。 */
  preset: string
  /** 是否开启中文回复。 */
  languageOn: boolean
  /** 配置文件损坏：只能用户自己修，WanCode 不覆盖它。 */
  broken: boolean
  /** 配置文件所在目录。 */
  dir: string
}

/** 全局权限预设：顺序即优先级。 */
export const GLOBAL_PRESETS: { key: string; label: string }[] = [
  { key: 'follow', label: '跟随默认（不额外拦截）' },
  { key: 'shell', label: '执行命令前先问我' },
  { key: 'write', label: '改文件和执行命令都先问我' },
]

/** 要改的字段：没给的字段保持原样。 */
export interface EngineConfigPatch {
  /** `provider/model`；空串 = 改回自动选择。 */
  model?: string
  /** 预设 key。 */
  preset?: string
  /** 是否开启中文回复。 */
  language?: boolean
}

const config = ref<EngineConfig | null>(null)
const loading = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)

/** 读引擎的全局配置。 */
export async function loadEngineConfig(force = false): Promise<EngineConfig | null> {
  if (loading.value) return config.value
  if (config.value && !force) return config.value
  loading.value = true
  error.value = null
  try {
    config.value = await invoke<EngineConfig>('read_engine_config')
  } catch (e) {
    error.value = friendlyError(e, '读取全局配置失败')
  } finally {
    loading.value = false
  }
  return config.value
}

/**
 * 改全局配置：只把要改的字段交给后端，其余原样不动。
 *
 * 后端是「按字段覆盖」的语义，所以漏传一个字段就等于保持原样 ——
 * 这里必须只传真正改了的键。
 */
export async function patchEngineConfig(patch: EngineConfigPatch): Promise<boolean> {
  const payload: Record<string, unknown> = {}
  if (patch.model !== undefined) payload.model = patch.model
  if (patch.preset !== undefined) payload.preset = patch.preset
  if (patch.language !== undefined) payload.language = patch.language

  saving.value = true
  error.value = null
  try {
    config.value = await invoke<EngineConfig>('write_engine_config', payload)
    return true
  } catch (e) {
    error.value = friendlyError(e, '保存全局配置失败')
    return false
  } finally {
    saving.value = false
  }
}

export function useEngineConfig() {
  return {
    config: readonly(config),
    loading: readonly(loading),
    saving: readonly(saving),
    error: readonly(error),
    loadEngineConfig,
    patchEngineConfig,
  }
}
