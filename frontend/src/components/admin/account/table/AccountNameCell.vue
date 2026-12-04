<template>
  <div class="account-name" v-tip="title" @click="reveal">
    <a
      v-if="homepage"
      :href="homepage"
      target="_blank"
      rel="noopener noreferrer"
      class="account-name__main account-name__link"
      data-test="account-name"
    ><BreakText :text="account.name" kind="slug" /></a>
    <span v-else class="account-name__main" data-test="account-name"><BreakText :text="account.name" kind="slug" /></span>
  </div>
</template>

<script setup lang="ts">
/**
 * Name column (prototype): the account name alone (round 18, G1: its platform and type are columns of their own; until
 * round 18 they were a second line here, "platform · type"). It is written whole and wraps only at its natural points
 * (after "-", "_", ".", "/" and at a space; BreakText) within the column's cap (on a phone the frozen identity column,
 * mobile list plan). The whole name, email, parent and home page show in the
 * tip on hover, or at once on a tap or click (touch has no hover). On a touch screen the first tap on a linked name
 * shows the tip, the home page in it; a second tap, with the tip showing, opens the site.
 */
import { computed } from 'vue'
import type { Account } from '@/types'
import { sanitizeUrl } from '@/utils/url'
import { usePointerCoarse } from '@/composables/usePointerCoarse'
import { isTipShowing, showTipNow, vTip } from '@/utils/tip'
import BreakText from '@/components/common/BreakText.vue'

const props = defineProps<{ account: Account }>()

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
  /* The table's cells do not wrap; a name does, at its natural points, within its column's cap (Column.wrap). */
  white-space: normal;
}
/* Written whole (2C): a long name wraps at its separators only (round 18, G4: never inside a word). */
.account-name__main {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-strong, 500);
  line-height: 18px;
}
/* A phone's frozen identity column is narrower than some unbroken names: there a name may still break anywhere, so it
   is never cut (mobile list plan). */
@media (max-width: 767px) {
  .account-name__main,
  .account-name__main :deep(.bt) {
    overflow-wrap: anywhere;
  }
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
</style>
