<script setup lang="ts">
// 聊天消息的 Markdown 渲染：markdown-it 解析 → highlight.js 高亮 → DOMPurify 清洗。
// 渲染结果通过 v-html 注入，清洗这一步不能省（模型输出属于不可信内容）。
import { computed } from 'vue'
import MarkdownIt from 'markdown-it'
import hljs from 'highlight.js/lib/common'
import DOMPurify from 'dompurify'
import { invoke } from '@tauri-apps/api/core'
import { useCodeTheme } from '../composables/codeTheme'

const props = defineProps<{ text: string }>()

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
})

// 代码块外层加标题栏（语言标签 + 复制按钮）。
// 复制按钮用 data-copy 标记，靠容器上的事件委托处理，v-html 渲染的内容不需要 Vue 组件。
md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx]
  const lang = (token.info || '').trim().split(/\s+/)[0] ?? ''
  const known = lang && hljs.getLanguage(lang) ? lang : ''
  const body = known
    ? hljs.highlight(token.content, { language: known, ignoreIllegals: true }).value
    : escapeHtml(token.content)
  const label = known || '代码'
  return (
    `<div class="code-block">` +
    `<div class="code-head"><span class="code-lang">${escapeHtml(label)}</span>` +
    `<button class="code-copy" type="button" data-copy>复制</button></div>` +
    `<pre class="hljs"><code>${body}</code></pre>` +
    `</div>`
  )
}

// 外链交给系统浏览器打开，WebView 内部不做导航。
md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]
  token.attrSet('class', 'md-ext')
  token.attrSet('rel', 'noopener noreferrer')
  return self.renderToken(tokens, idx, options)
}

const rendered = computed(() => DOMPurify.sanitize(md.render(props.text ?? '')))

/** 复制到剪贴板；WebView2 拒绝 Clipboard API 时退回 execCommand。 */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    document.body.removeChild(area)
    return ok
  }
}

/** 用系统默认浏览器打开外链。 */
async function openExternal(url: string) {
  try {
    await invoke('open_external', { url })
  } catch (e) {
    // 浏览器预览（没有 Tauri 运行时）时直接开新标签
    if (!('__TAURI_INTERNALS__' in window)) {
      window.open(url, '_blank', 'noopener')
      return
    }
    console.warn('打开链接失败', e)
  }
}

async function onClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  if (!target) return

  const copyBtn = target.closest<HTMLElement>('.code-copy')
  if (copyBtn) {
    event.preventDefault()
    const block = copyBtn.closest('.code-block')
    const code = block?.querySelector('code')?.textContent ?? ''
    const ok = await copyText(code)
    copyBtn.textContent = ok ? '已复制' : '复制失败'
    window.setTimeout(() => {
      copyBtn.textContent = '复制'
    }, 1500)
    return
  }

  const link = target.closest<HTMLAnchorElement>('a[href]')
  if (link) {
    event.preventDefault()
    const href = link.getAttribute('href') ?? ''
    if (href) await openExternal(href)
  }
}

useCodeTheme()
</script>

<template>
  <div class="markdown" @click="onClick" v-html="rendered" />
</template>

<style scoped>
.markdown {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-1);
  user-select: text;
  word-break: break-word;
}
.markdown :deep(> *:first-child) { margin-top: 0; }
.markdown :deep(> *:last-child) { margin-bottom: 0; }
.markdown :deep(p) { margin: 0 0 8px; white-space: pre-wrap; }
.markdown :deep(h1),
.markdown :deep(h2),
.markdown :deep(h3),
.markdown :deep(h4) {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--text-1);
  margin: 14px 0 6px;
}
.markdown :deep(ul),
.markdown :deep(ol) {
  margin: 0 0 8px;
  padding-left: 20px;
}
.markdown :deep(li) { margin: 2px 0; }
.markdown :deep(li > p) { margin: 0; }
.markdown :deep(blockquote) {
  margin: 0 0 8px;
  padding: 2px 0 2px 10px;
  border-left: 2px solid var(--stroke-strong);
  color: var(--text-2);
}
.markdown :deep(hr) {
  border: none;
  border-top: 1px solid var(--stroke);
  margin: 12px 0;
}
.markdown :deep(a.md-ext) {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--accent) 40%, transparent);
  cursor: var(--cursor-pointer);
}
.markdown :deep(code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--inset);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
}
.markdown :deep(table) {
  width: 100%;
  margin: 0 0 10px;
  border-collapse: collapse;
  font-size: 12.5px;
}
.markdown :deep(th),
.markdown :deep(td) {
  border: 1px solid var(--stroke);
  padding: 5px 8px;
  text-align: left;
}
.markdown :deep(th) {
  background: var(--inset);
  font-weight: 600;
  color: var(--text-1);
}
.markdown :deep(img) { max-width: 100%; }

/* 代码块：标题栏 + 语法高亮主体 */
.markdown :deep(.code-block) {
  margin: 0 0 10px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--inset);
}
.markdown :deep(.code-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px 4px 10px;
  background: color-mix(in srgb, var(--inset) 60%, var(--card));
  border-bottom: 1px solid var(--stroke);
}
.markdown :deep(.code-lang) {
  font-size: 11px;
  letter-spacing: 0.4px;
  color: var(--text-3);
  text-transform: lowercase;
}
.markdown :deep(.code-copy) {
  border: 1px solid var(--stroke);
  background: var(--card);
  color: var(--text-2);
  border-radius: 6px;
  font-size: 11px;
  padding: 2px 8px;
  cursor: var(--cursor-pointer);
  user-select: none;
}
.markdown :deep(.code-copy:hover) {
  border-color: var(--stroke-strong);
  color: var(--text-1);
}
.markdown :deep(pre.hljs) {
  margin: 0;
  padding: 10px 12px;
  overflow-x: auto;
  background: transparent;
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
}
.markdown :deep(pre.hljs code) {
  padding: 0;
  background: transparent;
  font-size: inherit;
}
</style>
