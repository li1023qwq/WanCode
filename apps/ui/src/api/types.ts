export interface ServerInfo {
  version: string
  pid: number
  hostname?: string
  urls: string[]
  paths?: Record<string, string>
  capabilities?: Record<string, boolean>
}

// 由桌面壳（打包态）或 Vite 中间件（开发态）提供，只含版本与数据位置，不含凭据。
export interface WanCodeMeta {
  product: string
  version: string
  engineVersion: string
  electron: string
  isolated: boolean
  dataHome: string
  configWritable: boolean
}

export interface PermissionRule {
  action: string
  resource: string
  effect: "allow" | "ask" | "deny"
}

export interface WanCodeConfig {
  model?: string
  permissions?: PermissionRule[]
}

export interface IntegrationMethod {
  type: string
  name?: string
  label?: string
  documentation?: string
}

export interface IntegrationInfo {
  id: string
  name: string
  metadata?: Record<string, unknown>
  methods: IntegrationMethod[]
  connections: Array<Record<string, unknown>>
}

export interface ModelRef {
  id: string
  providerID: string
  variant?: string
}

export interface ModelVariant {
  id: string
  settings?: Record<string, unknown>
}

export interface ModelInfo extends ModelRef {
  name?: string
  modelID?: string
  type?: string
  family?: string
  enabled?: boolean
  status?: string
  /** 引擎实测必填；本机 11 个模型里 6 个非空，档位数 2～6 不等 */
  variants?: ModelVariant[]
}

export interface AgentInfo {
  id: string
  name?: string
  description?: string
  model?: ModelRef
  /** 实测 primary：build / plan / compaction / title / summary；subagent：general / explore */
  mode?: "primary" | "subagent" | "all"
  /** compaction / title / summary 是内部用的，不该出现在模式切换里 */
  hidden?: boolean
}

/** GET /api/skill 的条目；id/name/path/content 是引擎实测必填 */
export interface SkillInfo {
  id: string
  name: string
  description?: string
  autoinvoke?: boolean
  path?: string
  content?: string
}

/** prompt 请求体里的三类附件，字段名与 2.3.2 契约一致 */
export interface PromptFiles {
  uri: string
  name?: string
  description?: string
}

export interface PromptAttachments {
  files?: PromptFiles[]
  agents?: { name: string }[]
  skills?: { id: string }[]
}

export interface TokenUsage {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}

export interface SessionInfo {
  id: string
  title?: string | null
  parentID?: string | null
  agent?: string | null
  model?: ModelRef | null
  cost: number
  tokens: TokenUsage
  /**
   * busy/idle 是引擎的会话级运行态：执行开始写 busy，结束写 idle。
   * busy 晚于 idle 才说明此刻还在跑；老引擎没有这两个字段时按"没在跑"处理。
   */
  time: { created: number; updated: number; viewed?: number; archived?: number; busy?: number; idle?: number }
  /** 引擎给出的会话级结论：succeeded / failed / interrupted / cancelled */
  outcome?: string | null
  location: { directory: string }
  /** 会话级权限规则；缺省跟随 agent 自己的配置。权限 chip 读写这里 */
  permissions?: PermissionRule[] | null
  metadata?: Record<string, unknown> | null
}

export type JobStatus = "running" | "completed" | "error" | "cancelled"

/** experimental.job.list 中的图片后台任务；工具调用返回不代表该任务已经结束。 */
export interface ImageJobInfo {
  kind: "image"
  id: string
  sessionID: string
  status: JobStatus
  title?: string
  time: { started: number; completed?: number }
  path: string
  model: string
}

export interface ToolState {
  status?: string
  input?: Record<string, unknown>
  content?: Array<{ type: string; text?: string }>
  metadata?: Record<string, unknown>
  title?: string
}

export type AssistantBlock =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool"; id: string; name: string; executed?: boolean; state?: ToolState }

interface MessageTime {
  created?: number
  firstToken?: number
  streamed?: number
  completed?: number
}

export interface UserMessage {
  id: string
  type: "user"
  text: string
  time?: MessageTime
}

export interface AssistantMessage {
  id: string
  type: "assistant"
  agent?: string
  model?: ModelRef
  content: AssistantBlock[]
  finish?: string
  cost?: number
  tokens?: TokenUsage
  time?: MessageTime
}

export interface IdleMessage {
  id: string
  type: "idle"
  outcome?: string
  time?: MessageTime
}

export type OcMessage = UserMessage | AssistantMessage | IdleMessage

export interface PermissionRequest {
  id: string
  sessionID: string
  action: string
  resources: string[]
  message?: string
  metadata?: Record<string, unknown>
  save?: string[]
}

export type PermissionDecision = "once" | "always" | "reject"

export interface FileDiff {
  file: string
  patch: string
  additions: number
  deletions: number
  status: "added" | "deleted" | "modified"
  more?: boolean
}

export interface FormOption {
  value: string
  label: string
  description?: string
}

export interface FormField {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external"
  options?: FormOption[]
  default?: unknown
  minItems?: number
  maxItems?: number
}

export interface FormInfo {
  id: string
  sessionID: string
  title: string
  fields: FormField[]
  metadata?: Record<string, unknown>
}

export interface OcEvent {
  id?: string
  created?: number
  type: string
  data?: Record<string, unknown>
  durable?: { aggregateID?: string; seq?: number; version?: number }
}

/** /api/fs/list 与 /api/fs/find 的条目：path 是相对 location 的路径 */
export interface FsEntry {
  path: string
  type: "file" | "directory"
}

export type FsFileContent =
  | { kind: "text"; text: string }
  | { kind: "binary"; size: number }
  | { kind: "too-large"; size: number }

/** GET /api/config/shell：契约里是裸数组，没有 {data} 包装 */
export interface ShellOption {
  path: string
  name: string
  acceptable: boolean
}

export interface PtyInfo {
  id: string
  title: string
  command: string
  args: string[]
  cwd: string
  status: "running" | "exited"
  pid: number
  exitCode?: number
}

export interface PtyCreateInput {
  command?: string
  args?: string[]
  cwd?: string
  title?: string
  env?: Record<string, string>
}

export interface PtySize {
  rows: number
  cols: number
}
