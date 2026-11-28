// 右侧停靠面板的 pane 注册表——整条链路上唯一决定"有什么能点开"的地方。
//
// 纪律和 AppMenu 一样：没有 component 的 pane 不注册，available 不成立时也不出现。
// 标签条、右上角功能键、面板空态的启动卡片、视图菜单、快捷键全部从这张表派生，
// 所以界面上不可能出现点了没反应的按钮。下一轮接终端 / 内置浏览器时，
// 只需要给这两条补 component（终端还要在 client.ts 里接 /api/pty），其余 UI 自动跟上。
import type { Component } from "vue"
import WorkspaceFilesPane from "../components/pane/WorkspaceFilesPane.vue"
import DiffPane from "../components/pane/DiffPane.vue"
import TerminalPane from "../components/pane/TerminalPane.vue"

export type PaneKey = "files" | "diff" | "terminal" | "browser"
export type PaneIcon = "folder" | "visibility" | "terminal" | "globe"

export interface PaneShortcut {
  /** 卡片与菜单里展示的键位文案 */
  label: string
  key: string
  ctrl?: boolean
  alt?: boolean
  shift?: boolean
}

export interface PaneContext {
  directory: string
  sessionId: string | null
}

export interface PaneDef {
  key: PaneKey
  /** 标签条与卡片主标题 */
  title: string
  /** 卡片副标题：说清这个 pane 里到底装什么 */
  hint: string
  icon: PaneIcon
  shortcut?: PaneShortcut
  /** 缺省 = 还没实现，这条只在表里占位，界面上任何地方都不出现 */
  component?: Component
  available: (ctx: PaneContext) => boolean
}

export const PANES: PaneDef[] = [
  {
    key: "files",
    title: "工作区文件",
    hint: "浏览工作区目录，选中文件就地预览",
    icon: "folder",
    shortcut: { label: "Ctrl Alt E", key: "e", ctrl: true, alt: true },
    component: WorkspaceFilesPane,
    available: (ctx) => Boolean(ctx.directory),
  },
  {
    key: "diff",
    title: "改动文件",
    hint: "本次会话相对 Git 基线改过的文件与增删行",
    icon: "visibility",
    shortcut: { label: "Ctrl Alt D", key: "d", ctrl: true, alt: true },
    component: DiffPane,
    available: (ctx) => Boolean(ctx.sessionId),
  },
  {
    key: "terminal",
    title: "终端",
    hint: "在工作区目录里开一个交互终端",
    icon: "terminal",
    shortcut: { label: "Ctrl Shift J", key: "j", ctrl: true, shift: true },
    component: TerminalPane,
    available: (ctx) => Boolean(ctx.directory),
  },
  {
    key: "browser",
    title: "内置浏览器",
    hint: "在任务里浏览网页",
    icon: "globe",
    shortcut: { label: "Ctrl T", key: "t", ctrl: true },
    available: () => true,
  },
]

/** 此刻真的能打开的 pane：既要有组件，也要满足能力条件 */
export function openablePanes(ctx: PaneContext): PaneDef[] {
  return PANES.filter((pane) => pane.component && pane.available(ctx))
}

export function paneDef(key: PaneKey): PaneDef | undefined {
  return PANES.find((pane) => pane.key === key)
}

export function matchesShortcut(event: KeyboardEvent, shortcut: PaneShortcut): boolean {
  return (
    event.key.toLowerCase() === shortcut.key &&
    Boolean(event.ctrlKey || event.metaKey) === Boolean(shortcut.ctrl) &&
    Boolean(event.altKey) === Boolean(shortcut.alt) &&
    Boolean(event.shiftKey) === Boolean(shortcut.shift)
  )
}
