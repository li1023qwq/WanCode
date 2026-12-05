// 随包文本（第三方声明 / OpenCode 许可证）的查看状态。
//
// 状态放在模块里：设置页的「关于」分区和主菜单的「帮助」组都要能打开同一份，
// 谁打开的就由根组件统一渲染那个弹窗，页面自己不用各挂一个。

import { reactive, ref } from 'vue'

/** notice = 第三方声明，license = OpenCode 许可证 */
export type LegalKind = 'notice' | 'license'

/** 现在打开的是哪份；null = 没打开。 */
const legalKind = ref<LegalKind | null>(null)

/** 打开一份随包文本。 */
function openLegal(kind: LegalKind) {
  legalKind.value = kind
}

/** 关掉。 */
function closeLegal() {
  legalKind.value = null
}

export function useLegal() {
  // reactive：模板里直接写 legal.kind 就能拿到值，不用 .value
  return reactive({
    kind: legalKind,
    open: openLegal,
    close: closeLegal,
  })
}
