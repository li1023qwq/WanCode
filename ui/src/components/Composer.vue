<script setup lang="ts">
// 输入卡：低矮的圆角卡片，输入区在上、工具条在下。
//
// 底栏布局参考 leibox 的 deep agent composer（原版 Deep Agent 对话输入框）：
//   左：附件圆形按钮 + 权限图标（只显色块，收起时无文字）+ 上下文空心圆环
//   右：推理强度按钮 + 模型按钮（各自独立，点开各弹一个浮层）+ 圆形上箭头发送按钮
// 推理强度直接用模型（服务商）自己的全部档位；执行模式（agent）选择已移除，只跑全能模式。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import Icon from './Icon.vue'
import ProviderIcon from './ProviderIcon.vue'
import FormDialog from './FormDialog.vue'
import { useEngine } from '../composables/engine'
import { LOCAL_PROVIDERS, useModels } from '../composables/models'
import { useSkills } from '../composables/skills'
import { buildEffortOptions, nearestEffortId, nearestEffortIndex } from '../composables/effort'
import { PERMISSION_PRESETS, formatTokens, useSession } from '../composables/session'

const { phase, busy, send, interrupt, sessionId } = useEngine()
const {
  labeledModels,
  currentModel,
  currentLabel,
  chooseModel,
  chooseVariant,
} = useModels()
const { currentPreset, usedTokens, contextLimit, contextPercent, applyPreset } = useSession()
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

type Pop = 'attach' | 'permission' | 'model' | 'effort'
const pop = ref<Pop | null>(null)
const rootRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLTextAreaElement | null>(null)
/** 浮层各自的容器：方向键只在开着的那一个里面走。 */
const attachRef = ref<HTMLElement | null>(null)
const permissionRef = ref<HTMLElement | null>(null)
const modelRef = ref<HTMLElement | null>(null)
const effortRef = ref<HTMLElement | null>(null)

function togglePop(name: Pop) {
  pop.value = pop.value === name ? null : name
  // 技能只在浮层里出现，开了再拉
  if (pop.value === 'attach') void ensureSkills()
  // 打开就把焦点送进去：方向键才有着落，键盘用户不用去点
  if (pop.value) void nextTick(() => containerItems(openContainer())[0]?.focus())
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
  if (pop.value === 'model') return modelRef.value
  if (pop.value === 'effort') return effortRef.value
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
}

/** Esc 收起浮层；上下键在浮层里换项。 */
function onDocKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (!pop.value) return
    pop.value = null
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

/** 胶囊里显示的全名：不截断，宽了就换行，保证读得到。 */
const currentFullName = computed(() => currentModelEntry.value?.fullName ?? currentLabel.value)

// —— 推理强度 ——
// 直接用模型（服务商）自己的全部档位，不收敛成三档；个别档位的英文命名（low/high/Ultra）保留原样。
const effortOptions = computed(() => buildEffortOptions(currentModelEntry.value?.variants))
/** 当前档位：会话生效的 variant 优先，其次用户偏好。 */
const strengthIndex = computed(() =>
  nearestEffortIndex(effortOptions.value, currentModel.value?.variant ?? preferredEffort.value),
)
const strengthLabel = computed(
  () => effortOptions.value[strengthIndex.value]?.label ?? currentModel.value?.variant ?? '',
)

function isCurrentModel(providerID: string, id: string): boolean {
  return currentModel.value?.providerID === providerID && currentModel.value?.id === id
}

/** provider 的可读名：本机 provider 用中文名，其余用 id。 */
function providerLabel(providerID: string): string {
  return LOCAL_PROVIDERS[providerID] ?? providerID
}

/** 模型行的悬停提示：完整名（不截断）+ 服务商 +（有上限时）上下文窗口。 */
function modelTip(item: (typeof labeledModels.value)[number]): string {
  const parts = [item.fullName, providerLabel(item.providerID)]
  const ctx = item.info.limit?.context
  if (ctx) parts.push(`上下文 ${formatTokens(ctx)}`)
  return parts.join(' · ')
}

