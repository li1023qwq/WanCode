<script setup lang="ts">
import { computed } from 'vue'
import { useTheme } from '../composables/theme'
import { useUpdate } from '../composables/update'
import ChromeButton from './ChromeButton.vue'
import Icon from './Icon.vue'

defineProps<{ view: 'home' | 'workspace' | 'settings' }>()
const emit = defineEmits<{
  navigate: [v: 'home' | 'workspace' | 'settings']
  'open-updates': []
  about: []
}>()

const { dark, toggle } = useTheme()
const { phase, hasUpdate, latestVersion, progress, isWindows } = useUpdate()

// 工具栏只做两态切换：当前外观决定图标，点击后在浅色 / 深色之间来回切。
const themeIcon = computed(() => (dark.value ? 'moon' : 'sun'))
const themeTitle = computed(() => `切换主题（当前：${dark.value ? '深色' : '浅色'}）`)

const updateIcon = computed(() =>
  phase.value === 'ready' ? 'check' : phase.value === 'downloading' ? 'loader' : 'download',
)
const updateTitle = computed(() => {
  if (phase.value === 'downloading') return `正在下载新版本 v${latestVersion.value}（${progress.value ?? 0}%）`
  if (phase.value === 'ready') {
    // Windows 上安装器启动后应用就退出了，不用再点重启
    return isWindows ? '正在安装新版本，应用即将退出' : '更新已就绪，点击重启安装'
  }
  return `发现新版本 v${latestVersion.value}，点击查看`
})
</script>

<template>
  <nav class="rail">
    <!-- 顶部：主导航 -->
    <div class="group">
      <ChromeButton
        icon="home"
        title="首页"
        :active="view === 'home'"
        :size="17"
        :box="36"
        tooltip
        @activate="emit('navigate', 'home')"
      />
      <ChromeButton
        icon="folder"
        title="工作区"
        :active="view === 'workspace'"
        :size="17"
        :box="36"
        tooltip
        @activate="emit('navigate', 'workspace')"
      />
    </div>

    <div class="spacer" />
    <div class="divider" />

    <!-- 底部：更新入口 + 主题 / 设置 / 关于 -->
    <div class="group">
      <div class="dynamic-slot">
        <button
          v-if="hasUpdate"
          class="update-entry ui-tip-host"
          :class="phase"
          :title="updateTitle"
          @click="emit('open-updates')"
        >
          <Icon :name="updateIcon" :size="17" />
          <span v-if="phase === 'downloading'" class="progress-bar">
            <span :style="{ width: (progress ?? 0) + '%' }" />
          </span>
          <span v-else class="alert-dot" />
          <span class="ui-tip" role="tooltip">{{ updateTitle }}</span>
        </button>
      </div>

      <ChromeButton
        :icon="themeIcon"
        :title="themeTitle"
        :size="17"
        :box="36"
        tooltip
        @activate="toggle()"
      />
      <ChromeButton
        icon="settings"
        title="设置"
        :active="view === 'settings'"
        :size="17"
        :box="36"
        tooltip
        @activate="emit('navigate', 'settings')"
      />
      <ChromeButton class="logo-btn" title="关于 WanCode" :box="36" tooltip @activate="emit('about')">
        <img class="logo" src="/logo.png" alt="WanCode" />
      </ChromeButton>
    </div>
  </nav>
</template>

<style scoped>
.rail {
  width: var(--rail);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  /* 左边距与顶栏的菜单按钮对齐，右边不留空，内容区直接贴着工具栏 */
  padding: 10px 0 12px 8px;
  flex-shrink: 0;
}
.group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.spacer { flex: 1; }

/* 上下两组之间的分隔短线（居中在图标列里） */
.divider {
  width: 18px;
  height: 1px;
  margin: 8px 0 8px 9px;
  background: var(--stroke);
  flex-shrink: 0;
}

/* 动态区块：目前只有「发现更新」入口，后续可继续往下叠 */
.dynamic-slot {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.update-entry {
  position: relative;
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 11px;
  background: var(--accent-soft);
  color: var(--accent);
  cursor: var(--cursor-default);
  transition: background 140ms ease, transform 140ms ease;
  animation: entry-in 220ms ease-out;
}
.update-entry:hover {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  transform: translateY(-1px);
}
.update-entry.downloading svg { animation: spin 1.1s linear infinite; }
.update-entry.ready { color: var(--success); background: color-mix(in srgb, var(--success) 12%, transparent); }
.alert-dot {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 2px var(--canvas);
}
.update-entry.ready .alert-dot { background: var(--success); }
.update-entry:not(.downloading) .alert-dot { animation: pulse 2s ease-in-out infinite; }
.progress-bar {
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: 4px;
  height: 2px;
  border-radius: 1px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  overflow: hidden;
}
.progress-bar span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 160ms linear;
}

/* 底部 Logo：兼作「关于」入口 */
.logo-btn { overflow: visible; }
.logo {
  display: block;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  box-shadow: 0 0 0 1px var(--stroke);
  transition: box-shadow 140ms ease, transform 140ms ease;
}
.logo-btn:hover .logo {
  box-shadow: 0 0 0 1px var(--accent);
  transform: translateY(-1px);
}

@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.8); }
}
@keyframes entry-in {
  from { opacity: 0; transform: scale(0.8); }
  to { opacity: 1; transform: scale(1); }
}
</style>
