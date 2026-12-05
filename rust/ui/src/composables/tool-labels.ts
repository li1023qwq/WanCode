// 工具展示口径的唯一来源：工具卡片、思考卡片的「实时状态」行都从这里取中文名和目标。
//
// 跟 Electron 版（apps/ui/src/components/tools.ts）一一对应：
// 同一批工具名，两边译成同一句话，界面上才对得上。

/** 工具名的中文说法。表里没有的工具原样显示。 */
export const TOOL_LABELS: Record<string, string> = {
  write: '写入文件',
  edit: '编辑文件',
  read: '读取文件',
  shell: '执行命令',
  bash: '执行命令',
  exec: '执行命令',
  terminal: '执行命令',
  run: '执行命令',
  glob: '查找文件',
  grep: '搜索内容',
  task: '子任务',
  webfetch: '抓取网页',
  websearch: '网络搜索',
}

/** 入参里最值得给人看的那一个：路径、命令、搜索式。 */
const TARGET_KEYS = ['command', 'path', 'filePath', 'pattern', 'url', 'query', 'description', 'prompt']

/** 工具名翻成中文。表里没有就原样返回。 */
export function toolLabel(name?: string): string {
  if (!name) return ''
  return TOOL_LABELS[name] ?? name
}

/** 挤成一行：换行压成空格，太长截断。 */
export function compactText(value: string, max = 96): string {
  const line = value.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/**
 * 工具这一行到底干了什么：从入参里挑一句人话。
 *
 * 引擎给的摘要（tool_summary）挑的键跟这里一样，两边对得上；
 * 入参里挑不出来时，就用摘要兜底（相当于 Electron 版的 state.title）。
 */
export function toolTarget(
  input?: Record<string, unknown> | null,
  max = 96,
  fallback = '',
): string {
  if (input) {
    for (const key of TARGET_KEYS) {
      const value = input[key]
      if (typeof value === 'string' && value.trim()) return compactText(value, max)
    }
  }
  return fallback ? compactText(fallback, max) : ''
}
