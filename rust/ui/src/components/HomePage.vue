<script setup lang="ts">
// 首页：只做应用入口。对话统一放在「工作区」页，首页不再放聊天与输入框。
//
// 下面挂一块「最近项目」：一个文件夹 = 一个目录，底下是那个目录里的会话。
// 引擎的会话都带目录，按最近活动排一下就是用户上次干过什么。
import { computed, ref } from 'vue'
import { useSessions } from '../composables/sessions'
import { useWorkspaces } from '../composables/workspaces'
import Icon from './Icon.vue'
import ErrorBanner from './ErrorBanner.vue'
import NewSessionDialog from './NewSessionDialog.vue'
import LocalModelGuide from './LocalModelGuide.vue'

type View = 'home' | 'workspace' | 'settings'

const emit = defineEmits<{
  navigate: [v: View]
  appearance: []
}>()

/** 新建会话弹窗：目录、标题、模型都在里面选。 */
const newOpen = ref(false)

const { groups, openWithWorkspace } = useSessions()
const { active, displayName } = useWorkspaces()

/** 最近项目：按最近活动排序，最多三组，每组最多四个会话。 */
const recent = computed(() =>
  [...groups.value]
    .filter(g => !!g.dir)
    .sort((a, b) => b.latest - a.latest)
    .slice(0, 3)
    .map(g => ({
      dir: g.dir,
      label: displayName(g.dir),
      sessions: [...g.all].sort((a, b) => b.updated - a.updated).slice(0, 4),
    })),
)

/** 相对时间：比「3 小时前」更细的东西用户不看，比日期更粗的也没必要。 */
function relativeTime(ms: number): string {
  if (!ms) return ''
  const diff = Date.now() - ms
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Date(ms).toLocaleDateString('zh-CN')
}

/** 点项目：切到那个目录的工作区。 */
function openProject(dir: string) {
  active.value = dir
  emit('navigate', 'workspace')
}

/** 点会话：切工作区再打开，两边都得跟上。 */
async function openSession(id: string) {
  await openWithWorkspace(id)
  emit('navigate', 'workspace')
}

/** 会话建好：切到工作区页开始对话。 */
function onCreated() {
  newOpen.value = false
  emit('navigate', 'workspace')
}
</script>

<template>
  <div class="home">
    <!-- 引擎起不来时给个提示，别让首页看着一切正常 -->
    <ErrorBanner class="banner" />
    <div class="hero">
      <img class="hero-logo" src="/logo.png" alt="WanCode" />
      <h2>WanCode</h2>
      <p class="desc">对话在工作区中进行：选一个项目文件夹，或直接开始一段新会话。</p>

      <div class="actions">
        <button class="btn primary" @click="emit('navigate', 'workspace')">
          <Icon name="folder" :size="14" />
          进入工作区
        </button>
        <button class="btn" @click="newOpen = true">
          <Icon name="spark" :size="14" />
          新建会话
        </button>
        <button class="btn ghost" @click="emit('appearance')">
          <Icon name="sun" :size="14" />
          外观设置
        </button>
      </div>

      <p class="tip">工作区可在侧边栏随时增删、置顶与重命名。</p>
    </div>

    <!-- 最近项目：一个目录一张卡，卡里是这个目录最近的会话 -->
    <section v-if="recent.length" class="recent">
      <h3 class="recent-title">最近项目</h3>
      <div class="recent-grid">
        <article v-for="p in recent" :key="p.dir" class="card">
          <button class="card-head" :title="p.dir" @click="openProject(p.dir)">
            <Icon name="folder" :size="14" />
            <span class="ellipsis">{{ p.label }}</span>
          </button>
          <ul class="card-list">
            <li v-for="s in p.sessions" :key="s.id">
              <button class="row" @click="openSession(s.id)">
                <span class="ellipsis">{{ s.title || '未命名会话' }}</span>
                <span class="when">{{ relativeTime(s.updated) }}</span>
              </button>
            </li>
          </ul>
        </article>
      </div>
    </section>

    <!-- 本地模型引导：接上了说接了几个，没接上给启动服务的指引 -->
    <LocalModelGuide />

    <NewSessionDialog :open="newOpen" @close="newOpen = false" @created="onCreated" />
  </div>
</template>

<style scoped>
.home {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  overflow-y: auto;
}
/* 报错条横在顶部：宽度跟下面的英雄区对齐 */
.banner {
  width: 100%;
  max-width: 460px;
  margin-top: 8px;
}
.hero {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  max-width: 460px;
}
.hero-logo {
  width: 72px;
  height: 72px;
  border-radius: 18px;
  margin-bottom: 8px;
  box-shadow: 0 0 0 1px var(--stroke);
}
h2 {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-1);
  margin: 0;
  letter-spacing: 0.5px;
}
.desc {
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.6;
  margin: 0;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 14px;
}
.btn {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 16px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--text-1);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: default;
  transition: background 120ms ease;
}
.btn:hover { background: var(--inset); }
.btn.primary {
  border-color: transparent;
  background: var(--accent);
  color: #fff;
}
.btn.primary:hover { opacity: 0.9; }
.btn.ghost {
  background: transparent;
  color: var(--text-2);
}
.tip {
  margin: 18px 0 0;
  font-size: 12px;
  color: var(--text-3);
}

/* 最近项目：横向一排卡片，卡片里是该目录最近的会话 */
.recent {
  width: 100%;
  max-width: 860px;
  padding: 0 24px 28px;
}
.recent-title {
  margin: 0 0 10px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: var(--text-3);
}
.recent-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 10px;
}
.card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--stroke);
  border-radius: var(--radius-card);
}
.card-head {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-bottom: 1px solid var(--stroke);
  background: transparent;
  color: var(--text-1);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.card-head:hover { background: var(--inset); }
.card-head .ellipsis { flex: 1; min-width: 0; }
.card-list {
  margin: 0;
  padding: 4px;
  list-style: none;
}
.card-list li + li { border-top: 1px solid var(--stroke); }
.row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.row:hover { background: var(--inset); color: var(--text-1); }
.row .ellipsis { flex: 1; min-width: 0; }
.when {
  flex: none;
  font-size: 11px;
  color: var(--text-3);
}
.ellipsis {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
