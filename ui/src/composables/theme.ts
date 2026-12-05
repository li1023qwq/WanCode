import { computed, ref, watchEffect } from 'vue'
import { invoke } from '@tauri-apps/api/core'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'wancode.theme'
const BACKDROP_KEY = 'wancode.backdrop'
const WINDOW_TRANSPARENT_KEY = 'wancode.windowTransparent'
const VALID: ThemeMode[] = ['light', 'dark', 'system']

function storedTheme(): ThemeMode {
  const value = localStorage.getItem(STORAGE_KEY) as ThemeMode | null
  return value && VALID.includes(value) ? value : 'system'
}

const mode = ref<ThemeMode>(storedTheme())
const systemDark = ref(window.matchMedia('(prefers-color-scheme: dark)').matches)

const resolved = computed<ResolvedTheme>(() =>
  mode.value === 'system' ? (systemDark.value ? 'dark' : 'light') : mode.value,
)
const dark = computed(() => resolved.value === 'dark')

// 游鱼背景：默认开启，关闭后组件整体卸载。
const backdrop = ref(localStorage.getItem(BACKDROP_KEY) !== '0')
// 窗口透明度：默认开启，对应目前的半透明主题。
// 开启时使用 Windows Mica，关闭时清掉系统材质并把底色切回实色。
const windowTransparent = ref(localStorage.getItem(WINDOW_TRANSPARENT_KEY) !== '0')

const label = computed(() =>
  mode.value === 'system'
    ? `跟随系统（${resolved.value === 'dark' ? '深色' : '浅色'}）`
    : mode.value === 'dark'
      ? '深色'
      : '浅色',
)

let initialized = false

// 单例：只初始化一次，避免每次调用 useTheme 都重置主题。
export function useTheme() {
  if (!initialized) {
    initialized = true

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
      systemDark.value = event.matches
    })

    watchEffect(() => {
      const root = document.documentElement
      // data-theme 给设计令牌用，dark 类给 :root.dark 用，两者必须一起切。
      root.dataset.theme = resolved.value
      root.classList.toggle('dark', resolved.value === 'dark')
      root.style.colorScheme = resolved.value

      const transparent = windowTransparent.value
      root.classList.toggle('window-opaque', !transparent)
      void invoke('set_window_transparency', {
        transparent,
        dark: resolved.value === 'dark',
      }).catch(() => {
        // 浏览器预览或不支持材质的系统里静默降级：CSS 类仍然生效。
      })
    })
  }

  function set(next: ThemeMode) {
    mode.value = next
    localStorage.setItem(STORAGE_KEY, next)
  }

  /** 工具栏用：在浅色 / 深色之间切换（显式设置） */
  function toggle() {
    set(dark.value ? 'light' : 'dark')
  }

  function setBackdrop(next: boolean) {
    backdrop.value = next
    localStorage.setItem(BACKDROP_KEY, next ? '1' : '0')
  }

  function setWindowTransparent(next: boolean) {
    windowTransparent.value = next
    localStorage.setItem(WINDOW_TRANSPARENT_KEY, next ? '1' : '0')
  }

  return {
    mode,
    resolved,
    dark,
    label,
    backdrop,
    windowTransparent,
    set,
    toggle,
    setBackdrop,
    setWindowTransparent,
  }
}