/** 模型行的副标题：服务商 · 上下文窗口 ·（多档时）档位数，一行看全。 */
function modelMeta(item: (typeof labeledModels.value)[number]): string {
  const parts = [providerLabel(item.providerID)]
  const ctx = item.info.limit?.context
  if (ctx) parts.push(formatTokens(ctx))
  if (item.variants.length > 1) parts.push(`${item.variants.length} 档强度`)
  return parts.join(' · ')
}

/**
 * 按厂商给模型分组：同一家的归一段，段头放厂商 logo + 名字。
 * 群发各家时不再是一长串平铺，扫一眼就知道有哪些厂商、各有哪些模型。
 */
const providerGroups = computed(() => {
  const order: string[] = []
  const map = new Map<string, (typeof labeledModels.value)[number][]>()
  for (const m of labeledModels.value) {
    if (!map.has(m.providerID)) {
      map.set(m.providerID, [])
      order.push(m.providerID)
    }
    map.get(m.providerID)!.push(m)
  }
  // 已收录 logo 的厂商排前面，本地 / 小众 provider 放后面
  const known = ['anthropic', 'openai', 'google', 'deepseek', 'mistral']
  order.sort((a, b) => {
    const ia = known.indexOf(a)
    const ib = known.indexOf(b)
    return (ia < 0 ? known.length : ia) - (ib < 0 ? known.length : ib)
  })
  return order.map((providerID) => ({
    providerID,
    label: providerLabel(providerID),
    models: map.get(providerID)!,
  }))
})

async function pickModel(item: (typeof labeledModels.value)[number]) {
  pop.value = null
  focusInput()
  // 换模型时按偏好带一个最接近的档位，否则服务端会记成 default
  await chooseModel(item.info, nearestEffortId(item.variants, preferredEffort.value))
}

async function pickStrength(variantId: string) {
  preferredEffort.value = variantId
  localStorage.setItem(EFFORT_KEY, variantId)
  await chooseVariant(variantId)
}

// —— 权限 ——
// 会话级规则集就是 session.permissions（引擎 2.3.2 契约里 Session.Info 有这个字段，
// PATCH 也写得动）。三档预设都落在真实规则上，规则集认不出来就显示「自定义」。
async function pickPermission(preset: (typeof PERMISSION_PRESETS)[number]) {
  pop.value = null
  focusInput()
  await applyPreset(sessionId.value, preset)
}

/** 每档权限的图标与「放行程度」颜色：绿 → 黄 → 红，一眼看出现在有多危险。 */
const PERMISSION_ICONS: Record<string, string> = {
  ask: 'shield-alert',
  edits: 'file-pen',
  all: 'shield-check',
  custom: 'tool',
}
const PERMISSION_TONES: Record<string, 'safe' | 'warn' | 'danger'> = {
  ask: 'safe',
  edits: 'warn',
  all: 'danger',
  custom: 'warn',
}
const permissionTone = computed(
  () => PERMISSION_TONES[currentPreset.value.id] ?? 'warn',
)

