import { computed, ref, watchEffect } from 'vue'
import { invoke } from '@tauri-apps/api/core'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'
/** 窗口背景材质：决定 Mica 之下的雾化方式。 */
export type WindowMaterial = 'none' | 'transparent' | 'blur' | 'acrylic' | 'mica'
/** 背景不透明度：100 = 完全不透明，数值越小越透。 */
export type WindowLevel = number

const STORAGE_KEY = 'wancode.theme'
const BACKDROP_KEY = 'wancode.backdrop'
const WINDOW_MATERIAL_KEY = 'wancode.windowMaterial'
const WINDOW_LEVEL_KEY = 'wancode.windowLevel'
const VALID: ThemeMode[] = ['light', 'dark', 'system']
const VALID_MATERIAL: WindowMaterial[] = ['none', 'transparent', 'blur', 'acrylic', 'mica']

/** 级别下限：再透下去正文就看不清了。 */
export const MIN_WINDOW_LEVEL = 20
export const MAX_WINDOW_LEVEL = 100
/** 默认对应当前的半透明观感（rgba alpha 0.58）。 */
export const DEFAULT_WINDOW_LEVEL = 58
export const DEFAULT_WINDOW_MATERIAL: WindowMaterial = 'none'

function clampLevel(value: number): WindowLevel {
  if (!Number.isFinite(value)) return DEFAULT_WINDOW_LEVEL
  return Math.min(MAX_WINDOW_LEVEL, Math.max(MIN_WINDOW_LEVEL, Math.round(value)))
}

/** 读回不透明度级别：缺失或非法时退回默认值。 */
function storedWindowLevel(): WindowLevel {
  const raw = Number(localStorage.getItem(WINDOW_LEVEL_KEY))
  return clampLevel(raw)
}

/** 读回材质：非法值退回默认（None，实色）。 */
function storedWindowMaterial(): WindowMaterial {
  const value = localStorage.getItem(WINDOW_MATERIAL_KEY) as WindowMaterial | null
  return value && VALID_MATERIAL.includes(value) ? value : DEFAULT_WINDOW_MATERIAL
}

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
// 窗口背景材质：默认 None（实色不透明）。决定原生窗口的雾化方式。
const windowMaterial = ref<WindowMaterial>(storedWindowMaterial())
// 背景不透明度（20–100），控制 CSS 底色 alpha；所有材质（含 none）都生效。
const windowLevel = ref<WindowLevel>(storedWindowLevel())

/** 不透明度对应的 CSS 底色 alpha：级别 100 → 1，级别 20 → 0.2。 */
const windowAlpha = computed(() => windowLevel.value / 100)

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

      const material = windowMaterial.value
      // None = 纯实色，tokens.css 的 window-opaque 给实色兜底；其他材质走 alpha 联动。
      root.classList.toggle('window-opaque', material === 'none')
      // 底色 alpha = 级别 / 100，级别越低越透。非 none 材质下，
      // 材质提供磨砂背景，CSS 的 --window-alpha 决定盖在它上面有多"厚"。
      root.style.setProperty('--window-alpha', String(windowAlpha.value))
      void invoke('set_window_material', {
        material,
        dark: resolved.value === 'dark',
      }).catch(() => {
        // 浏览器预览或不支持材质的系统里静默降级。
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

  function setWindowMaterial(next: WindowMaterial) {
    if (!VALID_MATERIAL.includes(next)) return
    windowMaterial.value = next
    localStorage.setItem(WINDOW_MATERIAL_KEY, next)
  }

  function setWindowLevel(next: number) {
    const value = clampLevel(next)
    windowLevel.value = value
    localStorage.setItem(WINDOW_LEVEL_KEY, String(value))
  }

  return {
    mode,
    resolved,
    dark,
    label,
    backdrop,
    windowMaterial,
    windowLevel,
    set,
    toggle,
    setBackdrop,
    setWindowMaterial,
    setWindowLevel,
  }
}
