<script setup lang="ts">
// 输入卡：低矮的圆角卡片，输入区在上、工具条在下。
//
// 底栏布局参考 leibox 的 deep agent composer（原版 Deep Agent 对话输入框）：
//   左：附件圆形按钮 + 权限胶囊 + 上下文胶囊（+ 执行模式胶囊）
//   右：模型胶囊 + 思考强度胶囊 + 圆形上箭头发送按钮
// 点模型胶囊在卡片右上方弹浮层：模型列表 / 分隔线 / 三档推理强度滑块。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import Icon from './Icon.vue'
import EffortSlider from './EffortSlider.vue'
import FormDialog from './FormDialog.vue'
import { useEngine } from '../composables/engine'
import { useModels } from '../composables/models'
import { useSkills } from '../composables/skills'
import { buildStrength, nearestEffortId } from '../composables/effort'
import { PERMISSION_PRESETS, formatCost, formatTokens, useSession } from '../composables/session'

const { phase, busy, send, interrupt, sessionId } = useEngine()
const {
  labeledModels,
  primaryAgents,
  currentModel,
  currentAgent,
  currentLabel,
  chooseModel,
  chooseVariant,
  chooseAgent,
} = useModels()
const { currentPreset, usedTokens, contextLimit, contextPercent, cost, applyPreset } = useSession()
const { skills, loading: skillsLoading, ensure: ensureSkills } = useSkills()

const text = ref('')
/** 选中的技能：作为 `skills[]` 附在下一条消息上。 */
const selectedSkills = ref<string[]>([])

const disabled = computed(() => phase.value !== 'ready')
const placeholder = computed(() =>
  phase.value === 'starting'
    ? '正在连接 OpenCode…'
    : phase.value === 'error'
      ? '引擎未连接'
      : busy.value
        ? 'OpenCode 正在执行…'
        : '输入消息，Enter 发送，Shift + Enter 换行',
)

async function submit() {
  if (busy.value || disabled.value) return
  const value = text.value
  if (!value.trim()) return
  text.value = ''
  const payload = files.value.map((f) => ({ uri: f.uri, name: f.name }))
  const skillPayload = selectedSkills.value.map((id) => ({ id }))
  files.value = []
  selectedSkills.value = []
  await send(value, payload, skillPayload)
}

function onKeydown(event: KeyboardEvent) {
  // 中文输入法回车是选词，不能当发送
  if (event.isComposing) return
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void submit()
  }
}

// —— 模型 / 思考强度 / 执行模式 ——
// 强度档位数量与 id 全部来自当前模型自己的 variants：不同服务商的档位不一样，
// 预设三档只会在换模型时选到不存在的档位。
const EFFORT_KEY = 'wancode.effort'
const preferredEffort = ref(localStorage.getItem(EFFORT_KEY) ?? 'medium')

type Pop = 'attach' | 'permission' | 'agent'
const pop = ref<Pop | null>(null)
/** 模型浮层：模型列表 + 分隔线 + 强度滑块。 */
const panelOpen = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLTextAreaElement | null>(null)
/** 四个浮层各自的容器：方向键只在开着的那一个里面走。 */
const attachRef = ref<HTMLElement | null>(null)
const permissionRef = ref<HTMLElement | null>(null)
const agentRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)

function togglePop(name: Pop) {
  pop.value = pop.value === name ? null : name
  panelOpen.value = false
  // 技能只在浮层里出现，开了再拉
  if (pop.value === 'attach') void ensureSkills()
  // 打开就把焦点送进去：方向键才有着落，键盘用户不用去点
  if (pop.value) void nextTick(() => containerItems(openContainer())[0]?.focus())
}

function togglePanel() {
  panelOpen.value = !panelOpen.value
  pop.value = null
  if (panelOpen.value) void nextTick(() => containerItems(panelRef.value)[0]?.focus())
}

/** 焦点还给输入框：浮层里的按钮被卸载后，焦点会掉回 body，接着打字就没反应了。 */
function focusInput() {
  inputRef.value?.focus()
}

