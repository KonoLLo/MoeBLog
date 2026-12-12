import { ref } from 'vue'

export interface ConfirmAsk {
  title: string
  text?: string
  okText?: string
  cancelText?: string
  /** 删除/清除这类不可逆操作，确认钮走红色 */
  danger?: boolean
}

export const confirmState = ref<(Required<ConfirmAsk> & { open: boolean }) | null>(null)

let settle: ((v: boolean) => void) | null = null

/**
 * 站内确认弹窗，替代浏览器原生 confirm()。
 * 原生弹窗由浏览器渲染，跟站点配色/圆角/字体完全脱节，也不能定制按钮文案。
 */
export function confirmDialog(ask: ConfirmAsk): Promise<boolean> {
  // 前一个还没 settle 就顶掉：先按取消收尾，避免调用方的 Promise 永远挂着
  settle?.(false)

  confirmState.value = {
    title: ask.title,
    text: ask.text ?? '',
    okText: ask.okText ?? '确定',
    cancelText: ask.cancelText ?? '取消',
    danger: ask.danger ?? false,
    open: true,
  }

  return new Promise<boolean>((resolve) => {
    settle = resolve
  })
}

export function answerConfirm(value: boolean) {
  confirmState.value = null
  settle?.(value)
  settle = null
}
