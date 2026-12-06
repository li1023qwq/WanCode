<script setup lang="ts">
// 表单对话框：agent 主动发起的表单（要 API Key、要用户挑方案）。
//
// 表单提交遵循引擎契约：默认值优先，其次按类型给空值；
// 提交时跳过空值，必填项没填就拦下来提示。
// 额外支持字符串字段的下拉选项与条件显示：
//   - 字符串字段带 options 时按下拉渲染（契约里 StringField.options）
//   - when 条件：另一个字段等于（或不等于）某个值时才显示这个字段
import { computed, reactive, ref, watch } from 'vue'
import Icon from './Icon.vue'
import SelectMenu from './SelectMenu.vue'
import { useForms, type FormField, type FormValue, type FormWhen } from '../composables/forms'
import { friendlyError } from '../composables/errors'

const { pendingForm, replyForm, cancelForm } = useForms()

const values = reactive<Record<string, FormValue>>({})
/** 多选里 custom 字段的手填内容。 */
const drafts = reactive<Record<string, string>>({})
const busy = ref(false)
const error = ref('')

/** 表单里出现的字段：隐藏的与 external 的（去外部完成）不进界面。 */
const fields = computed<FormField[]>(() =>
  (pendingForm.value?.fields ?? []).filter((f) => !f.hidden && f.type !== 'external'),
)

/** 当前该显示的字段：条件不满足的也不显示。 */
const visibleFields = computed<FormField[]>(() => fields.value.filter((f) => (f.when ?? []).every(whenOk)))

// 换了一张表单：所有值重来一遍。
watch(
  () => pendingForm.value?.id,
  () => {
    error.value = ''
    for (const key of Object.keys(values)) delete values[key]
    for (const key of Object.keys(drafts)) delete drafts[key]
    for (const field of pendingForm.value?.fields ?? []) {
      const def = field.default
      if (def !== undefined && def !== null) {
        values[field.key] = def as FormValue
      } else if (field.type === 'multiselect') {
        values[field.key] = []
      } else if (field.type === 'boolean') {
        values[field.key] = false
      } else {
        values[field.key] = ''
      }
    }
  },
  { immediate: true },
)

/** 两个值算不算相等：数字与字符串按文本比，数组按交集比。 */
function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(b)) {
    if (!Array.isArray(a)) return false
    return b.some((x) => a.some((y) => String(y) === String(x)))
  }
  if (Array.isArray(a)) return a.some((x) => String(x) === String(b))
  if (a === undefined || a === null) return b === undefined || b === null || b === ''
  return String(a) === String(b)
}

function whenOk(when: FormWhen): boolean {
  const equal = sameValue(values[when.key], when.value)
  return when.op === 'neq' ? !equal : equal
}

/** 字符串字段的格式提示 → 原生 input 的 type。 */
const INPUT_TYPES: Record<string, string> = {
  email: 'email',
  uri: 'url',
  url: 'url',
  date: 'date',
  'date-time': 'datetime-local',
  time: 'time',
}

function inputType(field: FormField): string {
  return INPUT_TYPES[field.format ?? ''] ?? 'text'
}

/** 字符串字段带选项、且不允许自定义时，渲染成下拉。 */
function isSelect(field: FormField): boolean {
  return field.type === 'string' && field.options.length > 0 && !field.custom
}

/** 自定义字符串的候选项列表 id；没有就返回 undefined（属性会被省略）。 */
function datalistId(field: FormField): string | undefined {
  if (field.type !== 'string' || !field.custom || !field.options.length) return undefined
  return `form-list-${field.key}`
}

/** 数值上下限：引擎可能给 "Infinity" 这种字符串，取不到就当没有。 */
function numOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function isChecked(field: FormField, value: string): boolean {
  const current = values[field.key]
  return Array.isArray(current) && current.includes(value)
}

function onOptionToggle(field: FormField, value: string, checked: boolean) {
  const raw = values[field.key]
  const current = Array.isArray(raw) ? [...raw] : []
  const index = current.indexOf(value)
  if (checked && index < 0) current.push(value)
  if (!checked && index >= 0) current.splice(index, 1)
  values[field.key] = current
}

function toggleBoolean(field: FormField) {
  values[field.key] = values[field.key] !== true
}

/** 多选里自己填一项。 */
function addCustom(field: FormField) {
  const text = (drafts[field.key] ?? '').trim()
  if (!text) return
  const raw = values[field.key]
  const current = Array.isArray(raw) ? [...raw] : []
  if (!current.includes(text)) current.push(text)
  values[field.key] = current
  drafts[field.key] = ''
}

