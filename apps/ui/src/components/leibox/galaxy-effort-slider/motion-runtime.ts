// GalaxyEffortSlider 的实例生命周期：宿主、Shadow DOM、舞台缩放、可见性、减少动态与清理。
// 这个文件只做 DOM/观测器/帧循环的生命周期，不包含任何滑块状态或视觉算法。
export interface GalaxyRuntimeOptions {
  /** 场景可用高度，默认 516；舞台本身仍是 945×516，按 min(宽/945, 高/516) 缩放 */
  height?: number
  /** 覆盖系统 prefers-reduced-motion；缺省跟随系统 */
  reducedMotion?: boolean
}

export interface GalaxyRuntimeConfig {
  markup: string
  css: string
  width: number
  height: number
}

export interface GalaxyRuntime {
  readonly element: HTMLElement
  readonly root: ShadowRoot
  readonly stage: HTMLElement
  readonly scale: number
  readonly reduced: boolean
  readonly visible: boolean
  options: GalaxyRuntimeOptions
  update(next?: GalaxyRuntimeOptions): void
  onResize(listener: (scale: number) => void): () => void
  onVisibility(listener: (visible: boolean) => void): () => void
  onReducedChange(listener: (reduced: boolean) => void): () => void
  requestFrame(callback: FrameRequestCallback): number
  cancelFrame(id: number): void
  destroy(): void
}

export function createGalaxyRuntime(
  target: HTMLElement,
  config: GalaxyRuntimeConfig,
  initial: GalaxyRuntimeOptions = {},
): GalaxyRuntime {
  const owner = target.ownerDocument
  const browser = owner.defaultView!
  let options: GalaxyRuntimeOptions = { ...initial }
  let scale = 1
  let reduced = false
  let visible = true
  let destroyed = false
  const frames = new Set<number>()
  const resizeListeners = new Set<(scale: number) => void>()
  const visibilityListeners = new Set<(visible: boolean) => void>()
  const reducedListeners = new Set<(reduced: boolean) => void>()

  const element = owner.createElement("div")
  element.dataset.motionSurface = "galaxy-effort-slider"
  element.style.cssText =
    "display:block;position:relative;width:100%;overflow:hidden;isolation:isolate;background:#111111;"
  target.appendChild(element)

  const root = element.attachShadow({ mode: "open" })
  const style = owner.createElement("style")
  style.textContent =
    ":host{display:block;position:relative;width:100%;overflow:hidden;background:#111111}[hidden]{display:none!important}" +
    config.css
  root.append(style)

  const body = owner.createElement("div")
  body.innerHTML = config.markup
  while (body.firstChild) root.append(body.firstChild)

  const demo = root.querySelector<HTMLElement>(".galaxy-effort-demo")
  const stage = root.querySelector<HTMLElement>(".ge-stage")
  if (!demo || !stage) {
    element.remove()
    throw new Error("GalaxyEffortSlider: markup is missing .galaxy-effort-demo or .ge-stage")
  }

  const media = browser.matchMedia("(prefers-reduced-motion: reduce)")
  const readReduced = () => options.reducedMotion ?? media.matches

  function applyHeight() {
    const height = options.height ?? config.height
    element.style.height = `${height}px`
    return height
  }

  function resize() {
    const width = element.clientWidth || config.width
    const height = element.clientHeight || options.height || config.height
    scale = Math.min(width / config.width, height / config.height)
    // 宽高都是 0（隐藏容器）时保留上一次的 scale，等 ResizeObserver 再校正
    if (width > 0 && height > 0) stage.style.setProperty("--ge-scale", String(scale))
    resizeListeners.forEach((listener) => listener(scale))
  }

  function notifyVisibility() {
    element.dataset.visible = String(visible)
    visibilityListeners.forEach((listener) => listener(visible))
  }

  function notifyReduced() {
    const next = readReduced()
    if (next === reduced) return
    reduced = next
    element.dataset.reducedMotion = String(reduced)
    reducedListeners.forEach((listener) => listener(reduced))
  }

  const resizeObserver = new browser.ResizeObserver(resize)
  resizeObserver.observe(element)

  let intersecting = true
  const intersectionObserver = new browser.IntersectionObserver((entries) => {
    intersecting = entries.some((entry) => entry.isIntersecting)
    const next = intersecting && !owner.hidden
    if (next === visible) return
    visible = next
    notifyVisibility()
  })
  intersectionObserver.observe(element)

  const onVisibility = () => {
    const next = intersecting && !owner.hidden
    if (next === visible) return
    visible = next
    notifyVisibility()
  }
  owner.addEventListener("visibilitychange", onVisibility)

  const onMedia = () => notifyReduced()
  media.addEventListener("change", onMedia)

  applyHeight()
  reduced = readReduced()
  element.dataset.reducedMotion = String(reduced)
  element.dataset.visible = String(visible)
  resize()

  const runtime: GalaxyRuntime = {
    element,
    root,
    stage,
    get scale() {
      return scale
    },
    get reduced() {
      return reduced
    },
    get visible() {
      return visible
    },
    options,
    update(next = {}) {
      if (destroyed) return
      options = { ...next }
      runtime.options = options
      applyHeight()
      notifyReduced()
      resize()
    },
    onResize(listener) {
      resizeListeners.add(listener)
      return () => resizeListeners.delete(listener)
    },
    onVisibility(listener) {
      visibilityListeners.add(listener)
      return () => visibilityListeners.delete(listener)
    },
    onReducedChange(listener) {
      reducedListeners.add(listener)
      return () => reducedListeners.delete(listener)
    },
    requestFrame(callback) {
      if (destroyed) return 0
      const id = browser.requestAnimationFrame((time) => {
        frames.delete(id)
        if (!destroyed) callback(time)
      })
      frames.add(id)
      return id
    },
    cancelFrame(id) {
      browser.cancelAnimationFrame(id)
      frames.delete(id)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      frames.forEach((id) => browser.cancelAnimationFrame(id))
      frames.clear()
      resizeObserver.disconnect()
      intersectionObserver.disconnect()
      owner.removeEventListener("visibilitychange", onVisibility)
      media.removeEventListener("change", onMedia)
      resizeListeners.clear()
      visibilityListeners.clear()
      reducedListeners.clear()
      element.remove()
    },
  }

  return runtime
}