<script setup lang="ts">
// 输入框：原生 Vue 重写（原来是 LeiBox deep-agent-composer 的 React 岛）。
// 左簇 = +（模式 / 技能）、📎（附件）、权限 chip；右簇 = 思考档位、模型、发送/停止。
// 参考图里「模式选择」从下沿胶囊挪进了 + 里面，点开像模型选择那样出二级面板。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { api } from "../api/client"
import type { ModelRef, PromptAttachments, SkillInfo } from "../api/types"
import { LEGACY_EFFORT_IDS, buildEffortOptions, nearestEffortId, nearestEffortIndex } from "../composables/effort"
import { useAppStore } from "../stores/app"
import { useSessionsStore } from "../stores/sessions"
import LottieIcon, { type LottieSource } from "./LottieIcon.vue"
import ReasoningEffortSlider from "./ReasoningEffortSlider.vue"
import paperclip from "react-useanimations/lib/paperclip"
import code from "react-useanimations/lib/code"
import target from "react-useanimations/lib/target"
import terminal from "react-useanimations/lib/terminal"
import tool from "react-useanimations/lib/tool"

const store = useSessionsStore()
const app = useAppStore()

const text = ref("")
const taRef = ref<HTMLTextAreaElement | null>(null)
const files = ref<{ uri: string; name: string; dir: boolean }[]>([])
const pickedSkills = ref<string[]>([])

const plusOpen = ref(false)
const attachOpen = ref(false)
const modelOpen = ref(false)
const thinkingOpen = ref(false)
const permissionOpen = ref(false)
/** + 弹层当前展开的分类（一级列表 → 右侧二级浮层） */
const plusSection = ref<"mode" | "skill">("mode")
const plusRoot = ref<HTMLDivElement | null>(null)
const attachRoot = ref<HTMLDivElement | null>(null)
const permissionBtn = ref<HTMLButtonElement | null>(null)
/** 权限 chip 在卡片里的实际左偏移：弹层贴着它开，而不是跟模型菜单一起右对齐 */
const permissionLeft = ref(12)

const shell = computed(() => (typeof window !== "undefined" ? window.wancodeShell : undefined))

// —— 模型：可读名 ↔ providerID/id ——
// 引擎给的 name 可能重名，也可能长到在窄按钮里折行。规则：重名才带 provider 消歧；
// 截断后仍然不撞名才截，否则保留全名宁可折行——选错模型比难看严重。
const MAX_LABEL = 14
const clip = (value: string) => (value.length > MAX_LABEL ? value.slice(0, MAX_LABEL - 1) + "…" : value)

const labeled = computed(() => {
  const counts = new Map<string, number>()
  for (const m of app.models) {
    const base = m.name || m.id
    counts.set(base, (counts.get(base) ?? 0) + 1)
  }
  const full = app.models.map((m) => {
    const base = m.name || m.id
    return (counts.get(base) ?? 0) > 1 ? `${base}（${m.providerID}）` : base
  })
  const clipped = new Map<string, number>()
  for (const name of full) clipped.set(clip(name), (clipped.get(clip(name)) ?? 0) + 1)
  return app.models.map((m, index) => ({
    label: clipped.get(clip(full[index])) === 1 ? clip(full[index]) : full[index],
    providerID: m.providerID,
    id: m.id,
    variants: m.variants ?? [],
  }))
})

const currentRef = computed<ModelRef | null>(() => store.current?.model ?? app.defaultModel ?? null)
const currentModel = computed(() =>
  labeled.value.find((m) => m.providerID === currentRef.value?.providerID && m.id === currentRef.value?.id),
)
const currentLabel = computed(() => {
  const ref = currentRef.value
  if (!ref) return ""
  return currentModel.value?.label ?? `${ref.providerID}/${ref.id}`
})

// —— 思考档位：档数与标签来自当前模型的真实 variants ——
// 旧版本只存了 simple/medium/deep，这里迁移成真实 variant id 后按语义就近迁移到新模型。
function loadPreferredEffort() {
  const saved = localStorage.getItem("wancode.effort")
  if (saved) return saved
  const legacy = localStorage.getItem("wancode.thinking")
  return (legacy && LEGACY_EFFORT_IDS[legacy]) || "medium"
}

