import type { MotionOptions, MotionController } from "./motion-runtime";

/** WanCode 定制：原包只有 MotionOptions，这里补上真实数据入口与回调 */
export interface GlassFolderFile {
  name: string
  meta?: string
  art?: string
  /**
   * 业务侧标识，回调时原样带回。
   * 注意不能叫 id：引擎内部用 file.id 当 sheet 缓存键，`{...file, id}` 会把外部传的 id 覆盖成下标。
   */
  ref?: string
}

export interface GlassFolderInput {
  label: string
  tone?: "light" | "dark"
  art?: string
  seed?: number
  action?: "add" | "more"
  files?: GlassFolderFile[]
}

export type GlassFolderOptions = MotionOptions & {
  folders?: GlassFolderInput[]
  onSelect?: (folderIndex: number, file: GlassFolderFile) => void
  onOpen?: (folderIndex: number, open: boolean) => void
}

export function mountGlassFolder(target: HTMLElement, options?: GlassFolderOptions): MotionController;
