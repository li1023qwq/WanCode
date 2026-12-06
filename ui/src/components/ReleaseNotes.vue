<script setup lang="ts">
// 极简 Markdown 渲染：只覆盖 GitHub Release Notes 常用的标题、列表、代码、粗体与链接
import { computed, h, type FunctionalComponent } from 'vue'

interface InlineToken {
  type: 'text' | 'strong' | 'code' | 'link'
  text: string
  href?: string
}

interface Block {
  type: 'heading' | 'paragraph' | 'item' | 'code' | 'quote'
  level?: number
  tokens: InlineToken[]
  text?: string
}

const props = defineProps<{ body: string }>()

const Inline: FunctionalComponent<{ tokens: InlineToken[] }> = ({ tokens }) =>
  tokens.map(token => {
    switch (token.type) {
      case 'strong':
        return h('strong', token.text)
      case 'code':
        return h('code', token.text)
      case 'link':
        return h('span', { class: 'md-link', title: token.href }, token.text)
      default:
        return token.text
    }
  })

function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > last) tokens.push({ type: 'text', text: text.slice(last, index) })
    const raw = match[0]
    if (raw.startsWith('**')) {
      tokens.push({ type: 'strong', text: raw.slice(2, -2) })
    } else if (raw.startsWith('`')) {
      tokens.push({ type: 'code', text: raw.slice(1, -1) })
    } else {
      const link = /^\[([^\]]+)\]\((.+)\)$/.exec(raw)
      tokens.push({ type: 'link', text: link?.[1] ?? raw, href: link?.[2] })
    }
    last = index + raw.length
  }
  if (last < text.length) tokens.push({ type: 'text', text: text.slice(last) })
  return tokens
}

const blocks = computed<Block[]>(() => {
  const lines = props.body.replace(/\r\n?/g, '\n').split('\n')
  const result: Block[] = []
  let paragraph: string[] = []
  let code: string[] | null = null

  const flush = () => {
    if (paragraph.length) {
      result.push({ type: 'paragraph', tokens: parseInline(paragraph.join(' ')) })
      paragraph = []
    }
  }

  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      if (code) {
        result.push({ type: 'code', tokens: [], text: code.join('\n') })
        code = null
      } else {
        flush()
        code = []
      }
      continue
    }
    if (code) {
      code.push(line)
      continue
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    if (heading) {
      flush()
      result.push({
        type: 'heading',
        level: Math.min(heading[1].length, 4),
        tokens: parseInline(heading[2].trim()),
      })
      continue
    }

    const item = /^\s*(?:[-*+]|\d+\.)\s+(.+)$/.exec(line)
    if (item) {
      flush()
      result.push({ type: 'item', tokens: parseInline(item[1].trim()) })
      continue
    }

    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote) {
      flush()
      result.push({ type: 'quote', tokens: parseInline(quote[1].trim()) })
      continue
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      flush()
      continue
    }

    if (!line.trim()) {
      flush()
      continue
    }
    paragraph.push(line.trim())
  }

  if (code) result.push({ type: 'code', tokens: [], text: code.join('\n') })
  flush()
  return result
})
</script>

<template>
  <div class="notes">
    <template v-for="(block, index) in blocks" :key="index">
      <h4 v-if="block.type === 'heading'" :class="`md-h${block.level}`">
        <Inline :tokens="block.tokens" />
      </h4>
      <p v-else-if="block.type === 'item'" class="md-item">
        <span class="md-bullet">•</span>
        <span><Inline :tokens="block.tokens" /></span>
      </p>
      <blockquote v-else-if="block.type === 'quote'">
        <Inline :tokens="block.tokens" />
      </blockquote>
      <pre v-else-if="block.type === 'code'"><code>{{ block.text }}</code></pre>
      <p v-else><Inline :tokens="block.tokens" /></p>
    </template>
  </div>
</template>

<style scoped>
.notes {
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--text-2);
  display: flex;
  flex-direction: column;
  gap: 5px;
  user-select: text;
}
.notes p { white-space: pre-wrap; }
.md-h1, .md-h2, .md-h3, .md-h4 {
  color: var(--text-1);
  font-size: 12.5px;
  font-weight: 600;
  margin-top: 4px;
}
.md-item {
  display: flex;
  gap: 7px;
  padding-left: 2px;
}
.md-bullet {
  color: var(--text-3);
  line-height: 1.65;
  flex-shrink: 0;
}
blockquote {
  border-left: 2px solid var(--stroke-strong);
  padding-left: 10px;
  color: var(--text-3);
}
pre {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--inset);
  overflow-x: auto;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11.5px;
}
code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--inset);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11.5px;
}
strong { color: var(--text-1); font-weight: 600; }
.md-link {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--accent) 40%, transparent);
  cursor: var(--cursor-help);
}
</style>
