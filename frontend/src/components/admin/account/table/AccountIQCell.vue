<template>
  <div v-if="account.platform === 'openai'" class="iq" :class="{ 'iq--off': !enabled }" data-testid="iq-check-cell">
    <AccountSwitch :checked="enabled" :label="t('admin.accounts.iqCheck') + ' · ' + account.name" :disabled="disabled" :busy="busy" @toggle="emit('toggle', $event)" />
    <button
      v-if="lines.length"
      type="button"
      class="iq__lines"
      :aria-label="t('admin.accounts.iqRecords')"
      v-tip="tipCard"
      data-test="iq-lines"
      @click.stop="emit('records')"
    >
      <span v-for="line in lines" :key="line.model" class="iq-pill" :data-tone="TONES[line.state]">
        <i aria-hidden="true"></i>
        <b class="iq__v" :class="`iq__v--${line.state}`">
          <Icon v-if="line.state === 'checking'" name="refresh" size="xs" class="iq__spin" />{{ t(`admin.accounts.table.iqStates.${line.state}`) }}
        </b>
        <span class="iq__m" data-testid="iq-target-tag">{{ line.name }}</span>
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
 * IQ check column (spec 4.4, 7c, prototype): the switch and one line per model, at most two, then "+N". The words are
 * only smart (ok green), degraded (error red), checking (queued included, info blue), all at 500, and paused (the
 * secondary text, uncoloured) (12.3); the tip card uses the same tones. Unknown and disabled targets show "—". The records button has one tip card (12.7) listing every model, the folded
 * ones too, with its state, last check and recheck; a tap opens the records, which list every model with its recheck
 * (touch has no hover).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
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
/** The pill's tone (prototype): the verdict in its status colour, checking amber, paused neutral. */
const TONES: Record<LineState, 'ok' | 'err' | 'warn' | 'neutral'> = { smart: 'ok', degraded: 'err', checking: 'warn', paused: 'neutral' }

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
  gap: 4px;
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
/* A verdict pill (prototype): the status dot, the word in its status ink, then the model in the body ink (round 10: the
   two inks set them apart, without a "·"; two pills fit the 60px row). Never cut: the model's short name is at most a
   word ("Astra"), the full name is in the tip card. */
.iq-pill {
  display: inline-flex;
  height: 20px;
  align-items: center;
  gap: 5px;
  padding: 0 8px 0 7px;
  border-radius: var(--r-round);
  background: var(--ok-soft);
  color: var(--ok-ink);
  /* round 13: the capsules' hairline in the verdict's colour (styles/capsule.css) */
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--iq-mark, var(--ok)) var(--cap-line-mix), transparent);
  font-size: var(--fs-micro);
  white-space: nowrap;
}
.iq-pill > i {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: var(--r-round);
  background: var(--ok);
}
.iq__v {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-weight: var(--fw-medium);
}
.iq__m {
  color: var(--ink-1);
}
.iq-pill[data-tone='err'] {
  --iq-mark: var(--err);
  background: var(--err-soft);
  color: var(--err-ink);
}
.iq-pill[data-tone='err'] > i {
  background: var(--err);
}
.iq-pill[data-tone='warn'] {
  --iq-mark: var(--warn);
  background: var(--warn-soft);
  color: var(--warn-ink);
}
.iq-pill[data-tone='warn'] > i {
  background: var(--warn);
}
.iq-pill[data-tone='neutral'] {
  background: var(--surface-raised);
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--ink-2);
}
.iq-pill[data-tone='neutral'] > i {
  background: var(--ink-4);
}
@media (hover: hover) {
  .iq__lines:hover .iq-pill {
    box-shadow: inset 0 0 0 1px color-mix(in oklab, currentColor 28%, transparent);
  }
}
.iq__more {
  padding-left: 4px;
  color: var(--ink-2);
  font-size: var(--fs-micro);
}
/* 9px, 2px from its word, in the word's colour. */
.iq__spin {
  width: 9px;
  height: 9px;
  animation: iq-spin 1.1s linear infinite;
}
.iq--off .iq-pill {
  opacity: 0.6;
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
@keyframes iq-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