const preferredEffort = ref(loadPreferredEffort())
const effortOptions = computed(() => buildEffortOptions(currentModel.value?.variants))
const hasVariants = computed(() => effortOptions.value.length > 1)
const effortIndex = computed(() => {
  const current = currentRef.value?.variant
  if (current) {
    const index = effortOptions.value.findIndex((option) => option.id === current)
    if (index >= 0) return index
  }
  return nearestEffortIndex(effortOptions.value, preferredEffort.value)
})
const effortLabel = computed(
  () => effortOptions.value[effortIndex.value]?.label ?? currentRef.value?.variant ?? "",
)

async function chooseModel(item: (typeof labeled.value)[number]) {
  modelOpen.value = false
  await store.setModel({
    providerID: item.providerID,
    id: item.id,
    variant: nearestEffortId(item.variants, preferredEffort.value),
  })
}

async function chooseEffort(index: number) {
  const option = effortOptions.value[index]
  if (!option) return
  preferredEffort.value = option.id
  localStorage.setItem("wancode.effort", option.id)
  localStorage.removeItem("wancode.thinking")
  const current = currentRef.value
  if (!current) return
  await store.setModel({ ...current, variant: option.id })
}

// —— 模式 / 技能 ——
// 模式 = 可见的 primary agent（实测 build / plan）；
// 技能来自 /api/skill（location 维度），选中后作为 skills[] 附在下一条消息上。
const modes = computed(() => app.agents.filter((a) => !a.hidden && a.mode === "primary"))
const currentMode = computed(() => store.current?.agent ?? modes.value[0]?.id ?? "")
const MODE_ICON: Record<string, LottieSource> = { build: code, plan: target }
const MODE_LABEL: Record<string, string> = { build: "执行模式", plan: "规划模式" }
const iconForMode = (id: string): LottieSource => MODE_ICON[id] ?? terminal
const labelForMode = (id: string, fallback?: string) => MODE_LABEL[id] ?? fallback ?? id

const skills = ref<SkillInfo[]>([])
async function loadSkills() {
  const dir = store.current?.location.directory
  if (!dir) {
    skills.value = []
    return
  }
  try {
    skills.value = (await api.listSkills(dir)).data
  } catch {
    // 这个工作区没有技能目录就是空的，不报错也不留假条目
    skills.value = []
  }
}
watch(() => store.current?.location.directory, loadSkills, { immediate: true })

async function selectMode(id: string) {
  plusOpen.value = false
  focusInput()
  if (id === currentMode.value) return
  await store.setAgent(id)
}

function toggleIn(list: string[], value: string) {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value]
}

const plusSections = computed(() => {
  const all: { id: "mode" | "skill"; label: string; icon: LottieSource; count: number }[] = [
    { id: "mode", label: "模式", icon: iconForMode(currentMode.value), count: modes.value.length },
    { id: "skill", label: "技能", icon: tool, count: skills.value.length },
  ]
  return all.filter((s) => s.count > 0)
})

// —— 弹层互斥、键盘与焦点 ——
// 五个浮层同一时刻只开一个；Escape 逐层退出，关闭后把焦点还给输入框。
type PopName = "plus" | "attach" | "model" | "permission" | "thinking"

function popRef(name: PopName) {
  if (name === "plus") return plusOpen
  if (name === "attach") return attachOpen
  if (name === "model") return modelOpen
  if (name === "permission") return permissionOpen
  return thinkingOpen
}

function togglePop(name: PopName) {
  const target = popRef(name)
  const next = !target.value
  for (const other of ["plus", "attach", "model", "permission", "thinking"] as PopName[]) popRef(other).value = false
  target.value = next
  if (!next) return
  if (name === "plus") {
    plusSection.value = plusSections.value[0]?.id ?? "mode"
    void nextTick(() => plusGroupButtons()[0]?.focus())
  }
  if (name === "attach") void nextTick(() => attachButtons()[0]?.focus())
  if (name === "permission") {
    permissionLeft.value = Math.max(8, permissionBtn.value?.offsetLeft ?? 12)
  }
}