// —— 上下文 ——
const contextText = computed(() =>
  contextLimit.value ? `${contextPercent.value}%` : formatTokens(usedTokens.value),
)
const contextTitle = computed(() =>
  contextLimit.value
    ? `上下文 ${formatTokens(usedTokens.value)} / ${formatTokens(contextLimit.value)}`
    : `已用 ${formatTokens(usedTokens.value)} token`,
)
/** 空心圆环：填得越多用得越多，超过 85% 变黄、95% 变红。 */
const RING_LEN = 2 * Math.PI * 7.5
const contextTone = computed(() =>
  contextPercent.value >= 95 ? 'danger' : contextPercent.value >= 85 ? 'warn' : 'ok',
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
  <div ref="rootRef" class="composer" :class="{ disabled, open: pop }">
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
              <span class="opt-icon"><Icon name="file" :size="14" /></span>
              <span class="opt-body">
                <span class="opt-name">选择文件</span>
                <span class="opt-desc">把文件内容一起发给模型</span>
              </span>
            </button>
            <button class="opt" role="menuitem" @click="pickPaths('directory')">
              <span class="opt-icon"><Icon name="folder-open" :size="14" /></span>
              <span class="opt-body">
                <span class="opt-name">选择文件夹</span>
                <span class="opt-desc">把整个目录交给模型</span>
              </span>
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
                <span class="opt-icon"><Icon name="spark" :size="14" /></span>
                <span class="opt-body">
                  <span class="opt-name">{{ s.name }}</span>
                  <span v-if="s.description" class="opt-desc">{{ s.description }}</span>
                </span>
                <Icon v-if="isSkillSelected(s.id)" name="check" :size="13" class="opt-check" />
              </button>
            </template>
            <p v-else-if="skillsLoading" class="empty">正在读取技能…</p>
          </div>
        </div>

        <!-- 权限：收起时只留一个对应颜色的图标（绿/黄/红 = 多放行一档有多危险），点开才列文字选项 -->
        <div class="cap-wrap">
          <button
            class="round perm"
            :class="[`perm-${permissionTone}`, { on: pop === 'permission' }]"
            :title="`权限：${currentPreset.label}（${currentPreset.note}）`"
            aria-label="权限"
            @click="togglePop('permission')"
          >
            <Icon :name="PERMISSION_ICONS[currentPreset.id] ?? PERMISSION_ICONS.custom" :size="15" />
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
              <span class="opt-icon" :class="`tone-${PERMISSION_TONES[preset.id] ?? 'allow'}`">
                <Icon :name="PERMISSION_ICONS[preset.id] ?? PERMISSION_ICONS.custom" :size="15" />
              </span>
              <span class="opt-body">
                <span class="opt-name">{{ preset.label }}</span>
                <span class="opt-desc">{{ preset.note }}</span>
              </span>
              <Icon v-if="currentPreset.id === preset.id" name="check" :size="13" class="opt-check" />
            </button>
          </div>
        </div>

        <!-- 上下文：空心圆环，环填多少就是用掉多少 -->
        <span class="cap context" :title="contextTitle">
          <svg class="ctx-ring" viewBox="0 0 20 20" aria-hidden="true">
            <circle class="ctx-ring-bg" cx="10" cy="10" r="7.5" />
            <circle
              class="ctx-ring-fill"
              :class="contextTone"
              cx="10"
              cy="10"
              r="7.5"
              :stroke-dasharray="RING_LEN"
              :stroke-dashoffset="RING_LEN * (1 - Math.min(contextPercent, 100) / 100)"
            />
          </svg>
          <span class="cap-text">{{ contextText }}</span>
        </span>

      </div>

      <div class="bar-right">
        <!-- 推理强度：独立胶囊，点开在上方给出一段分段控件，一排铺开不折行 -->
        <div v-if="effortOptions.length" class="cap-wrap">
          <button
            class="pill pill-effort"
            :class="{ on: pop === 'effort' }"
            :title="currentModelEntry ? `推理强度 · ${currentModelEntry.fullName}` : '推理强度'"
            @click="togglePop('effort')"
          >
            <Icon name="gauge" :size="14" class="pill-ico" />
            <span class="pill-text">{{ strengthLabel }}</span>
            <Icon name="chevron-down" :size="12" class="pill-caret" />
          </button>
          <div v-if="pop === 'effort'" ref="effortRef" class="pop pop-right pop-effort" role="menu" aria-label="推理强度">
            <div class="pop-head">
              <span>推理强度</span>
              <span class="pop-head-sub">{{ currentModelEntry?.label ?? '' }}</span>
            </div>
            <div class="effort-seg" role="radiogroup" aria-label="推理强度">
              <button
                v-for="opt in effortOptions"
                :key="opt.id"
                class="seg"
                :class="{ on: effortOptions[strengthIndex]?.id === opt.id }"
                role="radio"
                :aria-checked="effortOptions[strengthIndex]?.id === opt.id"
                @click="pickStrength(opt.id)"
              >
                <span class="seg-label">{{ opt.label }}</span>
              </button>
            </div>
            <p class="effort-note">{{ effortOptions[strengthIndex]?.description }}</p>
          </div>
        </div>

        <!-- 模型：独立胶囊，点开在上方按厂商分组列出全部模型 -->
        <div class="cap-wrap">
          <button
            class="pill pill-model"
            :class="{ on: pop === 'model' }"
            :title="currentModelEntry ? `模型：${currentModelEntry.fullName}` : '选择模型'"
            aria-label="选择模型"
            @click="togglePop('model')"
          >
            <span class="pill-brand">
              <ProviderIcon v-if="currentModelEntry" :provider="currentModelEntry.providerID" :size="15" />
              <Icon v-else name="spark" :size="14" />
            </span>
            <span class="pill-text">{{ currentFullName || '模型' }}</span>
            <Icon name="chevron-down" :size="12" class="pill-caret" />
          </button>
          <div v-if="pop === 'model'" ref="modelRef" class="pop pop-right pop-model" role="menu" aria-label="选择模型">
            <div class="pop-head">
              <span>选择模型</span>
              <span class="pop-head-sub">{{ labeledModels.length }} 个可用</span>
            </div>
            <div v-for="group in providerGroups" :key="group.providerID" class="model-group">
              <div class="group-head">
                <span class="group-brand">
                  <ProviderIcon :provider="group.providerID" :size="14" />
                </span>
                <span class="group-name">{{ group.label }}</span>
                <span class="group-count">{{ group.models.length }}</span>
              </div>
              <button
                v-for="m in group.models"
                :key="`${m.providerID}/${m.id}`"
                class="opt model-opt"
                :class="{ on: isCurrentModel(m.providerID, m.id) }"
                role="menuitemradio"
                :aria-checked="isCurrentModel(m.providerID, m.id)"
                :title="modelTip(m)"
                @click="pickModel(m)"
              >
                <span class="opt-body">
                  <span class="opt-name">{{ m.fullName }}</span>
                  <span class="opt-desc">{{ modelMeta(m) }}</span>
                </span>
                <Icon v-if="isCurrentModel(m.providerID, m.id)" name="check" :size="14" class="opt-check" />
              </button>
            </div>
            <p v-if="!labeledModels.length" class="empty">没有可用模型</p>
          </div>
        </div>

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
.composer.open {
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
.input:disabled { cursor: var(--cursor-default); }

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
  cursor: var(--cursor-pointer);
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

/* 上下文胶囊：空心圆环 + 百分比。环填多少就是用掉多少，临近上限时变色。 */
.cap.context {
  cursor: var(--cursor-default);
  gap: 7px;
}
.ctx-ring {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  transform: rotate(-90deg);
}
.ctx-ring circle {
  fill: none;
  stroke-width: 2;
  stroke-linecap: round;
}
.ctx-ring-bg { stroke: var(--stroke); }
.ctx-ring-fill {
  stroke: var(--accent);
  transition: stroke-dashoffset 200ms ease, stroke 200ms ease;
}
.ctx-ring-fill.warn { stroke: var(--warn); }
.ctx-ring-fill.danger { stroke: var(--danger); }

/* —— 权限按钮：圆形图标，颜色传达「现在有多放得开」 ——
   模板给的是单个连字符类 perm-safe / perm-warn / perm-danger，
   选择器也得写成连字符，别拆成 .perm.safe（那样永远匹配不上、只剩灰色）。 */
.round.perm-safe {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 12%, transparent);
}
.round.perm-safe:hover,
.round.perm-safe.on {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 20%, transparent);
  border-color: var(--success);
}
.round.perm-warn {
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 12%, transparent);
}
.round.perm-warn:hover,
.round.perm-warn.on {
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 20%, transparent);
  border-color: var(--warn);
}
.round.perm-danger {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}
.round.perm-danger:hover,
.round.perm-danger.on {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 20%, transparent);
  border-color: var(--danger);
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
  cursor: var(--cursor-pointer);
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
.send:disabled { opacity: 0.38; cursor: var(--cursor-default); }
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
  cursor: var(--cursor-pointer);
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
/* 有图标/带勾选项的行：横排 —— 图标 | 名字+描述 | 勾 */
.opt {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 9px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: var(--cursor-pointer);
}
.opt:hover { background: var(--accent-soft); }
.opt.on { background: var(--accent-soft); color: var(--accent); }
.opt-icon {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 7px;
  background: var(--inset);
  color: var(--text-2);
}
.opt-icon.tone-safe { color: var(--success); background: color-mix(in srgb, var(--success) 12%, transparent); }
.opt-icon.tone-warn { color: var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent); }
.opt-icon.tone-danger { color: var(--danger); background: color-mix(in srgb, var(--danger) 12%, transparent); }
.opt-body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}
.opt-name { font-weight: 500; }
.opt-desc {
  font-size: 11px;
  color: var(--text-3);
  line-height: 1.4;
}
.opt-check { flex-shrink: 0; color: var(--accent); opacity: 0.8; }
.empty {
  margin: 0;
  padding: 8px;
  font-size: 12px;
  color: var(--text-3);
}
/* 浮层里的分组标题 */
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
/* 浮层顶部的小标题（推理强度 / 模型） */
.pop-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  padding: 4px 9px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--text-3);
}
.pop-head-sub {
  font-weight: 500;
  letter-spacing: 0;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 右侧那两个浮层贴着按钮右边缘下落，别往左溢出卡片 */
.pop-right {
  left: auto;
  right: 0;
}

/* —— 右侧：推理强度 / 模型 两个独立的轻量按钮 —— */
.pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--inset);
  color: var(--text-2);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: var(--cursor-pointer);
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.pill:hover {
  background: var(--accent-soft);
  color: var(--text-1);
}
.pill.on {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--text-1);
}
.pill-ico { flex-shrink: 0; opacity: 0.85; }
.pill-text {
  /* 模型全名尽量显示；再宽也不折行，极端长名才省略（悬停提示里有全名） */
  max-width: 480px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pill-caret { flex-shrink: 0; opacity: 0.5; }
/* 悬停时把小箭头点亮，暗示这里能展开 */
.pill:hover .pill-caret,
.pill.on .pill-caret { opacity: 0.9; }
.pill:hover .pill-ico { opacity: 1; }

/* —— 推理强度：一排铺开的分段控件，当前档填色，下方一行说明 —— */
.pop-effort { min-width: 280px; }
.effort-seg {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: var(--inset);
}
.seg {
  flex: 1;
  min-width: 0;
  padding: 7px 6px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: var(--cursor-pointer);
  transition: background 120ms ease, color 120ms ease;
}
.seg:hover { color: var(--text-1); background: var(--stroke); }
.seg.on { background: var(--card); color: var(--accent); font-weight: 600; }
.effort-note {
  margin: 8px 4px 2px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--text-3);
}

