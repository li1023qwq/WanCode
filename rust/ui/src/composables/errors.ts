// 用户可见的错误文案只在这里生成。
//
// 引擎报错原文（URL / HTTP 状态 / 端口号 / reqwest 的英文堆栈）对用户没有意义，
// 按「用户端界面不留开发者痕迹」的口径收敛成一句人话；
// 需要排查时看控制台里的 debug 输出。
// 口径与 Electron 版 apps/ui/src/api/errors.ts 保持一致，两边说同一句话。

export const FALLBACK_ERROR = '操作未完成，请重试'

/** 引擎没起来或者中途断了：统一这么讲，用户知道去哪儿修。 */
export const OFFLINE_ERROR = '连接本地服务失败，请确认 WanCode 正在运行'

/** 按 HTTP 状态码收敛成一句人话。 */
function statusText(status: number): string | null {
  if (status === 400) return '请求内容不被接受，请检查后重试'
  if (status === 401 || status === 403) return '本地服务拒绝了这次请求，请重新打开 WanCode'
  if (status === 404) return '目标不存在，可能已被移走或删除'
  if (status === 409) return '目标已存在或被占用'
  if (status >= 500) return '本地服务暂时不可用，请稍后重试'
  return null
}

/**
 * 错误原文里的 HTTP 状态码。
 *
 * reqwest 的 `error_for_status()` 抛出来的原文长这样：
 * `HTTP status client error (404 Not Found) for url (http://127.0.0.1:4096/api/session/x)`
 */
function httpStatus(text: string): number | null {
  const m = /http status (?:client |server )?error \((\d{3})/i.exec(text)
  if (m) return Number(m[1])
  const m2 = /\bstatus(?: code)?[:= ]\s*(\d{3})\b/i.exec(text)
  return m2 ? Number(m2[1]) : null
}

/** 看起来像「连不上本地服务」的报错。 */
function looksOffline(text: string): boolean {
  return /error sending request|connection refused|tcp connect error|failed to connect|dns error|ECONNRESET|ECONNREFUSED|socket hang up|network error|连接失败/i.test(
    text,
  )
}

/** 原文里已经有中文了：那就是后端特意写给人看的话，原样留着。 */
function hasChinese(text: string): boolean {
  return /[一-龥]/.test(text)
}

/**
 * 把任意一个错误收敛成一句给用户看的话。
 *
 * - 后端已经写了中文（比如「当前平台暂不支持直接打开文件夹」）→ 原样保留；
 * - 认得出 HTTP 状态码 → 按状态码说人话；
 * - 认得出连不上服务 → 说引擎没起来；
 * - 其它一律收敛成兜底文案，原始细节留在控制台。
 */
export function friendlyError(error: unknown, fallback = FALLBACK_ERROR): string {
  console.debug('wancode: 详细错误', error)
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (!text) return fallback
  if (hasChinese(text)) return text
  const status = httpStatus(text)
  if (status !== null) return statusText(status) ?? fallback
  if (looksOffline(text)) return OFFLINE_ERROR
  return fallback
}