/** 鼠标点一级行时把焦点也落过去，后续方向键从眼前这一行继续走 */
function focusSection(id: typeof plusSection.value, event: MouseEvent) {
  plusSection.value = id
  ;(event.currentTarget as HTMLElement | null)?.focus()
}

function plusGroupButtons() {
  return Array.from(plusRoot.value?.querySelectorAll<HTMLButtonElement>(".plus-row") ?? [])
}

function plusOptionButtons() {
  return Array.from(plusRoot.value?.querySelectorAll<HTMLButtonElement>(".plus-sub .opt-row") ?? [])
}

function attachButtons() {
  return Array.from(attachRoot.value?.querySelectorAll<HTMLButtonElement>(".opt-row") ?? [])
}

function closePlusToInput() {
  plusOpen.value = false
  focusInput()
}

function onPlusKeydown(event: KeyboardEvent) {
  if (!plusOpen.value) return
  const target = event.target as HTMLElement | null
  const inSub = Boolean(target?.closest?.(".plus-sub"))
  const inGroup = Boolean(target?.closest?.(".plus-row"))
  const buttons = inSub ? plusOptionButtons() : plusGroupButtons()

  if (event.key === "Escape") {
    if (inSub) {
      plusGroupButtons()
        .find((button) => button.dataset.section === plusSection.value)
        ?.focus()
      event.preventDefault()
      event.stopPropagation()
      return
    }
    closePlusToInput()
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (event.key === "ArrowRight" && inGroup) {
    plusOptionButtons()[0]?.focus()
    event.preventDefault()
    return
  }

  if (event.key === "ArrowLeft" && inSub) {
    plusGroupButtons()
      .find((button) => button.dataset.section === plusSection.value)
      ?.focus()
    event.preventDefault()
    return
  }

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!buttons.length) return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === "ArrowDown" ? 1 : -1
    const next = buttons[(index + delta + buttons.length) % buttons.length]
    next?.focus()
    if (inGroup && next?.dataset.section) plusSection.value = next.dataset.section as typeof plusSection.value
    event.preventDefault()
  }
}

