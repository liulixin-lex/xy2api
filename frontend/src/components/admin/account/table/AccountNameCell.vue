<template>
  <div class="account-name" v-tip="title" @click="reveal">
    <a
      v-if="homepage"
      :href="homepage"
      target="_blank"
      rel="noopener noreferrer"
      class="account-name__main account-name__link"
      data-test="account-name"
    >{{ account.name }}</a>
    <span v-else class="account-name__main" data-test="account-name">{{ account.name }}</span>
    <span class="account-name__sub">{{ sub.before }}<span class="account-name__pf" :data-pf="account.platform">{{ platformLabel(account.platform) }}</span>{{ sub.mid }}<span class="cat-ink" :data-cat="typeCat">{{ typeLabel }}</span>{{ sub.after }}</span>
  </div>
</template>

<script setup lang="ts">
/**
 * Name column (prototype): the account name, and "platform · type" below it, each written whole and wrapped within the
 * column's width (on a phone the frozen identity column, mobile list plan). The whole name, email, parent and home page show in the
 * tip on hover, or at once on a tap or click (touch has no hover). On a touch screen the first tap on a linked name
 * shows the tip, the home page in it; a second tap, with the tip showing, opens the site.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Account } from '@/types'
import { platformLabel } from '@/utils/platformColors'
import { sanitizeUrl } from '@/utils/url'
import { usePointerCoarse } from '@/composables/usePointerCoarse'
import { isTipShowing, showTipNow, vTip } from '@/utils/tip'
import { accountTypeLabel } from './accountLabels'
import { categoryCat } from '@/utils/categoryTone'

const props = defineProps<{ account: Account }>()
const { t } = useI18n()

const typeLabel = computed(() => accountTypeLabel(props.account.type, t))

/** "platform · type" with the platform word in its own colour (round 9, data-pf) and the type in its category colour
 *  (round 11, utils/categoryTone.ts; a span, not a CategoryTag, to keep the row's component budget): the locale's line
 *  split where the two go. */
const sub = computed(() => {
  const [before = '', rest = ''] = t('admin.accounts.table.nameSub', { platform: '\u0000', type: '\u0001' }).split('\u0000')
  const [mid = '', after = ''] = rest.split('\u0001')
  return { before, mid, after }
})
const typeCat = computed(() => categoryCat('accountType', props.account.type))

/** An API key account with a safe base URL links its name to the site's home page. */
const homepage = computed(() => {
  const account = props.account
  if (account.type !== 'apikey' || typeof account.credentials?.base_url !== 'string') return ''
  const baseUrl = sanitizeUrl(account.credentials.base_url)
  return baseUrl ? new URL(baseUrl).origin : ''
})

const email = computed(() => {
  const a = props.account
  return a.extra?.email_address || a.extra?.email || a.credentials?.email || a.parent_email || ''
})

const title = computed(() =>
  [props.account.name, email.value, props.account.parent_chatgpt_account_id, homepage.value].filter(Boolean).join('\n')
)
const coarse = usePointerCoarse()
/** A tap or click shows the tip at once. A mouse click on the link opens the site; a tap does once the tip shows. */
const reveal = (event: MouseEvent) => {
  const onLink = event.target instanceof Element && !!event.target.closest('a')
  if (onLink && (!coarse.value || isTipShowing(event.currentTarget))) return
  if (onLink) event.preventDefault()
  showTipNow(event.currentTarget)
}
</script>

<style scoped>
.account-name {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  /* The table's cells do not wrap; a name does, within its column (round 10: a name without spaces too). */
  white-space: normal;
}
/* Written whole (2C): a long name wraps, at its separators first, within its column. */
.account-name__main {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-strong, 600);
  line-height: 18px;
  overflow-wrap: anywhere;
}
/* A link without an underline (prototype); hovering shows one (7i-8). */
.account-name__link {
  text-decoration: none;
  text-underline-offset: 3px;
}
@media (hover: hover) {
  .account-name__link:hover {
    text-decoration: underline;
  }
}
/* Touch: the link's hit area is the whole name block and 4px past it (44px with the two lines); the first tap shows
   the tip, the next opens the site (reveal). */
@media (pointer: coarse) {
  .account-name {
    position: relative;
  }
  .account-name__link::after {
    position: absolute;
    inset: -4px 0;
    content: '';
  }
}
.account-name__pf[data-pf] {
  color: var(--pf-ink);
}
.account-name__sub {
  color: var(--ink-2);
  font-size: var(--fs-micro);
  line-height: 15px;
  overflow-wrap: anywhere;
}
</style>
