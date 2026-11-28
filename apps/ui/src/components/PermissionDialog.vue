<script setup lang="ts">
import { computed, ref } from "vue"
import { useSessionsStore } from "../stores/sessions"
import type { PermissionDecision } from "../api/types"

const store = useSessionsStore()
const busy = ref(false)

const visible = computed(() => Boolean(store.pendingPermission))

async function reply(decision: PermissionDecision) {
  const request = store.pendingPermission
  if (!request || busy.value) return
  busy.value = true
  try {
    await store.replyPermission(request.id, decision)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <t-dialog
    :visible="visible"
    header="需要你的授权"
    width="560px"
    :footer="false"
    :close-btn="false"
    :close-on-overlay-click="false"
    :close-on-esc-keydown="false"
  >
    <div v-if="store.pendingPermission" class="permission-body permission-waiting">
      <div class="permission-action">
        Agent 请求执行：<code>{{ store.pendingPermission.action }}</code>
      </div>
      <p v-if="store.pendingPermission.message" class="permission-message">{{ store.pendingPermission.message }}</p>
      <div v-if="store.pendingPermission.resources.length" class="permission-resources">
        <div class="field-label">涉及资源</div>
        <ul>
          <li v-for="item in store.pendingPermission.resources" :key="item"><code>{{ item }}</code></li>
        </ul>
      </div>
      <div class="permission-actions">
        <t-button variant="outline" :loading="busy" @click="reply('reject')">拒绝</t-button>
        <t-button variant="outline" :loading="busy" @click="reply('once')">允许一次</t-button>
        <t-button theme="primary" :loading="busy" @click="reply('always')">总是允许</t-button>
      </div>
    </div>
  </t-dialog>
</template>
