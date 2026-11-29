import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

/** The phone layout's breakpoint (the phone prototype's `@media (max-width: 820px)`). */
export const PHONE_QUERY = '(max-width: 820px)'

/** Whether the viewport is phone-wide, following resizes. False until mounted and where matchMedia is missing. */
export function usePhone(): Ref<boolean> {
  const phone = ref(false)
  let mq: MediaQueryList | null = null
  const sync = () => (phone.value = !!mq?.matches)
  onMounted(() => {
    mq = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY) : null
    sync()
    mq?.addEventListener?.('change', sync)
  })
  onBeforeUnmount(() => mq?.removeEventListener?.('change', sync))
  return phone
}
