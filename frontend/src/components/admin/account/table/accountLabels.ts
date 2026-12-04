/** Short labels of an account shared by the accounts table and the quality panel. */
type Translate = (key: string) => string

const TYPE_KEYS: Record<string, string> = { oauth: 'admin.accounts.oauthType', 'setup-token': 'admin.accounts.setupToken', apikey: 'admin.accounts.apiKey' }

export function accountTypeLabel(type: string, t: Translate): string {
  if (type === 'bedrock') return 'AWS Bedrock'
  return TYPE_KEYS[type] ? t(TYPE_KEYS[type]) : type
}

/**
 * The type column's word (round 18: a column of its own): the type's label, or for an OpenAI OAuth account signed in
 * another way, that way ("Agent Identity", "PAT"), and a Google Cloud service account "Vertex" (its form's name for
 * it), as the optional "platform / type" column showed them until round 18 (the name's second line wrote the raw
 * "service_account").
 */
export function accountTypeText(type: string, authMode: string | undefined, t: Translate): string {
  if (type === 'service_account') return t('admin.accounts.vertexLabel')
  if (type === 'oauth' && authMode) {
    const mode = authMode.trim().toLowerCase().replace(/[\s_-]+/g, '')
    if (mode === 'agentidentity') return 'Agent Identity'
    if (mode === 'personalaccesstoken') return 'PAT'
  }
  return accountTypeLabel(type, t)
}