/* —— 模型选择：按厂商分组的宽列表 —— */
/* 胶囊上那个厂商 logo：着色块，跟在品牌色走 */
.pill-brand {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--accent);
}
.pill-model.on .pill-brand { background: color-mix(in srgb, var(--accent) 20%, transparent); }

/* 列表本身放宽：一行装得下「模型全名 + 服务商 · 上下文 · 档位」副标题 */
.pop-model {
  width: 360px;
  max-width: 400px;
  max-height: 420px;
  padding: 6px 6px 8px;
}

/* 厂商分段头：logo + 名字 + 数量，把整列切成几块好扫 */
.model-group {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-top: 4px;
}
.model-group:first-of-type { margin-top: 2px; }
.group-head {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px 4px;
}
.group-brand {
  display: grid;
  place-items: center;
  color: var(--text-2);
  opacity: 0.9;
}
.group-name {
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.2px;
  color: var(--text-2);
}
.group-count {
  margin-left: auto;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

/* 模型行：正文比段头缩进一档，跟厂商 logo 对齐 */
.model-opt { padding-left: 30px; }
.pop-model .opt-name {
  font-weight: 600;
  /* 模型全名完整显示：折行也不省略，保证读得到 */
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.pop-model .opt-desc {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 10.5px;
  letter-spacing: 0.1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
