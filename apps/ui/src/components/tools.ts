// 工具展示口径的唯一来源：工具卡片、思考面板的"活动"行都从这里取中文名和目标。
import type { ToolState } from "../api/types"

export const TOOL_LABELS: Record<string, string> = {
  write: "写入文件",
  edit: "编辑文件",
  read: "读取文件",
  shell: "执行命令",
  bash: "执行命令",
  exec: "执行命令",
  terminal: "执行命令",
  run: "执行命令",
  glob: "查找文件",
  grep: "搜索内容",
  task: "子任务",
  webfetch: "抓取网页",
  websearch: "网络搜索",
}

const TARGET_KEYS = ["command", "path", "filePath", "pattern", "url", "query", "description", "prompt"]

export function toolLabel(name: string) {
  return TOOL_LABELS[name] ?? name
}

export function compactText(value: string, max = 96) {
  const line = value.replace(/\s+/g, " ").trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** 工具的"这一行到底做了什么"，优先取路径 / 命令 / 模式这类最有信息量的参数。 */
export function toolTarget(state?: ToolState, max = 96) {
  const input = state?.input ?? {}
  for (const key of TARGET_KEYS) {
    const value = input[key]
    if (typeof value === "string" && value.trim()) return compactText(value, max)
  }
  return typeof state?.title === "string" ? compactText(state.title, max) : ""
}
