import { watchEffect } from "vue"
import darkCss from "highlight.js/styles/github-dark.css?inline"
import lightCss from "highlight.js/styles/github.css?inline"
import { useThemeStore } from "../stores/theme"

const STYLE_ID = "wancode-hljs-theme"

/**
 * highlight.js 的配色是全局选择器（.hljs-keyword 等），没法用 token 覆盖，
 * 所以两套主题都按 ?inline 读进来，切主题时替换同一个 <style> 的内容。
 * 不这么做的话浅色主题下代码块会是浅字配浅底，直接看不见。
 */
export function useCodeTheme() {
  const theme = useThemeStore()

  watchEffect(() => {
    let node = document.getElementById(STYLE_ID) as HTMLStyleElement | null
    if (!node) {
      node = document.createElement("style")
      node.id = STYLE_ID
      document.head.appendChild(node)
    }
    node.textContent = theme.resolved === "light" ? lightCss : darkCss
  })
}
