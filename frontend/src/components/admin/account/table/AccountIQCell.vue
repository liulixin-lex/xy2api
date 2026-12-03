<template>
  <div v-if="account.platform === 'openai'" class="iq" data-testid="iq-check-cell">
    <AccountSwitch :checked="enabled" :label="t('admin.accounts.iqCheck') + ' · ' + account.name" :disabled="disabled" :busy="busy" tone="iq" @toggle="emit('toggle', $event)" />
    <button
      v-if="lines.length"
      type="button"
      class="iq__lines"
      :aria-label="t('admin.accounts.iqRecords')"
      v-tip="tipCard"
      data-test="iq-lines"
      @click.stop="emit('records')"
    >
      <span v-for="line in lines" :key="line.model" class="iq__line" :data-state="line.state">
        <span class="iq__v" :class="`iq__v--${line.state}`">{{ t(`admin.accounts.table.iqStates.${line.state}`) }}</span> <span class="iq__m" data-testid="iq-target-tag">{{ line.name }}</span>
      </span>
      <span v-if="more > 0" class="iq__more num" data-test="iq-more">{{ t('admin.accounts.table.iqMore', { n: more }) }}</span>
    </button>
    <span v-else-if="!enabled" class="iq-off">{{ t('admin.accounts.iqOff') }}</span>
    <span v-else class="iq__none">—</span>
  </div>
  <span v-else class="iq__none">—</span>
</template>

<script setup lang="ts">
/**
 * IQ check column (spec 4.4, 7c, prototype): the switch and one line per model, at most two, then "+N". Round 17 (#8): no
 * capsule and no dot — each line is the state word in its status ink, smart green, checking (queued included) amber,
 * degraded red, paused the faint ink, then the model's short name in the second ink, uncoloured. Unknown and disabled
 * targets show "—". The records button has one tip card (12.7) listing every model, the folded ones too, with its
 * state, last check and recheck; a tap opens the records, which list every model with its recheck (touch has no hover).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { iqGateEntries, iqModelLabel, isIQBuiltinModel, sortIQTargets } from '@/components/admin/account/iqCheckPresentation'
import { currentTime } from '@/composables/useLiveClock'
import type { Account, IQTargetSummary } from '@/types'
import { vTip, type TipCard, type TipTone } from '@/utils/tip'
import AccountSwitch from './AccountSwitch.vue'
import { formatRemaining, formatShortTime, msLeft } from './accountTime'

const props = defineProps<{ account: Account; disabled?: boolean; busy?: boolean }>()
const emit = defineEmits<{ toggle: [enabled: boolean]; records: [] }>()
const { t } = useI18n()

const targets = computed(() => sortIQTargets(props.account.iq_targets ?? []))
const enabled = computed(() => targets.value.some((target) => isIQBuiltinModel(target.model) && target.enabled))

type LineState = 'smart' | 'degraded' | 'checking' | 'paused'
const stateOf = (target: IQTargetSummary): LineState | null => {
  if (target.state === 'running' || target.state === 'queued') return 'checking'
  if (target.gate_active || target.verdict === 'degraded') return 'degraded'
  if (target.state === 'paused') return 'paused'
  if (target.verdict === 'smart') return 'smart'
  return null
}

// Enabled targets, and disabled ones that still hold a gate or are being checked by hand. Two lines fit; with more,
// "+N" counts the rest (spec 7c).
const allLines = computed(() =>
  targets.value
    .filter((target) => target.enabled || target.gate_active || target.state === 'queued' || target.state === 'running')
    .flatMap((target) => {
      const state = stateOf(target)
      return state ? [{ model: target.model, name: iqModelLabel(target.model), state, target }] : []
    })
)
const lines = computed(() => allLines.value.slice(0, 2))
const more = computed(() => allLines.value.length - lines.value.length)

const gates = computed(() => new Map(iqGateEntries(props.account.extra as Record<string, unknown> | undefined).map((gate) => [gate.model, gate.reset_at])))

/** When the model is checked again: the gate's end while it holds one, else its next run; none while checking or paused. */
function recheckAt(target: IQTargetSummary, state: LineState): string | null {
  if (state === 'checking' || state === 'paused') return null
  const gate = target.gate_active ? gates.value.get(target.model) : undefined
  return gate ?? target.next_run_at ?? null
}

const STATE_TONES: Record<LineState, TipTone | undefined> = { smart: 'ok', degraded: 'error', checking: 'info', paused: undefined }

/** Every model in check: full name, state, last check, recheck ("3m 后", "等待" once due, "—" checking or paused). */
function tipCard(): TipCard {
  return {
    head: [t('admin.accounts.table.tip.iqModel'), t('admin.accounts.table.tip.iqState'), t('admin.accounts.table.tip.iqLastRun'), t('admin.accounts.table.tip.iqRecheck')],
    rows: allLines.value.map(({ target, state }) => {
      const next = recheckAt(target, state)
      const left = next ? msLeft(next, currentTime()) : null
      return [
        target.model,
        { text: t(`admin.accounts.table.iqStates.${state}`), tone: STATE_TONES[state] },
        formatShortTime(target.last_run_at),
        !next ? '—' : left === null ? t('admin.accounts.table.tip.iqDue') : t('admin.accounts.table.tip.iqIn', { time: formatRemaining(t, left) })
      ]
    })
  }
}
</script>

<style scoped>
.iq {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}
.iq__lines {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 0;
  border: 0;
  border-radius: var(--r-ctl);
  background: none;
  cursor: pointer;
  text-align: left;
}
.iq__lines:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
/* Round 17 (#8): a line of plain words, 18px — the state in its status ink, a space, the model in the second ink. The
   model's short name is a word ("Astra"); another model's full name is cut at the column's edge, whole in the tip. */
.iq__line {
  display: flex;
  max-width: 100%;
  align-items: baseline;
  gap: 4px;
  font-size: var(--fs-micro);
  line-height: 18px;
  white-space: nowrap;
}
.iq__v {
  flex: none;
}
.iq__v--smart {
  color: var(--ok-ink);
}
.iq__v--checking {
  color: var(--warn-ink);
}
.iq__v--degraded {
  color: var(--err-ink);
}
.iq__v--paused {
  color: var(--ink-4);
}
/* Round 17: the model name is written whole (round 12: whole or not at all, no ellipsis); a long, unmapped name wraps
   inside the column instead of running into the next one. */
.iq__m {
  min-width: 0;
  color: var(--ink-2);
  white-space: normal;
  overflow-wrap: anywhere;
}
/* Under the pointer the lines underline: they open the records. */
@media (hover: hover) {
  .iq__lines:hover .iq__line {
    text-decoration: underline;
    text-decoration-color: color-mix(in oklab, currentColor 40%, transparent);
    text-underline-offset: 3px;
  }
}
.iq__more {
  color: var(--ink-2);
  font-size: var(--fs-micro);
  line-height: 18px;
}
/* Not switched on: the word in the third ink beside the switch. Round 12: no dashed outline (lane A's count: one in
   every OpenAI row, most of the 60 dashed edges a screen); the switch already shows it is off. */
.iq-off {
  display: inline-flex;
  height: 20px;
  align-items: center;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  white-space: nowrap;
}
.iq__none {
  color: var(--ink-4);
  font-size: var(--fs-small);
}
</style>
