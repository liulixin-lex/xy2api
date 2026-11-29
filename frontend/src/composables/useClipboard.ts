import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { COPY_FEEDBACK_MS } from '@/utils/copyFeedback'

/**
 * 检测是否支持 Clipboard API（需要安全上下文：HTTPS/localhost）
 */
function isClipboardSupported(): boolean {
  return !!(navigator.clipboard && window.isSecureContext)
}

/**
 * 降级方案：使用 textarea + execCommand
 * 使用 textarea 而非 input，以正确处理多行文本
 */
function fallbackCopy(text: string): boolean {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
  document.body.appendChild(textarea)
  textarea.focus({ preventScroll: true })
  textarea.select()
  textarea.setSelectionRange(0, textarea.value.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}

export type CopyKey = string | number

export interface CopyOptions {
  /** Which button the copy came from, for pages with several (copiedKey); the copied text when left out. */
  key?: CopyKey
  /**
   * A toast for a copy with no button left to answer on (a menu item that closes, a link that navigates). A copy
   * button never passes one: the button itself turns to "copied".
   */
  toast?: string
}

/**
 * Copy with the site's one feedback (batch 4E): the button that asked turns to "copied" in place for 1.5s
 * (`copied`, or `copiedKey` when a page has several), no toast; a failed copy says so in a toast.
 */
export function useClipboard() {
  const { t } = useI18n()
  const appStore = useAppStore()
  const copied = ref(false)
  const copiedKey = ref<CopyKey | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined

  const copyToClipboard = async (text: string, options: CopyOptions = {}): Promise<boolean> => {
    if (!text) return false

    let success = false

    if (isClipboardSupported()) {
      try {
        await navigator.clipboard.writeText(text)
        success = true
      } catch {
        success = fallbackCopy(text)
      }
    } else {
      success = fallbackCopy(text)
    }

    if (success) {
      copied.value = true
      copiedKey.value = options.key ?? text
      if (options.toast) appStore.showSuccess(options.toast)
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        copied.value = false
        copiedKey.value = null
        timer = undefined
      }, COPY_FEEDBACK_MS)
    } else {
      appStore.showError(t('common.copyFailed'))
    }

    return success
  }

  return { copied, copiedKey, copyToClipboard }
}