/** 表单值 → 回给引擎的答案：数字字段要转成真正的数字。 */
function toAnswer(field: FormField, value: FormValue): FormValue {
  if (field.type === 'number' || field.type === 'integer') {
    const n = Number(value)
    return Number.isFinite(n) ? n : value
  }
  return value
}

function isEmpty(value: FormValue | undefined): boolean {
  return (
    value === '' ||
    value === undefined ||
    value === null ||
    (Array.isArray(value) && value.length === 0)
  )
}

/** 字段在界面上的名字。 */
function labelOf(field: FormField): string {
  return field.title ?? field.key
}

/** 引擎给的正则在本地校验一下；正则本身坏了就不拦。 */
function patternOk(field: FormField, value: string): boolean {
  if (!field.pattern) return true
  try {
    return new RegExp(field.pattern).test(value)
  } catch {
    return true
  }
}

async function submit() {
  const form = pendingForm.value
  if (!form || busy.value) return
  const answer: Record<string, FormValue> = {}
  for (const field of visibleFields.value) {
    const value = values[field.key]
    const label = labelOf(field)
    if (field.required && isEmpty(value)) {
      error.value = `请填写「${label}」`
      return
    }
    // 字符串：长度与正则
    if (field.type === 'string' && typeof value === 'string' && value !== '') {
      if (field.min_length !== undefined && value.length < field.min_length) {
        error.value = `「${label}」至少要 ${field.min_length} 个字符`
        return
      }
      if (field.max_length !== undefined && value.length > field.max_length) {
        error.value = `「${label}」最多 ${field.max_length} 个字符`
        return
      }
      if (!patternOk(field, value)) {
        error.value = `「${label}」的格式不对`
        return
      }
    }
    // 数值：上下限
    if (field.type === 'number' || field.type === 'integer') {
      const n = Number(value)
      if (value !== '' && Number.isFinite(n)) {
        const min = numOf(field.minimum)
        const max = numOf(field.maximum)
        if (min !== undefined && n < min) {
          error.value = `「${label}」不能小于 ${min}`
          return
        }
        if (max !== undefined && n > max) {
          error.value = `「${label}」不能大于 ${max}`
          return
        }
      }
    }
    // 多选的项数上下限
    if (field.type === 'multiselect' && Array.isArray(value)) {
      const min = field.min_items ?? 0
      const max = field.max_items ?? Infinity
      if (value.length < min) {
        error.value = `「${label}」至少要选 ${min} 项`
        return
      }
      if (value.length > max) {
        error.value = `「${label}」最多选 ${max} 项`
        return
      }
    }
    if (!isEmpty(value)) answer[field.key] = toAnswer(field, value)
  }
  error.value = ''
  busy.value = true
  try {
    await replyForm(form.id, answer)
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    busy.value = false
  }
}

