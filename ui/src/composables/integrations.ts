// 集成（模型服务商）的密钥管理。
//
// 引擎把每个服务商的接入方式列出来（key / oauth / env / command …），
// 这版只做最常用的一种：用 API Key 接上去。
// 引擎把密钥收进自己的凭据库，界面这边不留密钥副本。
import { invoke } from '@tauri-apps/api/core'
import { ref, readonly } from 'vue'
import { friendlyError } from './errors'

/** 一个接入方式。 */
export interface IntegrationMethod {
  /** key | oauth | env | command | external */
  type: string
  id?: string
  label?: string
  /** command 方式要执行的命令 */
  command?: string
  /** env 方式要读的环境变量名 */
  names?: string[]
}

/** 一个已有的连接（填好的凭据或环境变量）。 */
export interface ConnectionInfo {
  /** credential | env */
  type: string
  id?: string
  name?: string
  label?: string
  /** 凭据的接入方式 */
  method?: string
}

/** 一个服务商。 */
export interface IntegrationInfo {
  id: string
  name: string
  methods: IntegrationMethod[]
  connections: ConnectionInfo[]
}

const integrations = ref<IntegrationInfo[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
/** 正在提交密钥的服务商 id：只让一个输入框转圈。 */
const busy = ref<string | null>(null)

/** 只留能用密钥接的：其余接入方式这版还没做界面。 */
export function keyIntegrations(): IntegrationInfo[] {
  return integrations.value.filter((item) => item.methods.some((m) => m.type === 'key'))
}

/** 这个服务商是不是已经接过密钥了。 */
export function isConnected(item: IntegrationInfo): boolean {
  return item.connections.length > 0
}

/** 读一次集成列表。引擎没起来时不报错，界面显示空态即可。 */
export async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    integrations.value = await invoke<IntegrationInfo[]>('list_integrations')
  } catch (e) {
    error.value = friendlyError(e)
    integrations.value = []
  } finally {
    loading.value = false
  }
}

/**
 * 用密钥接上一个服务商。
 *
 * 引擎收下密钥后自己存起来：这里提交完就把输入框清空，不留副本。
 */
export async function connectKey(id: string, key: string): Promise<boolean> {
  const trimmed = key.trim()
  if (!trimmed) {
    error.value = '请填写 API Key'
    return false
  }
  busy.value = id
  error.value = null
  try {
    await invoke('connect_integration_key', { integrationId: id, key: trimmed })
    // 重读一遍：连接状态要按引擎给的来，不能自己猜
    await load()
    return true
  } catch (e) {
    error.value = friendlyError(e)
    return false
  } finally {
    busy.value = null
  }
}

export function useIntegrations() {
  return {
    integrations: readonly(integrations),
    loading: readonly(loading),
    error: readonly(error),
    busy: readonly(busy),
    keyIntegrations,
    isConnected,
    load,
    connectKey,
  }
}
