<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { MessagePlugin } from "tdesign-vue-next"
import { api } from "../api/client"
import { friendlyError } from "../api/errors"
import { useAppStore } from "../stores/app"
import { useSessionsStore } from "../stores/sessions"

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ (e: "update:visible", value: boolean): void }>()

const app = useAppStore()
const store = useSessionsStore()

const shell = computed(() => (typeof window !== "undefined" ? window.wancodeShell : undefined))

/** 选目录走系统选择框，不让人手打路径；纯 Vite 开发态没有壳，按钮不渲染 */
async function pickDirectory() {
  const res = await shell.value?.pickPaths("directory")
  if (!res?.ok || !res.paths.length) return
  directory.value = res.paths[0]
}

const directory = ref(localStorage.getItem("wancode.lastDir") || "D:\\WanYe\\WanCode\\spike\\workspace")
const title = ref("")
const modelValue = ref("")
const busy = ref(false)

watch(
  () => [props.visible, app.models.length] as const,
  ([visible]) => {
    if (!visible) return
    if (!modelValue.value && app.defaultModel) {
      modelValue.value = `${app.defaultModel.providerID}/${app.defaultModel.id}`
    }
  },
)

watch(
  () => props.visible,
  (visible) => {
    if (visible) title.value = ""
  },
)

const modelOptions = computed(() =>
  app.models.map((model) => ({
    label: `${model.name ?? model.id}（${model.providerID}）`,
    value: `${model.providerID}/${model.id}`,
  })),
)

async function submit() {
  const dir = directory.value.trim()
  if (!dir) {
    MessagePlugin.warning("请填写项目目录")
    return
  }
  busy.value = true
  try {
    // 引擎会接受不存在目录的 POST /api/session，随后 permission/form/skill 才 404，
    // 结果是一个永远用不了的半截会话。先探一次目录，真实挡住这类输入。
    // 壳里走主进程 stat（不产生请求）；纯 Vite 开发态退回 fs/list 的 404 判定。
    if (shell.value) {
      const probe = await shell.value.probeDirectory(dir)
      if (!probe.ok) {
        MessagePlugin.error("这个目录不存在或无法访问，请重新选择")
        return
      }
    } else {
      try {
        await api.listDir(dir)
      } catch {
        MessagePlugin.error("这个目录不存在或无法访问，请重新选择")
        return
      }
    }
    const model = app.models.find((item) => `${item.providerID}/${item.id}` === modelValue.value)
    await store.createSession({
      directory: dir,
      title: title.value.trim() || undefined,
      model: model ? { id: model.id, providerID: model.providerID } : null,
    })
    localStorage.setItem("wancode.lastDir", dir)
    emit("update:visible", false)
  } catch (error) {
    // 引擎原文（URL / JSON / 状态码）不进界面，细节交给 friendlyError 写 debug 日志
    MessagePlugin.error(friendlyError(error, "创建会话失败，请重试"))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <t-dialog
    :visible="visible"
    header="新建会话"
    width="520px"
    :confirm-btn="{ content: '创建', loading: busy }"
    cancel-btn="取消"
    @update:visible="emit('update:visible', $event)"
    @confirm="submit"
  >
    <div class="dialog-form">
      <label class="field-label">项目目录</label>
      <div class="dir-row">
        <t-input v-model="directory" placeholder="例如 D:\\projects\\my-app" />
        <button v-if="shell" type="button" class="dir-pick" title="选择目录" @click="pickDirectory">选择…</button>
      </div>
      <label class="field-label">标题（可选）</label>
      <t-input v-model="title" placeholder="给这次会话起个名字" />
      <label class="field-label">模型</label>
      <t-select v-model="modelValue" :options="modelOptions" filterable placeholder="选择模型" />
    </div>
  </t-dialog>
</template>
