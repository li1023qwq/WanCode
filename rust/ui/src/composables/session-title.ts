import { ref, watch } from 'vue'

/**
 * AI 摘要/自动命名会话标题（不超过 6 个全角字）
 * 可替换为后端 API/模型服务，初版简单做法可直接裁剪+去除无效词
 */
export async function aiSummarizeTitle(original: string): Promise<string> {
  // 直接五字优先方案；如果有更复杂需求可送后端
  let text = (original || '')
    .replace(/：.*$/g, '')         // 删副标题
    .replace(/[，。,.]/g, '')      // 删标点
    .replace(/\s+/g, '')          // 删多余空格
    .replace(/讨论|请问|思考|总结|问题|测试|未命名会话/gi, '') // 太水的词删掉
    .slice(0, 6)
  if (!text) text = '会话'  // fallback
  return text
}

/**
 * 传入会话/工作区长标题，自动异步刷新短标题。使用方式：
 * const { shortTitle, updateShortTitle } = useShortTitle()
 */
export function useShortTitle(original: string | (() => string)) {
  const shortTitle = ref('')
  async function updateShortTitle() {
    const base = typeof original === 'function' ? original() : original
    shortTitle.value = await aiSummarizeTitle(base)
  }
  watch(
    () => (typeof original === 'function' ? original() : original),
    updateShortTitle,
    { immediate: true }
  )
  return { shortTitle, updateShortTitle }
}
