import { computed, ref, watchEffect } from "vue"
import { defineStore } from "pinia"

export type ThemeMode = "light" | "dark" | "system"
export type ResolvedTheme = "light" | "dark"

const STORAGE_KEY = "wancode.theme"
const VALID: ThemeMode[] = ["light", "dark", "system"]

const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null

function stored(): ThemeMode {
  const value = localStorage.getItem(STORAGE_KEY) as ThemeMode | null
  return value && VALID.includes(value) ? value : "dark"
}

export const useThemeStore = defineStore("theme", () => {
  const mode = ref<ThemeMode>(stored())
  const systemDark = ref(media?.matches ?? true)

  const resolved = computed<ResolvedTheme>(() =>
    mode.value === "system" ? (systemDark.value ? "dark" : "light") : mode.value,
  )

  // 按钮文案 / 图标用得上：跟随系统时要显示当前实际落在哪一档
  const label = computed(() =>
    mode.value === "system" ? `跟随系统（${resolved.value === "dark" ? "深色" : "浅色"}）` : mode.value === "dark" ? "深色" : "浅色",
  )

  media?.addEventListener?.("change", (event) => {
    systemDark.value = event.matches
  })

  watchEffect(() => {
    const root = document.documentElement
    // data-theme 给我们自己的 token 用；theme-mode 是 TDesign 的开关，两个必须一起切
    root.dataset.theme = resolved.value
    root.setAttribute("theme-mode", resolved.value)
    root.style.colorScheme = resolved.value
  })

  function set(next: ThemeMode) {
    mode.value = next
    localStorage.setItem(STORAGE_KEY, next)
  }

  /** 导航栗上的主题按钮：浅色 → 深色 → 跟随系统 → 浅色 */
  function cycle() {
    const order: ThemeMode[] = ["light", "dark", "system"]
    set(order[(order.indexOf(mode.value) + 1) % order.length])
  }

  return { mode, resolved, label, set, cycle }
})
