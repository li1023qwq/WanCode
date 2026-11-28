import type { PermissionRule, WanCodeConfig } from "./api/types"

declare module "*.vue" {
  import type { DefineComponent } from "vue"
  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}

// Vite 的 ?inline：把 CSS 当字符串导入，用于运行时按主题替换
declare module "*?inline" {
  const content: string
  export default content
}

export interface WancodeBridge {
  readConfig(): Promise<
    { writable: boolean; config: WanCodeConfig; broken?: boolean; languageOn?: boolean } | undefined
  >
  writeConfig(patch: {
    model?: string | null
    permissions?: PermissionRule[] | null
    language?: boolean
  }): Promise<{ ok: boolean; config?: WanCodeConfig; languageOn?: boolean; dir?: string; reason?: string } | undefined>
}

export interface WancodeWindowBridge {
  minimize(): Promise<void>
  toggleMaximize(): Promise<boolean>
  close(): Promise<void>
  state(): Promise<{ maximized: boolean } | undefined>
  onMaximized(listener: (maximized: boolean) => void): () => void
}

export type WancodePickMode = "file" | "directory"

export interface WancodeCreateEntryInput {
  // 会话的工作区根目录
  directory: string
  // 相对工作区的父目录（空串 = 根目录）
  dir: string
  // 单段名称，不含路径分隔符
  name: string
  kind: "file" | "directory"
}

export interface WancodeFsStatEntry {
  // 相对工作区的路径，统一正斜杠
  path: string
  type: "file" | "directory"
  // 目录固定为 0
  size: number
  // mtimeMs，便于排序与格式化
  mtime: number
}

export interface WancodeShellBridge {
  openDirectory(path: string): Promise<{ ok: boolean; path?: string; reason?: string }>
  pickPaths(mode?: WancodePickMode): Promise<{ ok: boolean; paths: string[]; reason?: string }>
  probeDirectory(path: string): Promise<{ ok: boolean; reason?: string }>
  createEntry(input: WancodeCreateEntryInput): Promise<{ ok: boolean; path?: string; reason?: string }>
  statEntries(input: {
    directory: string
    paths: string[]
  }): Promise<{ ok: boolean; entries?: WancodeFsStatEntry[]; reason?: string }>
  revealEntry(input: {
    directory: string
    path: string
  }): Promise<{ ok: boolean; reason?: string }>
}

export type WancodeEditRole = "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll"
export type WancodeViewRole = "reload" | "toggleDevTools" | "zoomIn" | "zoomOut" | "zoomReset"

export interface WancodeMenuBridge {
  edit(role: WancodeEditRole): Promise<{ ok: boolean; reason?: string }>
  view(role: WancodeViewRole): Promise<{ ok: boolean; zoom?: number; reason?: string }>
}

declare global {
  interface Window {
    // 只有 Electron 壳里存在；纯 Vite 开发态为 undefined，设置页相应区块留空。
    wancodeBridge?: WancodeBridge
    // 同样只在壳里存在；开发态没有窗口控制，外框右侧按钮直接不渲染。
    wancodeWindow?: WancodeWindowBridge
    // 也没有系统能力，功能舱里"打开工作区文件夹"和 📎 在开发态不渲染。
    wancodeShell?: WancodeShellBridge
    // 编辑/视图动作同理。
    wancodeMenu?: WancodeMenuBridge
  }
}
