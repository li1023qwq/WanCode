import { computed, ref } from "vue"
import { defineStore } from "pinia"
import { api } from "../api/client"
import type { IntegrationInfo, PermissionRule, WanCodeConfig } from "../api/types"

// 全局权限预设。action 名称按上游工具实测（shell / edit / read / webfetch …）。
export const PERMISSION_PRESETS: Record<string, { label: string; rules: PermissionRule[] }> = {
  follow: { label: "跟随默认（不额外拦截）", rules: [] },
  shell: { label: "执行命令前先问我", rules: [{ action: "shell", resource: "*", effect: "ask" }] },
  write: {
    label: "改文件和执行命令都先问我",
    rules: [
      { action: "edit", resource: "*", effect: "ask" },
      { action: "shell", resource: "*", effect: "ask" },
    ],
  },
}

function sameRules(a: PermissionRule[] | undefined, b: PermissionRule[]) {
  if (!a || a.length !== b.length) return false
  return a.every((rule, index) => rule.action === b[index].action && rule.effect === b[index].effect)
}

export const useSettingsStore = defineStore("settings", () => {
  const open = ref(false)
  const loading = ref(false)
  const writable = ref(false)
  const broken = ref(false)
  const config = ref<WanCodeConfig>({})
  const languageOn = ref(false)
  const integrations = ref<IntegrationInfo[]>([])
  const filter = ref("")
  const busy = ref(false)
  const notice = ref("")

  const keyIntegrations = computed(() => {
    const list = integrations.value.filter((item) => (item.methods ?? []).some((method) => method.type === "key"))
    const query = filter.value.trim().toLowerCase()
    const matched = query
      ? list.filter((item) => item.id.toLowerCase().includes(query) || item.name.toLowerCase().includes(query))
      : list
    return [...matched].sort((a, b) => Number(b.connections.length > 0) - Number(a.connections.length > 0))
  })

  const preset = computed(() => {
    const entry = Object.entries(PERMISSION_PRESETS).find(([, item]) => sameRules(config.value.permissions, item.rules))
    return entry?.[0] ?? "custom"
  })

  const modelValue = computed(() => config.value.model ?? "")

  // 只读本地配置，不拉服务商列表：应用启动时用它把「默认模型」接上。
  async function loadConfig() {
    const bridge = window.wancodeBridge
    if (!bridge) return
    try {
      const res = await bridge.readConfig()
      writable.value = Boolean(res?.writable)
      config.value = res?.config ?? {}
      languageOn.value = Boolean(res?.languageOn)
      broken.value = Boolean(res?.broken)
    } catch {
      // 读不到就按未配置处理
    }
  }

  async function load() {
    loading.value = true
    try {
      const bridge = window.wancodeBridge
      if (bridge) {
        const res = await bridge.readConfig()
        writable.value = Boolean(res?.writable)
        config.value = res?.config ?? {}
        languageOn.value = Boolean(res?.languageOn)
        broken.value = Boolean(res?.broken)
      }
      if (!integrations.value.length) {
        integrations.value = (await api.listIntegrations()).data
      }
    } catch {
      // 集成列表拉不到时区块留空，不在界面上解释原因
      integrations.value = []
    } finally {
      loading.value = false
    }
  }

  async function persist(
    patch: { model?: string | null; permissions?: PermissionRule[] | null; language?: boolean },
    message: string,
  ) {
    if (!window.wancodeBridge) return false
    busy.value = true
    try {
      const res = await window.wancodeBridge.writeConfig(patch)
      if (res?.ok) {
        config.value = res.config ?? config.value
        languageOn.value = Boolean(res.languageOn)
        notice.value = message
        setTimeout(() => (notice.value = ""), 4000)
        return true
      }
      return false
    } finally {
      busy.value = false
    }
  }

  function setModel(model: string | null) {
    return persist({ model }, model ? "默认模型已保存，新建会话生效" : "已改回自动选择")
  }

  function setPreset(key: string) {
    const item = PERMISSION_PRESETS[key]
    if (!item) return Promise.resolve(false)
    return persist({ permissions: item.rules }, "权限策略已保存，新建会话生效")
  }

  function setLanguage(on: boolean) {
    return persist({ language: on }, on ? "已开启中文回复" : "已关闭中文回复")
  }

  async function connectKey(integrationID: string, key: string) {
    busy.value = true
    try {
      await api.connectKey(integrationID, key)
      const index = integrations.value.findIndex((item) => item.id === integrationID)
      if (index >= 0) {
        integrations.value[index] = {
          ...integrations.value[index],
          connections: integrations.value[index].connections.length
            ? integrations.value[index].connections
            : [{ type: "key" }],
        }
      }
      notice.value = "密钥已保存"
      setTimeout(() => (notice.value = ""), 4000)
      return true
    } catch {
      return false
    } finally {
      busy.value = false
    }
  }

  return {
    open,
    loading,
    writable,
    broken,
    config,
    languageOn,
    integrations,
    keyIntegrations,
    filter,
    busy,
    notice,
    preset,
    modelValue,
    load,
    loadConfig,
    setModel,
    setPreset,
    setLanguage,
    connectKey,
  }
})
