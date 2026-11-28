/**
 * 思考区的展示模型。
 *
 * 面板只呈现真实发生过的事：工具调用是一行"活动"，模型推理是一段原文。
 * 不再有"理解需求 / 推演思路 / 调用工具 / 执行验证 / 组织回答"这种编出来的阶段，
 * 也不用 5/5 之类的计数去假装进度。
 */
export type ThinkingActivityStatus = "running" | "done" | "error"

export interface ThinkingActivity {
  /** 稳定 id：同一轮里同一个工具块只能出现一次。 */
  id: string
  /** 中文动作名，如"读取文件""执行命令"。 */
  label: string
  /** 动作的实际目标：路径、命令、搜索模式。 */
  target: string
  status: ThinkingActivityStatus
}