function onAttachKeydown(event: KeyboardEvent) {
  if (!attachOpen.value) return
  if (event.key === "Escape") {
    attachOpen.value = false
    focusInput()
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
  const buttons = attachButtons()
  if (!buttons.length) return
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.key === "ArrowDown" ? 1 : -1
  buttons[(index + delta + buttons.length) % buttons.length]?.focus()
  event.preventDefault()
}

// —— 权限 chip ——
// 会话级规则集就是 session.permissions（2.3.2 契约里 Session.Info 有这个字段，PATCH 也写得动）。
// 三档预设都落在真实规则上，不自造前端状态；规则集认不出来就显示「自定义」，且不可点。
type Rule = { action: string; resource: string; effect: "allow" | "ask" | "deny" }

const PERMISSION_PRESETS: { id: string; label: string; note: string; rules: Rule[] | null }[] = [
  { id: "ask", label: "请求批准", note: "跟随模式默认，动手前先问", rules: null },
  {
    id: "edits",
    label: "自动接受编辑",
    note: "改文件不再逐条确认，其余仍然问",
    rules: [
      { action: "edit", resource: "*", effect: "allow" },
      { action: "read", resource: "*", effect: "allow" },
    ],
  },
  { id: "all", label: "完全访问", note: "本会话内不再询问", rules: [{ action: "*", resource: "*", effect: "allow" }] },
]

const currentPermission = computed(() => {
  const rules = store.current?.permissions
  if (!rules || !rules.length) return PERMISSION_PRESETS[0]
  if (rules.some((r) => r.action === "*" && r.effect === "allow")) return PERMISSION_PRESETS[2]
  if (rules.some((r) => r.action === "edit" && r.effect === "allow")) return PERMISSION_PRESETS[1]
  return { id: "custom", label: "自定义权限", note: `本会话已有 ${rules.length} 条规则`, rules: null }
})

async function choosePermission(preset: (typeof PERMISSION_PRESETS)[number]) {
  permissionOpen.value = false
  if (preset.id === "custom" || !store.currentId) return
  await store.setRules(store.currentId, preset.rules)
}

// —— 附件 ——
const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p
const looksLikeDir = (p: string) => /[\\/]$/.test(p)

/** Windows 绝对路径 → file:// URI。
 *  盘符里的冒号不转义：file:///D%3A/x 虽然也是合法 URI，但引擎那边按 pathname 取路径时会多绕一层，
 *  上游自己的写法就是 file:///d:/path。空格与中文这些仍然逐段百分号编码。 */
function toFileUri(path: string) {
  const slashed = path.replace(/\\/g, "/")
  const body = slashed.startsWith("/") ? slashed.slice(1) : slashed
  return "file:///" + body.split("/").map((seg) => encodeURIComponent(seg).replace(/%3A/gi, ":")).join("/")
}

async function pickFiles(mode: "file" | "directory") {
  attachOpen.value = false
  const res = await shell.value?.pickPaths(mode)
  if (!res?.ok) {
    focusInput()
    return
  }
  for (const p of res.paths) {
    const uri = toFileUri(p)
    if (files.value.some((f) => f.uri === uri)) continue
    files.value.push({ uri, name: baseName(p), dir: looksLikeDir(p) })
  }
  focusInput()
}

function removeFile(index: number) {
  files.value.splice(index, 1)
}

// —— 发送 ——
const canSend = computed(() => Boolean(text.value.trim()) && !store.sending && Boolean(store.currentId) && app.connected)

function buildAttachments(): PromptAttachments | undefined {
  const a: PromptAttachments = {}
  if (files.value.length) a.files = files.value.map((f) => ({ uri: f.uri, name: f.name }))
  if (pickedSkills.value.length) a.skills = pickedSkills.value.map((id) => ({ id }))
  return a.files || a.skills ? a : undefined
}

async function submit() {
  const body = text.value.trim()
  if (!body || !canSend.value) return
  const attachments = buildAttachments()
  text.value = ""
  files.value = []
  pickedSkills.value = []
  await nextTick()
  grow()
  await store.send(body, attachments).catch(() => undefined)
  focusInput()
}

function stop() {
  void store.interrupt()
}

// —— 输入框本体 ——
function grow() {
  const el = taRef.value
  if (!el) return
  el.style.height = "auto"
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`
}

function focusInput() {
  void nextTick(() => taRef.value?.focus())
}

function onEnter(event: KeyboardEvent) {
  // 中文输入法回车是选词，不能当发送
  if (event.isComposing || event.shiftKey) return
  event.preventDefault()
  void submit()
}

const usage = computed(() => {
  const tokens = store.current?.tokens
  if (!tokens) return ""
  const total = tokens.input + tokens.output
  if (total <= 0) return ""
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k tokens` : `${total} tokens`
})

const disabled = computed(() => !app.connected || !store.currentId)

function closeAll() {
  plusOpen.value = false
  attachOpen.value = false
  modelOpen.value = false
  permissionOpen.value = false
  thinkingOpen.value = false
}

// 换会话就丢掉上一条的临时附件，免得把 A 项目的文件带进 B 项目
watch(
  () => store.currentId,
  () => {
    files.value = []
    pickedSkills.value = []
    closeAll()
    void nextTick(grow)
  },
)

function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape") return
  // 焦点在 + / 📎 的二级浮层里时，让组件内先逐层退出（先回一级，再关）
  const target = event.target as Element | null
  if (target?.closest?.(".plus-pop, .attach-pop")) return
  closeAll()
  // 浮层关闭后把焦点还给输入框，否则焦点会落在被删掉的按钮上
  if (target?.closest?.(".composer-pop") || target === document.body) focusInput()
}

