<script setup lang="ts">
// 全局设置：默认模型、全局权限预设、回答语言。
//
// 三项都写在引擎自己那份隔离目录里（opencode.json / AGENTS.md），
// 引擎会监听这两个文件，所以改完即时生效。
//
// 共用引擎模式下 WanCode 不碰这些文件：后端 writable = false，这里只读。
import { computed, onMounted } from 'vue'
import Icon from './Icon.vue'
import { GLOBAL_PRESETS, useEngineConfig } from '../composables/engineConfig'
import { useModels } from '../composables/models'

const { config, saving, error, loadEngineConfig, patchEngineConfig } = useEngineConfig()
const { labeledModels, refreshCatalog } = useModels()

onMounted(async () => {
  await loadEngineConfig(true)
  // 模型目录可能还没拉过（比如引擎刚起来）
  void refreshCatalog()
})

/** 可写：不是共用引擎模式，配置文件也没坏。 */
const writable = computed(() => Boolean(config.value?.writable) && !config.value?.broken)

/** 模型下拉的选项：值是 `provider/model`，与引擎的配置格式一致。 */
const modelOptions = computed(() => [
  { label: '自动选择（引擎自己挑）', value: '' },
  ...labeledModels.value.map((m) => ({
    label: m.label,
    value: `${m.providerID}/${m.id}`,
  })),
])

/** 选中的模型；空串 = 自动选择。 */
const modelKey = computed({
  get: () => config.value?.model ?? '',
  set: (value: string) => void applyModel(value),
})

/** 当前预设；`custom` 表示配置文件里是用户自己写的规则。 */
const presetKey = computed(() => config.value?.preset ?? 'follow')
const isCustom = computed(() => presetKey.value === 'custom')

/** 配置文件里的自定义规则（只读展示）。 */
const customRules = computed(() => config.value?.permissions ?? [])

const languageOn = computed(() => Boolean(config.value?.languageOn))

async function applyModel(value: string) {
  const ok = await patchEngineConfig({ model: value })
  if (!ok) return
  // 引擎的默认模型变了：重新拉目录，输入框里的默认模型也跟着更新
  await refreshCatalog()
}

async function applyPreset(key: string) {
  await patchEngineConfig({ preset: key })
}

async function applyLanguage(on: boolean) {
  await patchEngineConfig({ language: on })
}
</script>

<template>
  <div class="global-settings">
    <!-- 共用引擎模式：配置归用户自己的 opencode 管 -->
    <p v-if="config && !config.writable" class="hint">
      当前是共用引擎模式，配置由你自己的 opencode 管理，WanCode 不改写它。
    </p>

    <!-- 配置文件坏了：只提示路径，不覆盖它 -->
    <p v-if="config?.broken" class="hint error">
      配置文件格式有误，请先修复 {{ config.dir }}/opencode.json，WanCode 不会覆盖它。
    </p>

    <p v-else-if="error" class="hint error">{{ error }}</p>

    <section class="group">
      <div class="group-head">
        <span class="group-title">默认模型</span>
        <span class="group-note">新建会话时用</span>
      </div>

      <div class="row-card">
        <span class="row-icon"><Icon name="spark" :size="16" /></span>
        <span class="row-text">
          <span class="row-title">默认模型</span>
          <span class="row-desc">新建会话默认用这个模型，已经开着的会话可以在输入框里单独改</span>
        </span>
        <select v-model="modelKey" class="control" :disabled="!writable || saving">
          <option v-for="option in modelOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>

      <p class="hint">
        不指定时由引擎按可用模型自动挑；这里的选择只影响新建会话。
      </p>
    </section>

    <section class="group">
      <div class="group-head">
        <span class="group-title">权限预设</span>
        <span class="group-note">全局底线</span>
      </div>

      <div class="chips" role="radiogroup" aria-label="全局权限预设">
        <button
          v-for="preset in GLOBAL_PRESETS"
          :key="preset.key"
          class="chip"
          :class="{ active: preset.key === presetKey }"
          role="radio"
          :aria-checked="preset.key === presetKey"
          :disabled="!writable || saving"
          @click="applyPreset(preset.key)"
        >
          {{ preset.label }}
        </button>
        <span v-if="isCustom" class="chip custom" role="radio" aria-checked="true">
          配置文件里的自定义规则
        </span>
      </div>

      <ul v-if="isCustom && customRules.length" class="rules">
        <li v-for="(rule, index) in customRules" :key="index" class="rule">
          <span class="rule-action">{{ rule.action }}</span>
          <span class="rule-resource">{{ rule.resource }}</span>
          <span class="rule-effect" :class="rule.effect">{{ rule.effect }}</span>
        </li>
      </ul>

      <p class="hint">
        会话内还可以单独设置更严的规则，会话级优先；这里只兜底。
      </p>
    </section>

    <section class="group">
      <div class="group-head">
        <span class="group-title">回答语言</span>
        <span class="group-note">全局约定</span>
      </div>

      <div class="row-card" :class="{ off: !languageOn }">
        <span class="row-icon"><Icon name="file" :size="16" /></span>
        <span class="row-text">
          <span class="row-title">让智能体始终用简体中文回复</span>
          <span class="row-desc">写进引擎的全局指令文件，对所有会话生效</span>
        </span>
        <button
          class="switch"
          role="switch"
          :aria-checked="languageOn"
          aria-label="始终用简体中文回复"
          :disabled="!writable || saving"
          @click="applyLanguage(!languageOn)"
        >
          <span class="knob" />
        </button>
      </div>

      <p class="hint">
        代码、命令和报错原文保持原文，不翻译。
      </p>
    </section>
  </div>
