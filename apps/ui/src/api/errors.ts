import { ApiError } from "./client"

/**
 * 用户可见的错误文案只在这里生成。
 *
 * 引擎报错原文（URL / HTTP 状态 / JSON tag）对用户没有意义，
 * 按"用户端界面不留开发者痕迹"的口径收敛成一句人话；
 * 需要排查时看控制台里的 debug 输出。
 */
export const FALLBACK_ERROR = "操作未完成，请重试"

export function friendlyError(error: unknown, fallback = FALLBACK_ERROR): string {
  console.debug("wancode: 详细错误", error)
  if (error instanceof ApiError) {
    if (error.status === 400) return "请求内容不被接受，请检查后重试"
    if (error.status === 401 || error.status === 403) return "本地服务拒绝了这次请求，请重新打开 WanCode"
    if (error.status === 404) return "目标不存在，可能已被移走或删除"
    if (error.status === 409) return "目标已存在或被占用"
    if (error.status >= 500) return "本地服务暂时不可用，请稍后重试"
    return fallback
  }
  if (error instanceof TypeError) return "连接本地服务失败，请确认 WanCode 正在运行"
  if (error instanceof Error && /fetch|network|ECONN|socket/i.test(error.message)) {
    return "连接本地服务失败，请确认 WanCode 正在运行"
  }
  return fallback
}

export const CREATE_REASON_TEXT: Record<string, string> = {
  empty: "名称不能为空",
  "invalid-name": "名称不能包含路径分隔符",
  "invalid-kind": "不支持的类型",
  outside: "不能创建到工作区之外",
  "not-found": "目标目录不存在",
  exists: "同名文件或文件夹已存在",
  failed: "创建失败，请重试",
}

export function createReasonText(reason?: string) {
  return CREATE_REASON_TEXT[reason ?? ""] ?? "创建失败，请重试"
}
