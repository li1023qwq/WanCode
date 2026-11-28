<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue"
import { MessagePlugin } from "tdesign-vue-next"
import { useSessionsStore } from "../stores/sessions"
import type { FormField } from "../api/types"

const store = useSessionsStore()
const values = reactive<Record<string, unknown>>({})
const busy = ref(false)

const visible = computed(() => Boolean(store.pendingForm))

const fields = computed<FormField[]>(() =>
  (store.pendingForm?.fields ?? []).filter((field) => !field.hidden && field.type !== "external"),
)

watch(
  () => store.pendingForm?.id,
  () => {
    for (const key of Object.keys(values)) delete values[key]
    for (const field of store.pendingForm?.fields ?? []) {
      if (field.default !== undefined) values[field.key] = field.default
      else if (field.type === "multiselect") values[field.key] = []
      else if (field.type === "boolean") values[field.key] = false
      else values[field.key] = ""
    }
  },
  { immediate: true },
)

async function submit() {
  const form = store.pendingForm
  if (!form) return
  const answer: Record<string, unknown> = {}
  for (const field of fields.value) {
    const value = values[field.key]
    const empty = value === "" || value === undefined || value === null || (Array.isArray(value) && value.length === 0)
    if (field.required && empty) {
      MessagePlugin.warning(`请填写「${field.title ?? field.key}」`)
      return
    }
    if (!empty) answer[field.key] = value
  }
  busy.value = true
  try {
    await store.replyForm(form.id, answer)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <t-dialog
    :visible="visible"
    :header="store.pendingForm?.title ?? '请补充信息'"
    width="560px"
    :footer="false"
    :close-btn="false"
    :close-on-overlay-click="false"
    :close-on-esc-keydown="false"
  >
    <div v-if="store.pendingForm" class="form-body">
      <div v-for="field in fields" :key="field.key" class="form-field">
        <div class="field-label">
          {{ field.title ?? field.key }}
          <span v-if="field.required" class="required">*</span>
        </div>
        <div v-if="field.description" class="field-desc">{{ field.description }}</div>
        <t-input v-if="field.type === 'string'" v-model="values[field.key]" />
        <t-input-number v-else-if="field.type === 'number' || field.type === 'integer'" v-model="values[field.key]" />
        <t-switch v-else-if="field.type === 'boolean'" v-model="values[field.key]" />
        <t-checkbox-group v-else-if="field.type === 'multiselect'" v-model="values[field.key]">
          <t-checkbox v-for="option in field.options ?? []" :key="option.value" :value="option.value">
            {{ option.label }}
          </t-checkbox>
        </t-checkbox-group>
      </div>
      <div class="form-actions">
        <t-button theme="primary" :loading="busy" @click="submit">提交</t-button>
      </div>
    </div>
  </t-dialog>
</template>
