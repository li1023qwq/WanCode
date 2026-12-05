// highlight.js 的配色是全局类名（.hljs-keyword 等），没法用 CSS 变量覆盖，
// 所以深浅两套主题都按 ?inline 读进来，切主题时替换同一个 <style> 的内容。
// 不这么做的话浅色主题下代码块会是浅字配浅底，直接看不见。
import { watchEffect } from 'vue'
import darkCss from 'highlight.js/styles/github-dark.css?inline'
import lightCss from 'highlight.js/styles/github.css?inline'
import { useTheme } from './theme'

const STYLE_ID = 'wancode-hljs-theme'

export function useCodeTheme() {
  const { resolved } = useTheme()

  watchEffect(() => {
    let node = document.getElementById(STYLE_ID) as HTMLStyleElement | null
    if (!node) {
      node = document.createElement('style')
      node.id = STYLE_ID
      document.head.appendChild(node)
    }
    node.textContent = resolved.value === 'light' ? lightCss : darkCss
  })
}
