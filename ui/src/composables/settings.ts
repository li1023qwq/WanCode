// 应用设置读写。
//
// Rust 侧的 save_settings 是「整体覆盖」：传进去什么就存什么。
// 所以每次保存前都重新读一次服务端最新值，只改要改的字段，
// 避免把工作区列表这类在别处同时被修改的字段写回旧值。
import { ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { friendlyError } from './errors'

export interface AppSettings {
  theme: 'system' | 'light' | 'dark'
  opencode_cli_path: string | null
  default_workspace: string | null
  workspaces: string[]
  workspace_names: Record<string, string>
  pinned_workspaces: string[]
}

const settings = ref<AppSettings | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

export async function loadSettings(force = false): Promise<AppSettings | null> {
  if (loading.value) return settings.value
  if (settings.value && !force) return settings.value
  loading.value = true
  error.value = null
  try {
    settings.value = await invoke<AppSettings>('get_settings')
  } catch (e) {
    error.value = friendlyError(e, '读取设置失败')
  } finally {
    loading.value = false
  }
  return settings.value
}

/** 合并式保存：只覆盖 patch 里给出的字段，其余保持服务端最新值。 */
export async function patchSettings(patch: Partial<AppSettings>): Promise<boolean> {
  try {
    const current = await invoke<AppSettings>('get_settings')
    const next = { ...current, ...patch }
    await invoke('save_settings', { settings: next })
    settings.value = next
    error.value = null
    return true
  } catch (e) {
    error.value = friendlyError(e, '保存设置失败')
    return false
  }
}

/** 自动检查更新只存在本机（与主题偏好一致，不进 Rust 配置）。 */
const AUTO_UPDATE_KEY = 'wancode.autoUpdate'

export const autoCheckUpdates = ref(localStorage.getItem(AUTO_UPDATE_KEY) !== '0')

export function setAutoCheckUpdates(next: boolean) {
  autoCheckUpdates.value = next
  localStorage.setItem(AUTO_UPDATE_KEY, next ? '1' : '0')
}

/** 接收预览版（预发布）更新，只存在本机。默认关闭：只更新到正式版。 */
const PRERELEASE_KEY = 'wancode.allowPrerelease'

export const allowPrereleaseUpdates = ref(localStorage.getItem(PRERELEASE_KEY) === '1')

export function setAllowPrereleaseUpdates(next: boolean) {
  allowPrereleaseUpdates.value = next
  localStorage.setItem(PRERELEASE_KEY, next ? '1' : '0')
}

export function useSettings() {
  return {
    settings,
    loading,
    error,
    loadSettings,
    patchSettings,
    autoCheckUpdates,
    setAutoCheckUpdates,
    allowPrereleaseUpdates,
    setAllowPrereleaseUpdates,
  }
}
