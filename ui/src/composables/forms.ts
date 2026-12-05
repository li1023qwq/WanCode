// 待填表单：引擎 2.3.2 的 `GET /api/session/{id}/form`。
//
// 表单是 agent 主动发起的（要 API Key、要用户挑方案），用户回答后回到会话里继续。
// 这里只维护「当前会话有哪些表单待填」，渲染交给 FormDialog.vue。
//
// 注意：这里不引 engine.ts（engine 依赖这里），会话 id 一律显式传进来。
import { invoke } from '@tauri-apps/api/core'
import { computed, ref, readonly } from 'vue'

/** 表单里的一个选项。 */
export interface FormOption {
  value: string
  label: string
  description?: string
}

/** 显示条件：另一个字段等于（或不等于）某个值时才显示这个字段。 */
export interface FormWhen {
  /** 判断依据的字段 key */
  key: string
  /** eq | neq */
  op: string
  value: unknown
}

/** 字段类型：引擎契约里的六种。 */
export type FormFieldType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'multiselect'
  | 'external'

/** 表单里的一个字段。 */
export interface FormField {
  key: string
  type: FormFieldType
  title?: string
  description?: string
  required: boolean
  /** 隐藏字段不进界面，引擎仍可能用它的默认值 */
  hidden: boolean
  placeholder?: string
  options: FormOption[]
  /** 默认值，类型随 `type` 变化 */
  default?: unknown
  /** external 类型的跳转地址 */
  url?: string
  /** 字符串字段的格式提示（email / uri / date / date-time） */
  format?: string
  /** 显示条件：全满足才显示这个字段 */
  when: FormWhen[]
  /** 带选项的字段是否允许用户填自己的值 */
  custom: boolean
  /** 字符串字段的长度下限 */
  min_length?: number
  /** 字符串字段的长度上限 */
  max_length?: number
  /** 字符串字段要匹配的正则 */
  pattern?: string
  /** 数值字段的下限 */
  minimum?: unknown
  /** 数值字段的上限 */
  maximum?: unknown
  /** 多选的最少项数 */
  min_items?: number
  /** 多选的最多项数 */
  max_items?: number
}

/** 引擎要用户填的表单。 */
export interface FormInfo {
  id: string
  session_id: string
  title: string
  metadata?: unknown
  fields: FormField[]
}

/** 答案里允许的值：字符串 / 数字 / 布尔 / 字符串数组。 */
export type FormValue = string | number | boolean | string[]

const forms = ref<FormInfo[]>([])
/** 表单归属的会话：换会话要把上一张的表单清掉。 */
const sessionId = ref<string | null>(null)

/** 当前待填的表单（多张时按到达顺序逐个处理）。 */
const pendingForm = computed(() => forms.value[0] ?? null)

/** 拉一次会话的待填表单。 */
async function refresh(id?: string | null): Promise<void> {
  const target = id ?? sessionId.value
  if (!target) {
    forms.value = []
    return
  }
  try {
    const list = await invoke<FormInfo[]>('list_forms', { sessionId: target })
    // 慢一步的响应别把新会话的表单覆盖掉
    if (sessionId.value !== target) return
    forms.value = list
  } catch {
    if (sessionId.value !== target) return
    forms.value = []
  }
}

/** 绑定会话：换会话时清掉旧表单，再拉新会话的。 */
function bindSession(id: string | null): void {
  if (sessionId.value === id) return
  sessionId.value = id
  forms.value = []
  if (id) void refresh(id)
}

/** 引擎推来 form.changed（新建 / 已回答 / 已取消）：重新拉一次。 */
function onFormChanged(sid: string): void {
  if (sid !== sessionId.value) return
  void refresh(sid)
}

/** 回答表单：把答案交回引擎。 */
async function replyForm(formId: string, answer: Record<string, FormValue>): Promise<void> {
  if (!sessionId.value) return
  await invoke('reply_form', { sessionId: sessionId.value, formId, answer })
  await refresh()
}

/** 取消表单：不回答，直接作废。 */
async function cancelForm(formId: string, message?: string): Promise<void> {
  if (!sessionId.value) return
  await invoke('cancel_form', {
    sessionId: sessionId.value,
    formId,
    message: message ?? null,
  })
  await refresh()
}

export function useForms() {
  return {
    forms: readonly(forms),
    sessionId: readonly(sessionId),
    pendingForm,
    bindSession,
    onFormChanged,
    refresh,
    replyForm,
    cancelForm,
  }
}