/** 暂不填写：这张表单作废，别把 agent 永远卡在这儿。 */
async function cancel() {
  const form = pendingForm.value
  if (!form || busy.value) return
  busy.value = true
  try {
    await cancelForm(form.id)
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="pendingForm"
      class="overlay"
      role="dialog"
      aria-modal="true"
      :aria-label="pendingForm.title || '请补充信息'"
    >
      <div class="dialog">
        <header class="head">
          <span class="badge"><Icon name="tool" :size="13" /> 需要你填写</span>
          <h3 class="title">{{ pendingForm.title || '请补充信息' }}</h3>
        </header>

        <div class="body">
          <div v-for="field in visibleFields" :key="field.key" class="field">
            <label class="label" :for="`form-${field.key}`">
              {{ field.title || field.key }}
              <span v-if="field.required" class="required">*</span>
            </label>
            <p v-if="field.description" class="desc">{{ field.description }}</p>

            <!-- 带选项的字符串字段：不能自定义时下拉 -->
            <SelectMenu
              v-if="isSelect(field)"
              :id="`form-${field.key}`"
              :model-value="(values[field.key] as string) || ''"
              :options="[
                { label: field.placeholder || '请选择', value: '' },
                ...field.options,
              ]"
              :label="field.title || field.key"
              @update:model-value="values[field.key] = $event"
            />

            <!-- 文本：能自定义时用 datelist 给建议 -->
            <input
              v-else-if="field.type === 'string'"
              :id="`form-${field.key}`"
              v-model="values[field.key]"
              class="control"
              :type="inputType(field)"
              :placeholder="field.placeholder"
              :minlength="field.min_length"
              :maxlength="field.max_length"
              :pattern="field.pattern"
              :list="datalistId(field)"
            />

            <!-- 数字 -->
            <input
              v-else-if="field.type === 'number' || field.type === 'integer'"
              :id="`form-${field.key}`"
              v-model="values[field.key]"
              class="control"
              type="number"
              :step="field.type === 'integer' ? 1 : 'any'"
              :min="numOf(field.minimum)"
              :max="numOf(field.maximum)"
              :placeholder="field.placeholder"
            />

            <!-- 开关 -->
            <button
              v-else-if="field.type === 'boolean'"
              class="switch"
              :aria-checked="values[field.key] === true"
              @click="toggleBoolean(field)"
            >
              <span class="knob" aria-hidden="true" />
              <span class="switch-text">{{ values[field.key] === true ? '是' : '否' }}</span>
            </button>

            <!-- 多选 -->
            <div v-else-if="field.type === 'multiselect'" class="checks">
              <label v-for="opt in field.options" :key="opt.value" class="check">
                <input
                  type="checkbox"
                  :value="opt.value"
                  :checked="isChecked(field, opt.value)"
                  @change="onOptionToggle(field, opt.value, ($event.target as HTMLInputElement).checked)"
                />
                <span class="check-label">{{ opt.label }}</span>
                <span v-if="opt.description" class="check-desc">{{ opt.description }}</span>
              </label>
              <p v-if="!field.options.length" class="desc">没有可选项</p>
              <!-- 能自定义：再给一个自己填的入口 -->
              <div v-if="field.custom" class="custom-add">
                <input
                  v-model="drafts[field.key]"
                  class="control"
                  placeholder="自己填一项"
                  @keyup.enter="addCustom(field)"
                />
                <button class="btn small" @click="addCustom(field)">添加</button>
              </div>
            </div>

            <!-- 自定义字符串的候选项 -->
            <datalist v-if="datalistId(field)" :id="datalistId(field)">
              <option v-for="opt in field.options" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </datalist>
          </div>

          <p v-if="!visibleFields.length" class="empty">这张表单没有要填的项。</p>
          <p v-if="error" class="error">{{ error }}</p>
        </div>

        <footer class="foot">
          <button class="btn" :disabled="busy" @click="cancel">暂不填写</button>
          <button class="btn primary" :disabled="busy" @click="submit">提交</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 32%);
  animation: fade 140ms ease;
}
.dialog {
  width: 100%;
  max-width: 480px;
  max-height: 80vh;
  overflow-y: auto;
  padding: 16px 18px 14px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  box-shadow: 0 16px 48px rgb(0 0 0 / 22%);
  animation: rise 160ms ease;
}
.head { margin-bottom: 12px; }
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--accent);
}
.title {
  margin-top: 4px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-1);
}
.body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-1);
}
.required { color: var(--danger); margin-left: 2px; }
.desc {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--text-2);
}
.control {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-1);
  font-family: inherit;
  font-size: 13px;
  user-select: text;
  outline: none;
  transition: border-color 120ms ease;
}
.control:focus { border-color: var(--accent); }
select.control { cursor: var(--cursor-pointer); }

/* 开关 */
.switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  align-self: flex-start;
  padding: 0;
  border: none;
  background: transparent;
  cursor: var(--cursor-pointer);
}
.knob {
  position: relative;
  width: 34px;
  height: 19px;
  border-radius: 999px;
  background: var(--stroke-strong);
  transition: background 140ms ease;
}
.knob::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: var(--card);
  transition: transform 140ms ease;
}
.switch[aria-checked='true'] .knob { background: var(--accent); }
.switch[aria-checked='true'] .knob::after { transform: translateX(15px); }
.switch-text { font-size: 12.5px; color: var(--text-2); }

/* 多选 */
.checks {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.check {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: var(--text-1);
  cursor: var(--cursor-pointer);
}
.check input { accent-color: var(--accent); cursor: var(--cursor-pointer); }
.check-desc { font-size: 11px; color: var(--text-3); }

/* 多选里自己填一项 */
.custom-add {
  display: flex;
  gap: 6px;
  align-items: center;
}
.custom-add .control { flex: 1; }
.btn.small {
  height: 34px;
  padding: 0 10px;
  flex: none;
}

.empty {
  font-size: 12.5px;
  color: var(--text-3);
}
.error {
  font-size: 12px;
  color: var(--danger);
}

.foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
.btn {
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: var(--cursor-pointer);
  transition: color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.btn:hover:not(:disabled) { color: var(--text-1); border-color: var(--text-3); }
.btn:disabled { opacity: 0.5; cursor: var(--cursor-default); }
.btn.primary {
  color: #fff;
  background: var(--accent);
  border-color: transparent;
}
.btn.primary:hover:not(:disabled) { color: #fff; opacity: 0.9; }

@keyframes fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
</style>
