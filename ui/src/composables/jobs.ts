// 后台任务（图片生成之类）的状态。
//
// 图片工具启动后台 Job 之后就返回了：工具卡显示「完成」不代表图片真的出来了。
// 要另查引擎的 experimental/job 接口才知道进度 —— 这个接口是 experimental 的，
// 旧引擎没有，调用失败就当没有任务，别把普通执行等待冒充图片生成。
import { invoke } from '@tauri-apps/api/core'
import { ref, readonly, watch } from 'vue'
import { useEngine } from './engine'

/** 一个后台任务。 */
export interface JobInfo {
  /** shell | subagent | image | codemode */
  kind: string
  id: string
  sessionID: string
  /** running | completed | error | cancelled */
  status: string
  title?: string
  time?: { started: number; completed?: number }
  /** 图片任务的产物路径 */
  path?: string
  model?: string
}

const jobs = ref<JobInfo[]>([])
/** 有图片任务在跑吗：界面上据此显示「正在生成图片…」。 */
const imageGenerating = ref(false)
/** 正在查询中：避免同一时刻发好几个请求。 */
let querying = false
let timer: ReturnType<typeof setTimeout> | null = null

/** 还在跑就该继续问：执行中可能正在起图片任务，任务在跑就得盯着它。 */
function shouldPoll(): boolean {
  const engine = useEngine()
  return engine.busy.value || imageGenerating.value
}

/** 查一次当前会话的图片任务。 */
async function refresh(): Promise<void> {
  const sessionId = useEngine().sessionId.value
  if (!sessionId) {
    jobs.value = []
    imageGenerating.value = false
    return
  }
  if (querying) return
  querying = true
  try {
    const list = await invoke<JobInfo[]>('list_jobs', {
      sessionId,
      kind: 'image',
      status: 'running',
    })
    jobs.value = list.filter((job) => job.kind === 'image' && job.status === 'running')
    imageGenerating.value = jobs.value.length > 0
  } catch {
    // experimental 接口不可用时宁可不显示
    jobs.value = []
    imageGenerating.value = false
  } finally {
    querying = false
  }
}

/** 还在跑就接着查：一秒一次，够了。 */
function schedule(): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (!shouldPoll()) return
  timer = setTimeout(() => {
    void refresh().then(schedule)
  }, 1000)
}

/** 会话或执行状态变了：先查一次，再决定要不要继续盯。 */
watch(
  () => [useEngine().sessionId.value, useEngine().busy.value],
  () => {
    void refresh().then(schedule)
  },
  { immediate: true },
)

export function useJobs() {
  return {
    jobs: readonly(jobs),
    imageGenerating: readonly(imageGenerating),
    refresh,
  }
}