function onPointerDown(event: PointerEvent) {
  if (!(plusOpen.value || attachOpen.value || modelOpen.value || permissionOpen.value || thinkingOpen.value)) return
  const target = event.target as Element | null
  if (target?.closest(".composer-pop, .bar-btn, .bar-chip")) return
  closeAll()
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown, true)
  window.addEventListener("pointerdown", onPointerDown, true)
  grow()
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true)
  window.removeEventListener("pointerdown", onPointerDown, true)
})

watch(text, grow)
</script>

<template>
  <div class="composer">
    <div class="composer-box" :class="{ 'is-running': store.running }">
      <div v-if="files.length || pickedSkills.length" class="composer-attachments">
        <span v-for="(f, i) in files" :key="f.uri" class="att-chip" :title="f.uri">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path v-if="f.dir" d="M2 4.5 A1.5 1.5 0 0 1 3.5 3 H6 L7.5 4.5 H12.5 A1.5 1.5 0 0 1 14 6 V11 A1.5 1.5 0 0 1 12.5 12.5 H3.5 A1.5 1.5 0 0 1 2 11 Z" />
            <path v-else d="M4 2 H9 L12.5 5.5 V14 H4 Z M9 2 V5.5 H12.5" />
          </svg>
          <span class="att-name">{{ f.name }}</span>
          <button type="button" class="att-x" :aria-label="`移除 ${f.name}`" @click="removeFile(i)">×</button>
        </span>
        <span v-for="s in skills.filter((x) => pickedSkills.includes(x.id))" :key="s.id" class="att-chip is-extra">
          <span class="att-name">技能 {{ s.name }}</span>
          <button type="button" class="att-x" :aria-label="`移除技能 ${s.name}`" @click="pickedSkills = pickedSkills.filter((x) => x !== s.id)">×</button>
        </span>
      </div>

      <textarea
        ref="taRef"
        v-model="text"
        rows="1"
        :disabled="disabled"
        placeholder="尽管问…"
        aria-label="给 WanCode 发消息"
        @keydown.enter="onEnter"
        @input="grow"
      />

      <div class="composer-bar">
        <div class="bar-left">
          <button
            v-if="plusSections.length"
            type="button"
            class="bar-btn"
            :class="{ 'is-on': plusOpen }"
            title="添加"
            aria-label="添加"
            :aria-expanded="plusOpen"
            @mousedown.prevent
            @click="togglePop('plus')"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" class="plus-glyph"><path d="M8 3.5 V12.5 M3.5 8 H12.5" /></svg>
          </button>

          <button
            v-if="shell"
            type="button"
            class="bar-btn"
            :class="{ 'is-on': attachOpen }"
            title="添加文件或文件夹"
            aria-label="添加文件或文件夹"
            :aria-expanded="attachOpen"
            @mousedown.prevent
            @click="togglePop('attach')"
          >
            <LottieIcon :source="paperclip" :size="15" trigger="hover" />
          </button>

          <button
            ref="permissionBtn"
            type="button"
            class="bar-chip"
            :class="{ 'is-on': permissionOpen }"
            :aria-expanded="permissionOpen"
            @mousedown.prevent
            @click="togglePop('permission')"
          >
            {{ currentPermission.label }}
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 4 L5 7 L8 4" /></svg>
          </button>
        </div>

        <div class="bar-right">
          <span v-if="store.running" class="bar-state">正在执行…</span>

          <button v-if="hasVariants" type="button" class="bar-chip" :class="{ 'is-on': thinkingOpen }" @mousedown.prevent @click="togglePop('thinking')">
            {{ effortLabel }}
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 4 L5 7 L8 4" /></svg>
          </button>

          <button type="button" class="bar-chip is-model" :class="{ 'is-on': modelOpen }" @mousedown.prevent @click="togglePop('model')">
            {{ currentLabel || "选择模型" }}
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 4 L5 7 L8 4" /></svg>
          </button>

          <button v-if="!store.running" type="button" class="send-btn" :disabled="!canSend" title="发送（Enter）" aria-label="发送" @click="submit">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5 V3.5 M4 7.5 L8 3.5 L12 7.5" /></svg>
          </button>
          <button v-else type="button" class="send-btn is-stop" title="停止" aria-label="停止" @click="stop">
            <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.5" y="4.5" width="7" height="7" rx="1.5" /></svg>
          </button>
        </div>
      </div>

      <!-- + 二级菜单：一级是模式/技能，二级浮层贴着展开各自的选项 -->
      <div
        v-if="plusOpen"
        ref="plusRoot"
        class="composer-pop plus-pop"
        role="menu"
        aria-label="添加"
        @keydown="onPlusKeydown"
      >
        <div v-for="s in plusSections" :key="s.id" class="plus-row-wrap">
          <button
            type="button"
            class="plus-row"
            :class="{ 'is-on': plusSection === s.id }"
            :data-section="s.id"
            :aria-expanded="plusSection === s.id"
            aria-haspopup="menu"
            @mousedown.prevent
            @mouseenter="plusSection = s.id"
            @focus="plusSection = s.id"
            @click="focusSection(s.id, $event)"
          >
            <LottieIcon :source="s.icon" :size="15" trigger="hover" />
            <span>{{ s.label }}</span>
            <svg class="plus-caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M4 2 L7 5 L4 8" /></svg>
          </button>

          <div v-if="plusSection === s.id" class="plus-sub" role="menu" :aria-label="s.label">
            <template v-if="s.id === 'mode'">
              <div class="plus-title">任务模式</div>
              <button
                v-for="m in modes"
                :key="m.id"
                type="button"
                class="opt-row"
                :class="{ 'is-active': m.id === currentMode }"
                @mousedown.prevent
                @click="selectMode(m.id)"
              >
                <LottieIcon :source="iconForMode(m.id)" :size="16" trigger="click" />
                <span class="opt-main">
                  <span class="opt-name">{{ labelForMode(m.id, m.name) }}</span>
                  <span class="opt-desc">{{ m.description || "—" }}</span>
                </span>
                <svg v-if="m.id === currentMode" class="opt-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 L6.5 12 L13 4.5" /></svg>
              </button>
            </template>

            <template v-else>
              <div class="plus-title">技能<span class="plus-note">只附在本条消息上</span></div>
              <button
                v-for="skill in skills"
                :key="skill.id"
                type="button"
                class="opt-row"
                :class="{ 'is-active': pickedSkills.includes(skill.id) }"
                @mousedown.prevent
                @click="pickedSkills = toggleIn(pickedSkills, skill.id)"
              >
                <LottieIcon :source="tool" :size="16" trigger="hover" />
                <span class="opt-main">
                  <span class="opt-name">{{ skill.name }}</span>
                  <span class="opt-desc">{{ skill.description || "—" }}</span>
                </span>
                <svg v-if="pickedSkills.includes(skill.id)" class="opt-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 L6.5 12 L13 4.5" /></svg>
              </button>
            </template>
          </div>
        </div>
      </div>

      <!-- 📎 二级菜单：先选文件还是文件夹，再打开对应模式的系统选择框 -->
      <div
        v-if="attachOpen"
        ref="attachRoot"
        class="composer-pop attach-pop"
        role="menu"
        aria-label="添加文件或文件夹"
        @keydown="onAttachKeydown"
      >
        <div class="pop-title">添加到上下文</div>
        <button type="button" class="opt-row is-compact" role="menuitem" @mousedown.prevent @click="pickFiles('file')">
          <span class="opt-name">添加文件…</span>
          <span class="opt-badge">可多选</span>
        </button>
        <button type="button" class="opt-row is-compact" role="menuitem" @mousedown.prevent @click="pickFiles('directory')">
          <span class="opt-name">添加文件夹…</span>
          <span class="opt-badge">可多选</span>
        </button>
      </div>

      <div v-if="modelOpen" class="composer-pop list-pop" role="menu" aria-label="模型">
        <div class="pop-title">模型</div>
        <button
          v-for="m in labeled"
          :key="`${m.providerID}/${m.id}`"
          type="button"
          class="opt-row is-compact"
          :class="{ 'is-active': m.providerID === currentRef?.providerID && m.id === currentRef?.id }"
          @click="chooseModel(m)"
        >
          <span class="opt-name">{{ m.label }}</span>
          <span v-if="m.variants.length > 1" class="opt-badge">{{ m.variants.length }} 档</span>
          <svg v-if="m.providerID === currentRef?.providerID && m.id === currentRef?.id" class="opt-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 L6.5 12 L13 4.5" /></svg>
        </button>
        <div v-if="!labeled.length" class="pop-empty">还没拿到模型目录</div>
      </div>

      <div v-if="thinkingOpen" class="composer-pop effort-pop" aria-label="思考档位">
        <ReasoningEffortSlider
          :options="effortOptions"
          :model-value="effortIndex"
          @change="chooseEffort"
        />
      </div>

      <div
        v-if="permissionOpen"
        class="composer-pop list-pop permission-pop"
        :style="{ left: `${permissionLeft}px` }"
        role="menu"
        aria-label="权限"
      >
        <div class="pop-title">这个会话的权限</div>
        <button
          v-for="p in PERMISSION_PRESETS"
          :key="p.id"
          type="button"
          class="opt-row"
          :class="{ 'is-active': p.id === currentPermission.id }"
          @click="choosePermission(p)"
        >
          <span class="opt-main">
            <span class="opt-name">{{ p.label }}</span>
            <span class="opt-desc">{{ p.note }}</span>
          </span>
          <svg v-if="p.id === currentPermission.id" class="opt-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 L6.5 12 L13 4.5" /></svg>
        </button>
      </div>
    </div>

    <div v-if="usage" class="composer-tray">
      <span class="composer-usage">{{ usage }}</span>
    </div>
    <div v-if="store.error" class="composer-error">{{ store.error }}</div>
  </div>
