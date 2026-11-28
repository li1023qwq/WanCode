import type {
  AgentInfo,
  FileDiff,
  FormInfo,
  FsEntry,
  FsFileContent,
  IntegrationInfo,
  ImageJobInfo,
  JobStatus,
  ModelInfo,
  ModelRef,
  OcEvent,
  OcMessage,
  PermissionDecision,
  PermissionRequest,
  PermissionRule,
  PromptAttachments,
  PtyCreateInput,
  PtyInfo,
  PtySize,
  ServerInfo,
  ShellOption,
  SessionInfo,
  SkillInfo,
  WanCodeMeta,
} from "./types"

export class ApiError extends Error {
  readonly status: number
  readonly body: string

  constructor(status: number, body: string, path: string) {
    super(`${path} -> HTTP ${status}${body ? `: ${body.slice(0, 300)}` : ""}`)
    this.status = status
    this.body = body
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json")
  const res = await fetch(path, { ...init, headers })
  if (!res.ok) {
    const body = await res.text().catch(() => "")
    throw new ApiError(res.status, body, path)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

async function requestText(path: string): Promise<string> {
  const res = await fetch(path)
  if (!res.ok) throw new ApiError(res.status, "", path)
  return res.text()
}

const enc = encodeURIComponent

/** 预览只给文本用；超过 1MB 的文件不值得整份拉进渲染进程 */
const FS_TEXT_LIMIT = 1024 * 1024

export interface CreateSessionInput {
  directory: string
  title?: string
  model?: ModelRef | null
}

export const api = {
  info: () => request<ServerInfo>("/api/info"),
  meta: () => request<WanCodeMeta>("/wancode/meta"),
  notice: () => requestText("/legal/NOTICE.txt"),
  engineLicense: () => requestText("/legal/LICENSE-OpenCode.txt"),

  listModels: () => request<{ data: ModelInfo[] }>("/api/model"),
  defaultModel: () => request<{ data: ModelInfo | null }>("/api/model/default"),
  listAgents: () => request<{ data: AgentInfo[] }>("/api/agent"),
  /** 技能是 location 维度的：location[directory] 走 deepObject query，不传就是引擎自己的目录 */
  listSkills: (directory?: string) =>
    request<{ data: SkillInfo[] }>(directory ? `/api/skill?location[directory]=${enc(directory)}` : "/api/skill"),
  listIntegrations: () => request<{ data: IntegrationInfo[] }>("/api/integration"),
  connectKey: (integrationID: string, key: string, label?: string) =>
    request<unknown>(`/api/integration/${enc(integrationID)}/connect/key`, {
      method: "POST",
      body: JSON.stringify({ key, label: label ?? null }),
    }),
  reloadLocation: (directory: string) =>
    request<unknown>("/api/location/reload", { method: "POST", body: JSON.stringify({ directory }) }),

  listSessions: (archived?: boolean) =>
    request<{ data: SessionInfo[] }>(`/api/session${archived === undefined ? "" : `?archived=${archived}`}`),
  getSession: (id: string) => request<{ data: SessionInfo }>(`/api/session/${enc(id)}`),
  createSession: (input: CreateSessionInput) =>
    request<{ data: SessionInfo }>("/api/session", {
      method: "POST",
      body: JSON.stringify({
        location: { directory: input.directory },
        title: input.title || null,
        model: input.model ?? null,
      }),
    }),

  updateSession: (
    id: string,
    patch: {
      title?: string | null
      permissions?: PermissionRule[] | null
      metadata?: Record<string, unknown> | null
      archived?: boolean | null
    },
  ) =>
    request<{ data: SessionInfo }>(`/api/session/${enc(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  listMessages: (id: string) => request<{ data: OcMessage[] }>(`/api/session/${enc(id)}/message`),
  /**
   * 图片工具启动后台 Job 后会立即返回，不能用工具卡的 completed 推断图片完成。
   * 该接口属于引擎 experimental 契约，因此隔离在这里；旧引擎不支持时由调用方降级为空状态。
   */
  listImageJobs: (id: string, status?: JobStatus) =>
    request<{ data: ImageJobInfo[] }>(
      `/api/experimental/job?sessionID=${enc(id)}&descendants=true&kind=image${status ? `&status=${enc(status)}` : ""}`,
    ),
  /**
   * 附件按 2.3.2 契约直接进请求体：files 只需要 uri（file:// 绝对路径），
   * agents / skills 分别是 {name} / {id}。空的那几类不写键，免得给引擎添无意义字段。
   */
  prompt: (id: string, text: string, attachments?: PromptAttachments) =>
    request<{ data: unknown }>(`/api/session/${enc(id)}/prompt`, {
      method: "POST",
      body: JSON.stringify({
        text,
        ...(attachments?.files?.length ? { files: attachments.files } : {}),
        ...(attachments?.agents?.length ? { agents: attachments.agents } : {}),
        ...(attachments?.skills?.length ? { skills: attachments.skills } : {}),
      }),
    }),
  interrupt: (id: string) =>
    request<unknown>(`/api/session/${enc(id)}/interrupt`, { method: "POST", body: "{}" }),
  setModel: (id: string, model: ModelRef) =>
    request<unknown>(`/api/session/${enc(id)}/model`, { method: "POST", body: JSON.stringify({ model }) }),
  setAgent: (id: string, agent: string) =>
    request<unknown>(`/api/session/${enc(id)}/agent`, { method: "POST", body: JSON.stringify({ agent }) }),

  listPermissions: (id: string) => request<{ data: PermissionRequest[] }>(`/api/session/${enc(id)}/permission`),
  replyPermission: (id: string, requestID: string, decision: PermissionDecision) =>
    request<unknown>(`/api/session/${enc(id)}/permission/${enc(requestID)}/reply`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    }),

  listForms: (id: string) => request<{ data: FormInfo[] }>(`/api/session/${enc(id)}/form`),
  replyForm: (id: string, formID: string, answer: Record<string, unknown>) =>
    request<unknown>(`/api/session/${enc(id)}/form/${enc(formID)}/reply`, {
      method: "POST",
      body: JSON.stringify({ answer }),
    }),

  getDiff: (id: string) => request<{ data: FileDiff[] }>(`/api/session/${enc(id)}/diff`),
  deleteSession: (id: string) => request<unknown>(`/api/session/${enc(id)}`, { method: "DELETE" }),

  // —— 终端（PTY）——
  // location 是 deepObject query：不带的话 PTY 会落在引擎自己的目录。
  listShells: () => request<ShellOption[]>("/api/config/shell"),
  createPty: (directory: string, input: PtyCreateInput) =>
    request<{ data: PtyInfo }>(`/api/pty?location[directory]=${enc(directory)}`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  /**
   * 自定义头 x-opencode-ticket 会触发 CORS preflight，这是引擎的反跨站设计；
   * 桌面壳代理在转发前会剥掉 origin，开发态的 Vite 代理同源，都能通过。
   * ticket 只有 60 秒，每次连接前现取，不缓存。
   */
  createPtyTicket: (directory: string, id: string) =>
    request<{ data: { ticket: string; expires_in: number } }>(
      `/api/pty/${enc(id)}/connect-token?location[directory]=${enc(directory)}`,
      { method: "POST", headers: { "x-opencode-ticket": "1" } },
    ),
  /** 连接地址必须是 UI 自己这个源（打包态靠主进程的 upgrade 代理跨到引擎端口） */
  ptyConnectUrl: (directory: string, id: string, ticket: string) => {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:"
    return `${protocol}//${location.host}/api/pty/${enc(id)}/connect?location[directory]=${enc(directory)}&ticket=${enc(ticket)}`
  },
  resizePty: (directory: string, id: string, size: PtySize) =>
    request<{ data: PtyInfo }>(`/api/pty/${enc(id)}?location[directory]=${enc(directory)}`, {
      method: "PUT",
      body: JSON.stringify({ size }),
    }),
  deletePty: (directory: string, id: string) =>
    request<unknown>(`/api/pty/${enc(id)}?location[directory]=${enc(directory)}`, { method: "DELETE" }),

  // —— 工作区文件系统 ——
  // 契约里 location 是 deepObject query（和 listSkills 一个写法），path 相对该 location。
  // 根目录不传 path：契约写的默认值就是 location 目录，传空串反而会被当成一个相对路径。
  listDir: (directory: string, path?: string) =>
    request<{ data: FsEntry[] }>(
      `/api/fs/list?location[directory]=${enc(directory)}${path ? `&path=${enc(path)}` : ""}`,
    ),
  findFiles: (directory: string, query: string, limit = 200) =>
    request<{ data: FsEntry[] }>(
      `/api/fs/find?location[directory]=${enc(directory)}&query=${enc(query)}&limit=${String(limit)}`,
    ),
  /**
   * /api/fs/read/* 返回的是 octet-stream，不是 JSON：这里自己判断能不能当文本用。
   * 空字节 = 二进制，超过阈值 = 太大，两种都不进预览，只回原因给界面说清楚。
   */
  readFile: async (directory: string, path: string): Promise<FsFileContent> => {
    const url = `/api/fs/read/${path
      .split(/[/\\]/)
      .filter(Boolean)
      .map(enc)
      .join("/")}?location[directory]=${enc(directory)}`
    const res = await fetch(url)
    if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => ""), url)
    const length = Number(res.headers.get("content-length") ?? 0)
    if (length > FS_TEXT_LIMIT) return { kind: "too-large", size: length }
    const text = await res.text()
    if (text.includes("\u0000")) return { kind: "binary", size: text.length }
    return { kind: "text", text }
  },
}

export interface EventStreamHandle {
  stop: () => void
}

export function openEventStream(
  onEvent: (event: OcEvent) => void,
  onStatus?: (connected: boolean) => void,
): EventStreamHandle {
  const controller = new AbortController()
  let stopped = false

  async function run() {
    while (!stopped) {
      try {
        const res = await fetch("/api/event", {
          headers: { accept: "text/event-stream" },
          signal: controller.signal,
        })
        if (!res.ok || !res.body) throw new Error(`event stream failed: ${res.status}`)
        onStatus?.(true)
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          buffer = buffer.replace(/\r\n/g, "\n")
          let index = buffer.indexOf("\n\n")
          while (index >= 0) {
            const frame = buffer.slice(0, index)
            buffer = buffer.slice(index + 2)
            const payload = frame
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim())
              .join("\n")
            if (payload) {
              try {
                onEvent(JSON.parse(payload) as OcEvent)
              } catch {
                // Ignore malformed frames; the server also sends heartbeats.
              }
            }
            index = buffer.indexOf("\n\n")
          }
        }
      } catch {
        // reconnect below
      }
      onStatus?.(false)
      if (stopped) break
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
  }

  void run()

  return {
    stop() {
      stopped = true
      controller.abort()
    },
  }
}
