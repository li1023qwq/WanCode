<script setup lang="ts">
import { computed } from "vue"
import MarkdownIt from "markdown-it"
import hljs from "highlight.js/lib/common"
import DOMPurify from "dompurify"
import { useCodeTheme } from "../composables/useCodeTheme"

const props = defineProps<{ text: string }>()

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight(code, lang) {
    if (lang && hljs.getLanguage(lang)) {
      return `<pre class="hljs"><code>${hljs.highlight(code, { language: lang }).value}</code></pre>`
    }
    return `<pre class="hljs"><code>${escapeHtml(code)}</code></pre>`
  },
})

const rendered = computed(() => DOMPurify.sanitize(md.render(props.text ?? "")))

useCodeTheme()
</script>

<template>
  <div class="markdown" v-html="rendered" />
</template>