</template>

<style scoped>
.global-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
  padding-top: 22px;
  border-top: 1px solid var(--stroke);
}
.group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.group + .group {
  margin-top: 10px;
  padding-top: 22px;
  border-top: 1px solid var(--stroke);
}
.group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.group-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.group-note {
  font-size: 12px;
  color: var(--text-3);
}

/* 卡片行 */
.row-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
  background: var(--card);
}
.row-icon {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  transition: color 120ms ease, background 120ms ease;
}
.row-card.off .row-icon {
  background: var(--inset);
  color: var(--text-3);
}
.row-text {
  flex: 1;
  min-width: 0;
}
.row-title {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.row-desc {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-3);
}

/* 模型下拉 */
.control {
  width: 200px;
  max-width: 45%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--stroke-strong);
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
  cursor: var(--cursor-pointer);
  appearance: none;
  transition: border-color 120ms ease;
}
.control:focus { border-color: var(--accent); }
.control:disabled {
  opacity: 0.55;
  cursor: var(--cursor-not-allowed);
}

/* 预设单选 */
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.chip {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--stroke);
  border-radius: 999px;
  background: var(--card);
  color: var(--text-2);
  font-family: inherit;
  font-size: 12.5px;
  cursor: var(--cursor-pointer);
  transition: border-color 120ms ease, color 120ms ease, background 120ms ease;
}
.chip:hover:not(:disabled) { border-color: var(--stroke-strong); }
.chip:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.chip:disabled {
  opacity: 0.55;
  cursor: var(--cursor-not-allowed);
}
.chip.custom {
  cursor: var(--cursor-default);
  border-style: dashed;
}

/* 配置文件里的自定义规则 */
.rules {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rule {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--inset);
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--text-2);
}
.rule-resource { flex: 1; }
.rule-effect {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--stroke);
  color: var(--text-2);
}
.rule-effect.allow { background: var(--accent-soft); color: var(--accent); }
.rule-effect.deny { background: var(--danger); color: #fff; }

/* 开关 */
.switch {
  position: relative;
  width: 38px;
  height: 22px;
  flex-shrink: 0;
  border: none;
  padding: 0;
  border-radius: 999px;
  background: var(--stroke-strong);
  cursor: var(--cursor-pointer);
  transition: background 140ms ease;
}
.switch[aria-checked='true'] { background: var(--accent); }
.switch:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.switch:disabled {
  opacity: 0.55;
  cursor: var(--cursor-not-allowed);
}
.knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 140ms ease;
}
.switch[aria-checked='true'] .knob { transform: translateX(16px); }

.hint {
  font-size: 13px;
  color: var(--text-3);
}
.hint.error { color: var(--danger); }
</style>