</template>

<style scoped>
/* 卡片是弹层的定位父级 */
.composer-box {
  position: relative;
}

.composer-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 2px 0;
}

.att-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 260px;
  padding: 3px 4px 3px 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-pill);
  background: var(--bg-panel);
  color: var(--text-dim);
  font-size: var(--fs-micro);
}

.att-chip.is-extra {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border));
  color: var(--text);
}

.att-chip svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.2;
  stroke-linejoin: round;
  flex: none;
}

.att-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.att-x {
  border: 0;
  background: transparent;
  color: var(--text-faint);
  font-size: 13px;
  line-height: 1;
  padding: 0 3px;
  cursor: pointer;
  border-radius: var(--r-sm);
}

.att-x:hover {
  color: var(--red);
  background: var(--bg-hover);
}

/* —— 下工具条 —— */
.composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding-top: 2px;
}

.bar-left,
.bar-right {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.bar-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--r-pill);
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  transition:
    color var(--dur-1) var(--ease),
    border-color var(--dur-1) var(--ease),
    background var(--dur-1) var(--ease);
}

.bar-btn:hover,
.bar-btn.is-on {
  color: var(--text);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
  background: var(--bg-hover);
}

/* + 展开时转成 ×：比换一份图标数据稳，也不会停在动画半程 */
.plus-glyph {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  transition: transform var(--dur-2) var(--ease);
}

