/**
 * Round 10: texts for the ⓘ beside a form label (FieldInfo.vue) that are built from more than one message. The tip
 * keeps line breaks: paragraphs are separated by a blank line, list items start with a bullet.
 */
type Translate = (key: string) => string

const CONSENT_KEYS = ['visible', 'moderation', 'permanent'] as const

/** Codex collaboration plaintext: what the switch does, then the three things the admin accepts by turning it on. */
export function collaborationPlaintextInfo(t: Translate): string {
  const consent = CONSENT_KEYS.map((key) => `• ${t(`admin.resilience.settings.collab.consent.${key}`)}`).join('\n')
  return `${t('admin.accounts.openai.collaborationPlaintextDesc')}\n\n${consent}`
}
