// 工作区技能：引擎 2.3.2 的 `GET /api/skill`。
//
// 技能是工作区里的技能定义，选中后作为 `skills[]` 附在下一条消息上，
// 引擎会照着它做事。目录由 Rust 侧从工作区状态里取，前端不用传。
import { invoke } from '@tauri-apps/api/core'
import { ref, readonly } from 'vue'

/** 一个技能。 */
export interface SkillInfo {
  id: string
  name: string
  description?: string
  /** 引擎是否会在合适的时机自动调用这个技能 */
  autoinvoke?: boolean
  path: string
  content: string
}

const skills = ref<SkillInfo[]>([])
const loading = ref(false)
/** 已经拉过一次：技能列表很少变，别每次开浮层都重新问一遍引擎。 */
const loaded = ref(false)

/** 拉一次当前工作区的技能。 */
async function refresh(): Promise<void> {
  loading.value = true
  try {
    skills.value = await invoke<SkillInfo[]>('list_skills')
    loaded.value = true
  } catch {
    skills.value = []
  } finally {
    loading.value = false
  }
}

/** 还没拉过才拉：已拉过就直接用缓存。 */
async function ensure(): Promise<void> {
  if (loaded.value) return
  await refresh()
}

export function useSkills() {
  return {
    skills: readonly(skills),
    loading: readonly(loading),
    loaded: readonly(loaded),
    refresh,
    ensure,
  }
}