.bar-btn.is-on .plus-glyph {
  transform: rotate(45deg);
}

.bar-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  max-width: 220px;
  padding: 0 var(--sp-2);
  border: 1px solid transparent;
  border-radius: var(--r-pill);
  background: transparent;
  color: var(--text-dim);
  font-family: inherit;
  font-size: var(--fs-caption);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition:
    color var(--dur-1) var(--ease),
    background var(--dur-1) var(--ease);
}

.bar-chip:hover,
.bar-chip.is-on {
  color: var(--text);
  background: var(--bg-hover);
}

.bar-chip svg {
  width: 9px;
  height: 9px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  flex: none;
  opacity: 0.7;
}

.bar-state {
  color: var(--text-faint);
  font-size: var(--fs-micro);
  margin-right: var(--sp-1);
}

.send-btn {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--accent);
  color: var(--accent-fg);
  cursor: pointer;
  transition: opacity var(--dur-1) var(--ease);
}

.send-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.send-btn svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.send-btn.is-stop {
  background: var(--bg-hover);
  color: var(--text);
}

/* —— 弹层：都开在工具条上方 —— */
.composer-pop {
  position: absolute;
  bottom: 42px;
  z-index: 30;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-md);
  background: var(--bg-panel);
  box-shadow: var(--shadow-pop);
  animation: pop-in var(--dur-2) var(--ease) both;
}

