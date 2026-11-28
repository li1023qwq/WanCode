<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { api } from "../api/client"
import { useAppStore } from "../stores/app"
import BrandMark from "./BrandMark.vue"

const app = useAppStore()

const doc = ref("")
const docTitle = ref("")

const meta = computed(() => app.meta)

const dataLabel = computed(() => {
  if (!meta.value) return "—"
  return meta.value.isolated && meta.value.dataHome ? meta.value.dataHome : "与本机 opencode 共用"
})

const runtimeLabel = computed(() => (meta.value?.electron ? `Electron ${meta.value.electron}` : "—"))

async function show(kind: "notice" | "license") {
  if (docTitle.value === kind && doc.value) {
    doc.value = ""
    docTitle.value = ""
    return
  }
  try {
    doc.value = kind === "notice" ? await api.notice() : await api.engineLicense()
    docTitle.value = kind
  } catch {
    // 随包文本缺失时保持安静，不打断关于页
    doc.value = ""
    docTitle.value = ""
  }
}

function close() {
  app.aboutOpen = false
  app.aboutNotice = false
  doc.value = ""
  docTitle.value = ""
}

// 帮助菜单的「第三方声明」：先把标志位摆好再开弹窗，这里在打开的瞬间直接展开文本
watch(
  () => app.aboutOpen,
  (open) => {
    if (open && app.aboutNotice) void show("notice")
    if (!open) app.aboutNotice = false
  },
)
</script>

<template>
  <t-dialog
    :visible="app.aboutOpen"
    header="关于 WanCode"
    :width="560"
    :footer="false"
    placement="center"
    @close="close"
  >
    <div class="about">
      <div class="about-head">
        <BrandMark :size="56" />
        <div>
          <div class="about-name">WanCode</div>
          <div class="about-tag">一个与你一起读、写、验证代码的本地智能体</div>
        </div>
      </div>

      <dl class="about-meta">
        <div><dt>应用版本</dt><dd>{{ meta?.version || "—" }}</dd></div>
        <div><dt>引擎版本</dt><dd>{{ meta?.engineVersion || "—" }}</dd></div>
        <div><dt>桌面运行时</dt><dd>{{ runtimeLabel }}</dd></div>
        <div><dt>会话数据</dt><dd :title="dataLabel">{{ dataLabel }}</dd></div>
      </dl>

      <p class="about-based">
        WanCode 的智能体引擎基于开源项目 OpenCode（MIT 许可）构建，未修改其源码；界面与品牌为 WanCode 自有。
      </p>

      <div class="about-actions">
        <t-button size="small" variant="outline" @click="show('notice')">第三方声明</t-button>
        <t-button size="small" variant="text" @click="show('license')">OpenCode 许可证</t-button>
      </div>

      <pre v-if="doc" class="about-doc">{{ doc }}</pre>
    </div>
  </t-dialog>
</template>
