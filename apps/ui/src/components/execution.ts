/** 当前一轮的真实执行记录；每一行都直接来自助手块或工具状态，不按时间伪造。 */
export interface ExecutionEntry {
  key: string
  kind: "reasoning" | "tool"
  label: string
  detail?: string
  chip?: string
  status: "done" | "running" | "error"
  tool?: string
  statusText?: string
}