/* 一级：窄窄一列；二级贴着当前分组向右浮出 */
.plus-pop {
  left: var(--sp-2);
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 168px;
  padding: var(--sp-1);
}

.plus-row-wrap {
  position: relative;
}

.plus-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  width: 100%;
  padding: 6px var(--sp-2);
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-dim);
  font-family: inherit;
  font-size: var(--fs-caption);
  text-align: left;
  cursor: pointer;
}

.plus-row:hover,
.plus-row.is-on {
  color: var(--text);
  background: var(--bg-hover);
}

.plus-caret {
  width: 9px;
  height: 9px;
  margin-left: auto;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  opacity: 0.5;
}

/* 二级浮层：向上展开（输入框贴着窗口底），左侧留透明悬停桥避免闪断 */
.plus-sub {
  position: absolute;
  bottom: -5px;
  left: calc(100% + 7px);
  z-index: 31;
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: min(360px, calc(100vw - 220px));
  max-height: 320px;
  overflow-y: auto;
  padding: var(--sp-1);
  border: 1px solid var(--border-strong);
  border-radius: var(--r-md);
  background: var(--bg-panel);
  box-shadow: var(--shadow-pop);
  animation: pop-in var(--dur-2) var(--ease) both;
}

.plus-sub::before {
  content: "";
  position: absolute;
  top: 0;
  left: -7px;
  width: 7px;
  height: 100%;
}

.plus-title {
  padding: 4px var(--sp-2) 6px;
  color: var(--text-faint);
  font-size: var(--fs-micro);
  letter-spacing: 0.4px;
}

.plus-note {
  margin-left: var(--sp-2);
  opacity: 0.8;
}

/* 📎 的二级菜单：挨着回形针往上开 */
.attach-pop {
  left: 40px;
  width: 224px;
  padding: var(--sp-1);
  display: flex;
  flex-direction: column;
  gap: 1px;
}

/* 权限 chip 在左簇，弹层贴着它左对齐；模型/档位在右簇，继续右对齐 */
.permission-pop {
  right: auto;
  width: min(300px, calc(100% - 32px));
}

.effort-pop {
  right: var(--sp-2);
  width: min(348px, calc(100vw - 40px));
  overflow: visible;
}

.list-pop {
  right: var(--sp-2);
  width: min(300px, 90%);
  padding: var(--sp-1);
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 320px;
  overflow-y: auto;
}

.pop-title {
  padding: 4px var(--sp-2) 6px;
  color: var(--text-faint);
  font-size: var(--fs-micro);
}

.pop-empty {
  padding: var(--sp-3);
  color: var(--text-faint);
  font-size: var(--fs-caption);
}

.opt-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 7px var(--sp-2);
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: var(--fs-caption);
  text-align: left;
  cursor: pointer;
}

.opt-row:hover {
  background: var(--bg-hover);
}

.opt-row.is-active {
  background: var(--accent-soft);
}

.opt-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.opt-name {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.opt-desc {
  color: var(--text-faint);
  font-size: var(--fs-micro);
  line-height: 1.45;
  white-space: normal;
}

.opt-badge {
  margin-left: auto;
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: var(--fs-micro);
}

.opt-check {
  width: 14px;
  height: 14px;
  margin-left: auto;
  flex: none;
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 用量贴在卡片下沿右侧，跟工具条读起来是一组 */
.composer-tray {
  width: 100%;
  max-width: 860px;
  display: flex;
  justify-content: flex-end;
  padding: 0 var(--sp-3);
}

.composer-usage {
  color: var(--text-faint);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
}
</style>
