import { computed, ref } from "vue"
import { defineStore } from "pinia"
import { api } from "../api/client"
import { friendlyError } from "../api/errors"
import type {
  FileDiff,
  FormInfo,
  ImageJobInfo,
  ModelRef,
  OcEvent,
  OcMessage,
  PermissionDecision,
  PermissionRequest,
  PermissionRule,
  PromptAttachments,
  SessionInfo,
} from "../api/types"

// 界面上只出现人话；引擎报错原文由 friendlyError 写进 debug 日志
function messageOf(error: unknown) {
  return friendlyError(error)
}

// 流式缓冲：SSE 的 text/reasoning delta 先进这里，落库后由 REST 结果接管。
type LivePart = { messageID: string; ordinal: number; kind: "text" | "reasoning"; text: string }

function partKey(messageID: string, ordinal: number, kind: LivePart["kind"]) {
  return `${messageID}|${ordinal}|${kind}`
}

export type SessionPinScope = "global" | "workspace"

const PIN_KEYS: Record<SessionPinScope, string> = {
  global: "globalPinnedAt",
  workspace: "workspacePinnedAt",
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

/**
 * 运行态以引擎的会话级 busy/idle 为准。
 * 引擎执行开始写 time_busy、结束写 time_idle，只有 busy 晚于 idle 才说明此刻还在跑。
 * 不能拿"最后一条消息是不是 idle"来判断：模型切换、agent 切换都会产生更靠后的
 * 消息，旧会话打开时最新消息几乎永远是 model-switched，会被误判成正在执行。
 */
function sessionBusy(session: SessionInfo | null | undefined): boolean {
  const busy = session?.time?.busy
  const idle = session?.time?.idle
  if (typeof busy !== "number") return false
  return typeof idle !== "number" || busy > idle
}

/** 置顶是 WanCode 的展示元数据，跟随会话写入引擎；值同时承担置顶排序。 */
export function sessionPinAt(session: SessionInfo, scope: SessionPinScope) {
  const own = isRecord(session.metadata?.wancode) ? session.metadata.wancode : {}
  const value = own[PIN_KEYS[scope]]
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

export const useSessionsStore = defineStore("sessions", () => {
  const sessions = ref<SessionInfo[]>([])
  const archivedSessions = ref<SessionInfo[]>([])
  const currentId = ref("")
  const messages = ref<OcMessage[]>([])
  const running = ref(false)
  const sending = ref(false)
  const permissions = ref<PermissionRequest[]>([])
  const forms = ref<FormInfo[]>([])
  const diff = ref<FileDiff[]>([])
  const diffLoading = ref(false)
  const error = ref("")
  const live = ref<LivePart[]>([])
  const imageJobs = ref<ImageJobInfo[]>([])

  const current = computed(() => sessions.value.find((s) => s.id === currentId.value) ?? null)
  const orderedMessages = computed(() => [...messages.value].reverse())
  const pendingPermission = computed(() => permissions.value[0] ?? null)
  const pendingForm = computed(() => forms.value[0] ?? null)

  // 已经落库的消息不再用缓冲重复渲染
  const liveParts = computed(() => {
    if (!live.value.length) return []
    const committed = new Set(messages.value.map((message) => message.id))
    const parts = live.value.filter((part) => !committed.has(part.messageID))
    return parts
  })

  const liveMessageId = computed(() => liveParts.value[0]?.messageID ?? "")
  const imageGenerating = computed(() => imageJobs.value.some((job) => job.status === "running"))

  function touchPart(messageID: string, ordinal: number, kind: LivePart["kind"]) {
    const existing = live.value.find(
      (part) => part.messageID === messageID && part.ordinal === ordinal && part.kind === kind,
    )
    if (existing) return existing
    const created: LivePart = { messageID, ordinal, kind, text: "" }
    live.value.push(created)
    return created
  }

  function applyStreamEvent(event: OcEvent, sessionID: string) {
    const data = event.data as { assistantMessageID?: string; ordinal?: number; delta?: string; text?: string }
    const messageID = data?.assistantMessageID
    if (!messageID) return
    const ordinal = Number(data?.ordinal ?? 0)

    if (/^session\.(text|reasoning)\.(started|delta|ended)$/.test(event.type)) {
      const kind: LivePart["kind"] = event.type.startsWith("session.reasoning") ? "reasoning" : "text"
      const part = touchPart(messageID, ordinal, kind)
      if (event.type.endsWith(".delta")) part.text += String(data.delta ?? "")
      if (event.type.endsWith(".ended")) part.text = String(data.text ?? part.text)
      return
    }

    if (/^session\.execution\.(succeeded|failed|interrupted|cancelled|error)$/.test(event.type)) {
      // 缓冲先留着：落库的消息一旦出现，liveParts 会自动把它过滤掉，
      // 避免刷新请求返回前正文闪没。
      if (sessionID !== currentId.value) live.value = []
    }
  }

  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let sessionsTimer: ReturnType<typeof setTimeout> | undefined
  let permissionsTimer: ReturnType<typeof setTimeout> | undefined
  let formsTimer: ReturnType<typeof setTimeout> | undefined
  let imageJobsTimer: ReturnType<typeof setTimeout> | undefined
  let imageJobsRequest = 0

  function clearImageJobs() {
    imageJobsRequest++
    if (imageJobsTimer) clearTimeout(imageJobsTimer)
    imageJobsTimer = undefined
    imageJobs.value = []
  }

  async function refreshImageJobs() {
    const sessionID = currentId.value
    const requestID = ++imageJobsRequest
    if (imageJobsTimer) clearTimeout(imageJobsTimer)
    imageJobsTimer = undefined
    if (!sessionID) {
      imageJobs.value = []
      return
    }
    try {
      const res = await api.listImageJobs(sessionID, "running")
      if (requestID !== imageJobsRequest || sessionID !== currentId.value) return
      imageJobs.value = res.data.filter((job) => job.kind === "image" && job.status === "running")
    } catch (e) {
      if (requestID !== imageJobsRequest || sessionID !== currentId.value) return
      // experimental 接口不可用时宁可不显示，也不能把普通执行等待冒充图片生成。
      imageJobs.value = []
      console.debug("[WanCode] image job refresh unavailable", e)
    } finally {
      if (requestID !== imageJobsRequest || sessionID !== currentId.value) return
      if (imageGenerating.value) {
        imageJobsTimer = setTimeout(() => {
          void refreshImageJobs()
        }, 1000)
      }
    }
  }

  async function loadSessions() {
    const [active, archived] = await Promise.all([api.listSessions(false), api.listSessions(true)])
    sessions.value = [...active.data].filter((item) => !item.time.archived).sort((a, b) => b.time.updated - a.time.updated)
    archivedSessions.value = [...archived.data].filter((item) => Boolean(item.time.archived)).sort((a, b) => b.time.updated - a.time.updated)
  }

  async function refreshSession() {
    if (!currentId.value) return
    const res = await api.getSession(currentId.value)
    const index = sessions.value.findIndex((s) => s.id === res.data.id)
    if (index >= 0) sessions.value[index] = res.data
    running.value = sessionBusy(res.data)
  }

  async function refreshMessages() {
    if (!currentId.value) return
    const res = await api.listMessages(currentId.value)
    messages.value = res.data
  }

  async function refreshPermissions() {
    if (!currentId.value) return
    permissions.value = (await api.listPermissions(currentId.value)).data
  }

  async function refreshForms() {
    if (!currentId.value) return
    forms.value = (await api.listForms(currentId.value)).data
  }

  async function refreshAll() {
    // 消息是时间线的真相，失败就保持现状；权限/表单/图片 Job 属于附属状态，
    // 单个 404（例如会话刚被删）不能拖垮整轮刷新。
    await Promise.all([refreshMessages().catch(() => undefined), refreshSession().catch(() => undefined)])
    await Promise.allSettled([refreshPermissions(), refreshForms(), refreshImageJobs()])
  }

  async function selectSession(id: string) {
    if (!sessions.value.some((s) => s.id === id)) await loadSessions()
    clearImageJobs()
    currentId.value = id
    diff.value = []
    error.value = ""
    live.value = []
    permissions.value = []
    forms.value = []
    running.value = false
    // 消息拉不到才算选会话失败；权限/表单 404 只说明此刻没有待办，不能让整次选中失败
    await refreshMessages()
    await Promise.allSettled([refreshPermissions(), refreshForms(), refreshImageJobs()])
    // 运行态随会话一起取；旧会话应当显示"已结束"，而不是"正在执行"
    await refreshSession().catch(() => undefined)
  }

  async function createSession(input: { directory: string; title?: string; model?: ModelRef | null }) {
    const res = await api.createSession(input)
    await loadSessions()
    await selectSession(res.data.id)
    return res.data
  }

  async function send(text: string, attachments?: PromptAttachments) {
    if (!currentId.value) return
    sending.value = true
    live.value = []
    try {
      await api.prompt(currentId.value, text, attachments)
      running.value = true
      scheduleRefresh()
    } catch (e) {
      error.value = messageOf(e)
      throw e
    } finally {
      sending.value = false
    }
  }

  async function interrupt() {
    if (!currentId.value) return
    try {
      await api.interrupt(currentId.value)
    } catch (e) {
      error.value = messageOf(e)
    }
  }

  async function setModel(model: ModelRef) {
    if (!currentId.value) return
    try {
      await api.setModel(currentId.value, model)
      await refreshSession()
    } catch (e) {
      error.value = messageOf(e)
    }
  }

  async function setAgent(agent: string) {
    if (!currentId.value) return
    try {
      await api.setAgent(currentId.value, agent)
      await refreshSession()
    } catch (e) {
      error.value = messageOf(e)
    }
  }

  async function setPinned(ids: string[], scope: SessionPinScope, pinned: boolean) {
    const targets = [...new Set(ids)]
    if (!targets.length) return true
    const stamp = Date.now()
    try {
      await Promise.all(
        targets.map((id, index) => {
          const session = sessions.value.find((item) => item.id === id) ?? archivedSessions.value.find((item) => item.id === id)
          if (!session) return Promise.resolve()
          const metadata = { ...(session.metadata ?? {}) }
          const own = isRecord(metadata.wancode) ? { ...metadata.wancode } : {}
          if (pinned) own[PIN_KEYS[scope]] = stamp + index
          else delete own[PIN_KEYS[scope]]
          metadata.wancode = own
          return api.updateSession(id, { metadata })
        }),
      )
      await loadSessions()
      return true
    } catch (e) {
      error.value = messageOf(e)
      return false
    }
  }

  async function archiveMany(ids: string[], archived: boolean) {
    const targets = [...new Set(ids)]
    if (!targets.length) return true
    try {
      await Promise.all(targets.map((id) => api.updateSession(id, { archived })))
      if (archived && targets.includes(currentId.value)) closeCurrent()
      await loadSessions()
      return true
    } catch (e) {
      error.value = messageOf(e)
      return false
    }
  }

  async function rename(id: string, title: string) {
    const next = title.trim()
    if (!next) return false
    try {
      await api.updateSession(id, { title: next })
      await loadSessions()
      return true
    } catch (e) {
      error.value = messageOf(e)
      return false
    }
  }

  /**
   * 「关闭当前会话」= 离开，不是删除。
   * 会话数据仍在引擎里，侧栏点一下就回来；删除是危险动作，只留在侧栏的右键菜单。
   */
  function closeCurrent() {
    if (!currentId.value) return
    clearImageJobs()
    currentId.value = ""
    messages.value = []
    live.value = []
    diff.value = []
    error.value = ""
    running.value = false
  }

  async function removeMany(ids: string[]) {
    const targets = [...new Set(ids)]
    if (!targets.length) return true
    try {
      await Promise.all(targets.map((id) => api.deleteSession(id)))
      if (targets.includes(currentId.value)) closeCurrent()
      await loadSessions()
      return true
    } catch (e) {
      error.value = messageOf(e)
      return false
    }
  }

  async function remove(id: string) {
    return removeMany([id])
  }

  async function setRules(id: string, permissions: PermissionRule[] | null) {
    try {
      await api.updateSession(id, { permissions })
      await refreshSession()
      return true
    } catch (e) {
      error.value = messageOf(e)
      return false
    }
  }

  async function replyPermission(requestID: string, decision: PermissionDecision) {
    if (!currentId.value) return
    try {
      await api.replyPermission(currentId.value, requestID, decision)
      await refreshPermissions()
    } catch (e) {
      error.value = messageOf(e)
    }
  }

  async function replyForm(formID: string, answer: Record<string, unknown>) {
    if (!currentId.value) return
    try {
      await api.replyForm(currentId.value, formID, answer)
      await refreshForms()
    } catch (e) {
      error.value = messageOf(e)
    }
  }

  /**
   * 改动数据本身。开不开面板、什么时候刷新是界面（DiffPane）的事，
   * 这里不再持有一份 diffOpen——两处真相迟早会打架。
   */
  async function reloadDiff() {
    if (!currentId.value) return
    diffLoading.value = true
    try {
      diff.value = (await api.getDiff(currentId.value)).data
    } catch (e) {
      error.value = messageOf(e)
    } finally {
      diffLoading.value = false
    }
  }

  function scheduleRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      void refreshAll()
    }, 250)
  }

  function scheduleSessions() {
    if (sessionsTimer) clearTimeout(sessionsTimer)
    sessionsTimer = setTimeout(() => {
      void loadSessions()
    }, 400)
  }

  function schedulePermissions() {
    if (permissionsTimer) clearTimeout(permissionsTimer)
    permissionsTimer = setTimeout(() => {
      void refreshPermissions()
    }, 200)
  }

  function scheduleForms() {
    if (formsTimer) clearTimeout(formsTimer)
    formsTimer = setTimeout(() => {
      void refreshForms()
    }, 200)
  }

  function handleEvent(event: OcEvent) {
    const data = (event.data ?? {}) as Record<string, unknown>
    const sessionID = typeof data.sessionID === "string" ? data.sessionID : ""

    if (/^session\.(created|deleted|updated|archived|unarchived|renamed)$/.test(event.type) || event.type === "session.metadata.updated") {
      scheduleSessions()
    }

    if (sessionID) applyStreamEvent(event, sessionID)

    if (sessionID && sessionID === currentId.value) {
      if (event.type === "session.execution.started") running.value = true
      if (/^session\.execution\.(succeeded|failed|interrupted|cancelled|error)$/.test(event.type)) {
        running.value = false
        scheduleSessions()
      }
      if (event.type.startsWith("session.")) scheduleRefresh()
    }

    if (/permission/i.test(event.type)) schedulePermissions()
    if (/form/i.test(event.type)) scheduleForms()
  }

  return {
    sessions,
    archivedSessions,
    currentId,
    current,
    messages,
    orderedMessages,
    running,
    sending,
    imageGenerating,
    permissions,
    pendingPermission,
    forms,
    pendingForm,
    diff,
    diffLoading,
    error,
    liveParts,
    liveMessageId,
    loadSessions,
    selectSession,
    createSession,
    closeCurrent,
    send,
    interrupt,
    rename,
    remove,
    removeMany,
    setPinned,
    archiveMany,
    setRules,
    setModel,
    setAgent,
    replyPermission,
    replyForm,
    reloadDiff,
    refreshAll,
    refreshImageJobs,
    handleEvent,
  }
})