/**
 * 输入框随内容长高。
 *
 * 先把高度归零再量 scrollHeight —— 直接量的话只会变高不会变矮，
 * 删掉字以后框还留在原来的高度。封顶 180px（和 .input 的 max-height 对齐），
 * 再长就框里自己滚，不把整张卡片顶开。
 */
const MAX_INPUT_HEIGHT = 180
function grow() {
  const el = inputRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT)}px`
}

// 打字时立刻量（DOM 里的值已经是新的），程序改的 text（发完清空等）走 watch。
watch(text, () => void nextTick(grow))

/** 当前开着的浮层容器：同一时刻只开一个。 */
function openContainer(): HTMLElement | null {
  if (pop.value === 'attach') return attachRef.value
  if (pop.value === 'permission') return permissionRef.value
  if (pop.value === 'agent') return agentRef.value
  if (panelOpen.value) return panelRef.value
  return null
}

/** 浮层里能聚焦的项：模型行、选项行、档位名都是按钮。 */
function containerItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLElement>('button:not([disabled])'))
}

/**
 * 上下键在浮层里的按钮之间走。
 *
 * 焦点不在按钮上就交还给页面 —— 强度滑块自己管方向键，
 * 输入框里方向键是移动光标，都不该被这里抢走。
 */
function moveFocus(event: KeyboardEvent) {
  const items = containerItems(openContainer())
  if (!items.length) return
  const index = items.indexOf(document.activeElement as HTMLElement)
  if (index < 0) return
  const delta = event.key === 'ArrowDown' ? 1 : -1
  items[(index + delta + items.length) % items.length]?.focus()
  event.preventDefault()
}

/** 点卡片外面就收起：浮层飘在卡片上方，不点走会挡住界面。 */
function onDocClick(event: MouseEvent) {
  const inside = rootRef.value?.contains(event.target as Node)
  if (inside) return
  pop.value = null
  panelOpen.value = false
}

/** Esc 收起浮层；上下键在浮层里换项。 */
function onDocKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (!pop.value && !panelOpen.value) return
    pop.value = null
    panelOpen.value = false
    focusInput()
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') moveFocus(event)
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onDocKey)
  // 起手就把高度量准：草稿可能是长文本
  grow()
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onDocKey)
})

const currentModelEntry = computed(() => {
  const ref = currentModel.value
  if (!ref) return null
  return (
    labeledModels.value.find((m) => m.providerID === ref.providerID && m.id === ref.id) ?? null
  )
})

// —— 思考强度 ——
// 三档（简单 / 中度 / 深度）是给用户看的说法，每一档落到模型自己的真实档位上。
const strength = computed(() =>
  buildStrength(
    currentModelEntry.value?.variants,
    currentModel.value?.variant,
    preferredEffort.value,
  ),
)
/** 滑块位置：本地值，拖动时立刻跟手。 */
const strengthIndex = ref(0)
watch(
  () => strength.value.index,
  (index) => {
    if (index >= 0) strengthIndex.value = index
  },
  { immediate: true },
)
const strengthLabel = computed(
  () => strength.value.levels[strengthIndex.value]?.label ?? currentModel.value?.variant ?? '',
)
const strengthDesc = computed(
  () => strength.value.levels[strengthIndex.value]?.description ?? '',
)

function isCurrentModel(providerID: string, id: string): boolean {
  return currentModel.value?.providerID === providerID && currentModel.value?.id === id
}

async function pickModel(item: (typeof labeledModels.value)[number]) {
  panelOpen.value = false
  focusInput()
  // 换模型时按偏好带一个最接近的档位，否则服务端会记成 default
  await chooseModel(item.info, nearestEffortId(item.variants, preferredEffort.value))
}

async function pickStrength(next: number) {
  const level = strength.value.levels[next]
  if (!level) return
  strengthIndex.value = next
  preferredEffort.value = level.variantId
  localStorage.setItem(EFFORT_KEY, level.variantId)
  await chooseVariant(level.variantId)
}

// —— 权限 ——
// 会话级规则集就是 session.permissions（引擎 2.3.2 契约里 Session.Info 有这个字段，
// PATCH 也写得动）。三档预设都落在真实规则上，规则集认不出来就显示「自定义」。
async function pickPermission(preset: (typeof PERMISSION_PRESETS)[number]) {
  pop.value = null
  focusInput()
  await applyPreset(sessionId.value, preset)
}

// —— 执行模式 ——
const AGENT_LABELS: Record<string, string> = { build: '执行模式', plan: '规划模式' }
const agentLabel = computed(() => {
  const id = currentAgent.value
  if (!id) return ''
  return AGENT_LABELS[id] ?? primaryAgents.value.find((a) => a.id === id)?.name ?? id
})

async function pickAgent(id: string) {
  pop.value = null
  focusInput()
  await chooseAgent(id)
}

// —— 上下文 ——
const contextText = computed(() =>
  contextLimit.value ? `${contextPercent.value}%` : formatTokens(usedTokens.value),
)
const contextTitle = computed(() =>
  contextLimit.value
    ? `上下文 ${formatTokens(usedTokens.value)} / ${formatTokens(contextLimit.value)}`
    : `已用 ${formatTokens(usedTokens.value)} token`,
)

// —— 附件 ——
// 引擎按 file:// 绝对路径自己读文件，前端只负责把路径转成 URI。
const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p

/**
 * Windows 绝对路径 → file:// URI。
 * 盘符里的冒号不转义：引擎那边按 pathname 取路径，多绕一层就会取不到。
 * 空格与中文这些仍然逐段百分号编码。
 */
function toFileUri(path: string): string {
  const slashed = path.replace(/\\/g, '/')
  const body = slashed.startsWith('/') ? slashed.slice(1) : slashed
  return (
    'file:///' +
    body
      .split('/')
      .map((seg) => encodeURIComponent(seg).replace(/%3A/gi, ':'))
      .join('/')
  )
}

interface Attachment {
  uri: string
  name: string
  /** 文件夹附件：引擎会把它当目录展开 */
  dir: boolean
}
const files = ref<Attachment[]>([])

async function pickPaths(mode: 'file' | 'directory') {
  pop.value = null
  focusInput()
  const paths = await invoke<string[]>('pick_paths', { mode }).catch(() => [] as string[])
  for (const p of paths) {
    const uri = toFileUri(p)
    if (files.value.some((f) => f.uri === uri)) continue
    files.value.push({ uri, name: baseName(p), dir: mode === 'directory' })
  }
}

function removeFile(index: number) {
  files.value.splice(index, 1)
}

// —— 技能 ——
// 技能是工作区里的技能定义：选中后作为 `skills[]` 跟这条消息一起发给引擎。
function isSkillSelected(id: string): boolean {
  return selectedSkills.value.includes(id)
}

function toggleSkill(id: string) {
  const index = selectedSkills.value.indexOf(id)
  if (index < 0) selectedSkills.value.push(id)
  else selectedSkills.value.splice(index, 1)
}

function skillName(id: string): string {
  return skills.value.find((s) => s.id === id)?.name ?? id
}
</script>

<template>
  <div ref="rootRef" class="composer" :class="{ disabled, 'panel-open': panelOpen }">
    <!-- 附件 -->
    <div v-if="files.length || selectedSkills.length" class="attachments">
      <span v-for="(f, index) in files" :key="f.uri" class="attachment">
        <Icon :name="f.dir ? 'folder-open' : 'file'" :size="12" />
        <span class="attachment-name">{{ f.name }}</span>
        <button class="attachment-remove" title="移除附件" @click="removeFile(index)">
          <Icon name="close" :size="11" />
        </button>
      </span>
      <span v-for="id in selectedSkills" :key="`skill-${id}`" class="attachment skill">
        <Icon name="spark" :size="12" />
        <span class="attachment-name">{{ skillName(id) }}</span>
        <button class="attachment-remove" title="移除技能" @click="toggleSkill(id)">
          <Icon name="close" :size="11" />
        </button>
      </span>
    </div>

    <!-- 输入区 -->
    <textarea
      ref="inputRef"
      v-model="text"
      class="input"
      rows="1"
      :placeholder="placeholder"
      :disabled="disabled || busy"
      @keydown="onKeydown"
      @input="grow"
    />

    <!-- 底栏 -->
    <div class="bar">
      <div class="bar-left">
        <!-- 附件：圆形加号 -->
        <div class="cap-wrap">
          <button
            class="round"
            :class="{ on: pop === 'attach' }"
            title="添加附件"
            aria-label="添加附件"
            @click="togglePop('attach')"
          >
            <Icon name="plus" :size="13" />
          </button>
          <div v-if="pop === 'attach'" ref="attachRef" class="pop" role="menu" aria-label="添加附件">
            <button class="opt" role="menuitem" @click="pickPaths('file')">
              <span class="opt-name">选择文件</span>
              <span class="opt-desc">把文件内容一起发给模型</span>
            </button>
            <button class="opt" role="menuitem" @click="pickPaths('directory')">
              <span class="opt-name">选择文件夹</span>
              <span class="opt-desc">把整个目录交给模型</span>
            </button>

            <!-- 技能：工作区里的技能定义，选中后随这条消息一起发过去 -->
            <template v-if="skills.length">
              <div class="pop-sep" />
              <div class="pop-title">技能</div>
              <button
                v-for="s in skills"
                :key="s.id"
                class="opt"
                :class="{ on: isSkillSelected(s.id) }"
                role="menuitemcheckbox"
                :aria-checked="isSkillSelected(s.id)"
                @click="toggleSkill(s.id)"
              >
                <span class="opt-name">{{ s.name }}</span>
                <span v-if="s.description" class="opt-desc">{{ s.description }}</span>
              </button>
            </template>
            <p v-else-if="skillsLoading" class="empty">正在读取技能…</p>
          </div>
        </div>

        <!-- 权限 -->
        <div class="cap-wrap">
          <button
            class="cap"
            :class="{ on: pop === 'permission' }"
            :title="currentPreset.note"
            @click="togglePop('permission')"
          >
            <span class="cap-text">{{ currentPreset.label }}</span>
            <Icon name="chevron" :size="11" class="caret" />
          </button>
          <div v-if="pop === 'permission'" ref="permissionRef" class="pop" role="menu" aria-label="权限">
            <button
              v-for="preset in PERMISSION_PRESETS"
              :key="preset.id"
              class="opt"
              :class="{ on: currentPreset.id === preset.id }"
              role="menuitem"
              @click="pickPermission(preset)"
            >
              <span class="opt-name">{{ preset.label }}</span>
              <span class="opt-desc">{{ preset.note }}</span>
            </button>
          </div>
        </div>

        <!-- 上下文 -->
        <span class="cap context" :title="contextTitle">
          <span class="meter" aria-hidden="true">
            <span class="meter-fill" :style="{ width: `${contextPercent}%` }" />
          </span>
          <span class="cap-text">{{ contextText }}</span>
        </span>

        <!-- 执行模式 -->
        <div v-if="primaryAgents.length > 1" class="cap-wrap">
          <button
            class="cap"
            :class="{ on: pop === 'agent' }"
            title="执行模式"
            @click="togglePop('agent')"
          >
            <Icon name="tool" :size="12" />
            <span class="cap-text">{{ agentLabel }}</span>
          </button>
          <div v-if="pop === 'agent'" ref="agentRef" class="pop" role="menu" aria-label="执行模式">
            <button
              v-for="a in primaryAgents"
              :key="a.id"
              class="opt"
              :class="{ on: a.id === currentAgent }"
              role="menuitem"
              @click="pickAgent(a.id)"
            >
              <span class="opt-name">{{ AGENT_LABELS[a.id] ?? a.name ?? a.id }}</span>
              <span v-if="a.description" class="opt-desc">{{ a.description }}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="bar-right">
        <!-- 模型：点它弹右上角浮层 -->
        <button
          class="cap model"
          :class="{ on: panelOpen }"
          title="选择模型与思考强度"
          @click="togglePanel"
        >
          <Icon name="spark" :size="12" />
          <span class="cap-text">{{ currentLabel || '模型' }}</span>
          <Icon name="chevron" :size="11" class="caret" />
        </button>

        <!-- 思考强度：同一个浮层里的滑块 -->
        <button
          v-if="strength.levels.length > 1"
          class="cap"
          :class="{ on: panelOpen }"
          title="思考强度"
          @click="togglePanel"
        >
          <Icon name="think" :size="12" />
          <span class="cap-text">{{ strengthLabel }}</span>
        </button>

        <!-- 发送 -->
        <button
          v-if="busy"
          class="round send stop"
          title="停止生成"
          aria-label="停止生成"
          @click="interrupt"
        >
          <span class="stop-mark" aria-hidden="true" />
        </button>
        <button
          v-else
          class="round send"
          :disabled="disabled || !text.trim()"
          title="发送消息"
          aria-label="发送消息"
          @click="submit"
        >
          <span class="send-mark" aria-hidden="true">↑</span>
        </button>
      </div>
    </div>

    <!-- 模型浮层：卡在卡片右上方 -->
    <div v-if="panelOpen" ref="panelRef" class="panel" role="dialog" aria-label="模型与思考强度">
      <!-- 模型列表 -->
      <div class="panel-section">
        <div class="panel-head">
          <span class="panel-title">模型</span>
        </div>
        <div class="panel-models">
          <button
            v-for="m in labeledModels"
            :key="`${m.providerID}/${m.id}`"
            class="mrow"
            :class="{ on: isCurrentModel(m.providerID, m.id) }"
            @click="pickModel(m)"
          >
            <span class="mname">{{ m.label }}</span>
            <span v-if="m.variants.length > 1" class="mbadge">{{ m.variants.length }} 档</span>
            <Icon v-if="isCurrentModel(m.providerID, m.id)" name="check" :size="12" />
          </button>
          <p v-if="!labeledModels.length" class="empty">没有可用模型</p>
        </div>
      </div>

      <div class="panel-sep" />

      <!-- 推理强度 -->
      <div class="panel-section">
        <div class="panel-head">
          <span class="panel-title">推理强度</span>
          <span class="panel-value">{{ strengthLabel }}</span>
        </div>
        <EffortSlider
          v-if="strength.levels.length"
          :levels="strength.levels"
          :model-value="strengthIndex"
          @update:model-value="pickStrength"
        />
        <p class="panel-hint">
          {{ strengthDesc }}<span v-if="cost"> · 已花 {{ formatCost(cost) }}</span>
        </p>
      </div>
    </div>

    <!-- 待填表单：agent 主动发起的（要 API Key、要用户挑方案） -->
    <FormDialog />
  </div>
</template>

<style scoped>
.composer {
  position: relative;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px 10px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 16px;
  box-shadow: 0 8px 24px rgb(31 38 48 / 9%);
  transition: border-color 120ms ease, opacity 120ms ease;
}
.composer:focus-within { border-color: var(--stroke-strong); }
.composer.disabled { opacity: 0.6; }
.composer.panel-open {
  z-index: 30;
  border-color: var(--stroke-strong);
}

/* —— 输入区 —— */
.input {
  width: 100%;
  min-height: 48px;
  max-height: 180px;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  font-size: 14px;
  line-height: 1.6;
  color: var(--text-1);
  font-family: inherit;
}
.input::placeholder { color: var(--text-3); }
.input:disabled { cursor: default; }

/* —— 底栏 —— */
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  /* 窗口窄到放不下时，右侧那组整体换行，别把卡片撑破 */
  flex-wrap: wrap;
  row-gap: 8px;
}
.bar-left,
.bar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.bar-right { margin-left: auto; }

/* —— 胶囊 —— */
.cap-wrap { position: relative; display: inline-flex; }
.cap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 210px;
  height: 30px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--inset);
  color: var(--text-2);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.cap:hover { background: var(--accent-soft); color: var(--text-1); }
.cap.on {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--text-1);
}
.cap-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.caret { transform: rotate(90deg); opacity: 0.5; flex-shrink: 0; }

/* 上下文胶囊：一个小进度条 + 百分比 */
.cap.context {
  cursor: default;
  gap: 6px;
}
.meter {
  position: relative;
  display: inline-block;
  width: 22px;
  height: 3px;
  border-radius: 2px;
  background: var(--stroke);
  overflow: hidden;
}
.meter-fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--accent);
  transition: width 200ms ease;
}

/* —— 圆形按钮 —— */
.round {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: var(--inset);
  color: var(--text-2);
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease,
    opacity 120ms ease, transform 120ms ease;
}
.round:hover { background: var(--accent-soft); color: var(--text-1); }
.round.on { background: var(--accent-soft); border-color: var(--accent); color: var(--text-1); }
.send {
  width: 32px;
  height: 32px;
  background: var(--accent);
  color: #fff;
}
.send:hover:not(:disabled) { opacity: 0.88; transform: translateY(-1px); }
.send:disabled { opacity: 0.38; cursor: default; }
.send.stop { background: var(--text-1); color: var(--canvas); }
.stop-mark {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: currentColor;
}
.send-mark { font-size: 18px; font-weight: 600; line-height: 1; }

/* —— 附件条 —— */
.attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.attachment {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 220px;
  padding: 3px 4px 3px 8px;
  border: 1px solid var(--stroke);
  border-radius: 7px;
  background: var(--inset);
  color: var(--text-2);
  font-size: 11.5px;
}
.attachment-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 技能附件：跟文件附件长得一样，只是图标换个样 */
.attachment.skill {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}
.attachment-remove {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
}
.attachment-remove:hover { background: var(--accent-soft); color: var(--text-1); }

/* —— 弹层：贴着胶囊向上开 —— */
.pop {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  min-width: 210px;
  max-width: 320px;
  max-height: 280px;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 12px;
  box-shadow: 0 6px 24px rgb(0 0 0 / 10%);
  z-index: 40;
}
.opt {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  padding: 7px 9px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.opt:hover { background: var(--accent-soft); }
.opt.on { background: var(--accent-soft); color: var(--accent); }
.opt-name { font-weight: 500; }
.opt-desc {
  font-size: 11px;
  color: var(--text-3);
  line-height: 1.4;
}
.empty {
  margin: 0;
  padding: 8px;
  font-size: 12px;
  color: var(--text-3);
}
/* 浮层里的分隔线与分组标题（技能区） */
.pop-sep {
  height: 1px;
  margin: 6px 4px;
  background: var(--stroke);
}
.pop-title {
  padding: 2px 9px 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--text-3);
}

/* —— 模型浮层：卡在卡片右上方 —— */
.panel {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  width: 264px;
  max-height: 70vh;
  overflow-y: auto;
  padding: 6px;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: 16px;
  box-shadow: 0 6px 24px rgb(0 0 0 / 10%);
  z-index: 50;
}
.panel-section {
  padding: 8px 12px 6px;
}
.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.panel-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-2);
}
.panel-value {
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
}
.panel-models {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 96px;
  overflow-y: auto;
}
.mrow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.mrow:hover { background: var(--accent-soft); }
.mrow.on { color: var(--accent); }
.mname {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mbadge {
  font-size: 11px;
  color: var(--text-3);
}
.mrow.on .mbadge { color: var(--accent); opacity: 0.75; }

.panel-sep {
  height: 1px;
  margin: 8px 12px;
  background: var(--stroke);
  opacity: 0.55;
}
.panel-hint {
  margin: 8px 0 0;
  font-size: 11px;
  color: var(--text-3);
  line-height: 1.4;
}
</style>
