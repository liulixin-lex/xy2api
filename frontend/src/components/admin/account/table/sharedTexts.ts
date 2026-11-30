import { useI18n } from 'vue-i18n'

/**
 * Fixed texts the accounts table writes in every row (column names read out to screen readers, short labels): looked
 * up once per language for all the rows instead of once per row (round 10, T9: the scroll brings rows in a few at a
 * time, and each lookup goes through the message resolver). The returned function reads the language, so a component
 * using it in a computed or its render follows a switch. A text still missing (its key comes back) is not kept.
 */
type Entry = { t: unknown; locale: string | undefined; texts: string[] }
const cache = new Map<string, Entry>()

export function useSharedTexts(keys: readonly string[]): () => string[] {
  const { t, locale } = useI18n()
  const id = keys.join('\n')
  return () => {
    const lang = locale?.value
    const hit = cache.get(id)
    if (hit && hit.t === t && hit.locale === lang) return hit.texts
    const texts = keys.map((key) => t(key))
    if (texts.every((text, index) => text !== keys[index])) cache.set(id, { t, locale: lang, texts })
    return texts
  }
}
