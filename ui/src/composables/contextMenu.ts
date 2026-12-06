// 全局右键菜单：拦截 WebView2 自带的那份右键菜单（里面带着「检查」「在新标签页打开」
// 这类调试 / 跳浏览器的入口），换成应用自己的菜单。
//
// 菜单内容跟着右键位置下面的东西走：
//   链接上            → 打开链接 / 复制链接地址
//   输入框 / 选中文本 → 剪切 / 复制 / 粘贴 / 全选
//   别的地方          → 不弹菜单，只把浏览器那份压下去
//
// 文件树（FileTreeNode）有自己的右键菜单，它在元素上 `.stop` 了，
// 事件冒泡不到 window，这里的全局监听不会跟它抢。

import { readonly, ref } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'

export interface ContextMenuItem {
  label?: string
  hint?: string
  disabled?: boolean
  separator?: boolean
  run?: () => void
}

interface ContextMenuState {
  open: boolean
  x: number
  y: number
  items: ContextMenuItem[]
}

const state = ref<ContextMenuState>({ open: false, x: 0, y: 0, items: [] })

function close() {
  state.value = { ...state.value, open: false }
}

/** 焦点还在原来的输入控件上，编辑类动作才能作用到对的地方。 */
function editableOf(target: EventTarget | null): HTMLElement | null {
  const el = target as Element | null
  if (!el) return null
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el
  if ((el as HTMLElement).isContentEditable) return el as HTMLElement
  return null
}

/** WebView2 拒绝页面脚本直接读剪贴板：先试原生粘贴，失败再从 Rust 侧读。 */
async function pasteInto(el: HTMLElement) {
  let done = false
  try {
    done = document.execCommand('paste')
  } catch {
    done = false
  }
  if (done) return

  const text = await clipboardText()
  if (!text) return
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? el.value.length
    const end = el.selectionEnd ?? start
    el.setRangeText(text, start, end, 'end')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  } else if (el.isContentEditable) {
    document.execCommand('insertText', false, text)
  }
}

/** 读剪贴板文本：先走异步 Clipboard API，不行再退回 Rust 侧。 */
async function clipboardText(): Promise<string> {
  try {
    const text = await navigator.clipboard.readText()
    if (text) return text
  } catch {
    /* 权限被拒或非安全上下文，落到下面 */
  }
  if (!isTauri()) return ''
  return invoke<string>('read_clipboard_text').catch(() => '')
}

/** 用系统浏览器打开外链，WebView 内部不做导航。 */
async function openExternal(url: string) {
  if (!isTauri()) {
    window.open(url, '_blank', 'noopener')
    return
  }
  await invoke('open_external', { url }).catch((e) => console.warn('打开链接失败', e))
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    try {
      document.execCommand('copy')
    } catch {
      /* 剪贴板不可用就算了 */
    }
    document.body.removeChild(area)
  }
}

/**
 * 由右键落点决定菜单里出现什么。
 *
 * 剪贴板状态是异步读的，所以整个函数是 async：粘贴项要按「剪贴板里到底有没有文字」
 * 来决定置灰，而不是拍脑袋。读不到剪贴板时保持粘贴可用，交给 pasteInto 自己兜底。
 */
async function buildItems(event: MouseEvent): Promise<ContextMenuItem[]> {
  const target = event.target as Element | null
  const editable = editableOf(event.target)
  const link = target?.closest?.('a[href]') as HTMLAnchorElement | null
  const selection = window.getSelection()
  const selectedText = selection?.toString().trim() ?? ''
  const hasSelection = selectedText.length > 0

  const items: ContextMenuItem[] = []

  if (link) {
    const href = link.getAttribute('href') ?? ''
    items.push({ label: '打开链接', run: () => void openExternal(href) })
    items.push({ label: '复制链接地址', run: () => void copyText(href) })
    items.push({ separator: true })
  }

  // 输入框 / 选中的任意文字（渲染好的消息、Markdown 都算）都给编辑动作。
  if (editable || hasSelection) {
    if (editable) {
      items.push({
        label: '剪切',
        hint: 'Ctrl+X',
        disabled: !hasSelection,
        run: () => {
          editable.focus()
          document.execCommand('cut')
        },
      })
    }
    items.push({
      label: '复制',
      hint: 'Ctrl+C',
      disabled: !hasSelection,
      run: () => {
        // 焦点离开原控件再复制，选中态仍在文档里，execCommand('copy') 照样生效。
        document.execCommand('copy')
      },
    })
    if (editable) {
      const hasClipboard = (await clipboardText()).length > 0
      items.push({
        label: '粘贴',
        hint: 'Ctrl+V',
        disabled: !hasClipboard,
        run: () => {
          void pasteInto(editable)
        },
      })
    }
    items.push({
      label: '全选',
      hint: 'Ctrl+A',
      run: () => {
        if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
          editable.focus()
          editable.select()
        } else {
          if (editable) editable.focus()
          document.execCommand('selectAll')
        }
      },
    })
  }

  return items
}

/** window 上的 contextmenu 入口：压掉浏览器菜单，有可用的动作才弹自己的。 */
async function onContextMenu(event: MouseEvent) {
  // 右键按下就收起旧菜单；下面再决定要不要弹新的
  close()
  const items = await buildItems(event)
  if (!items.length) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  state.value = { open: true, x: event.clientX, y: event.clientY, items }
}

export function useContextMenu() {
  return {
    state: readonly(state),
    close,
    onContextMenu,
  }
}
