<template>
  <!-- No group and no right to place one (round 12 review, Astra must-fix 6): a faint "—", with a mouse or on touch;
       a "+" there promised an edit the sheet could not offer. -->
  <span v-if="!groups.length && readonly" class="pills-none" data-test="group-pill-none">—</span>
  <!-- Touch (mobile list plan): the whole cell is one button that lists every group in a bottom sheet, each 48px high:
       its dot, name and state; a group with quality data opens the quality panel on it; managers edit the groups from
       the sheet's foot. The pills are drawn as they are, without hit zones of their own. -->
  <button
    v-else-if="coarse"
    ref="cellRef"
    type="button"
    class="pills pills--touch"
    :class="{ 'pills--center': groups.length <= 3 }"
    :data-groups-cell="account.id"
    :data-quality-opener="openerKey"
    aria-haspopup="dialog"
    :aria-label="sheetOpenLabel"
    data-test="group-pills"
    @click="openSheet"
  >
    <span v-if="!groups.length" class="pill pill--empty" aria-hidden="true" data-test="group-pill-empty"><Icon name="plus" size="xs" /></span>
    <span v-for="pill in shownPills" :key="pill.group.id" class="pill" :class="{ 'pill--nodot': !pill.state }" :data-pf="pill.pf" :data-group-plan="pill.group.subscription_type || 'standard'" :data-group-id="pill.group.id" aria-hidden="true" data-test="group-pill">
      <span v-if="pill.state" class="pill__dot"><span class="status-dot" :class="`status-dot--${DOT_TONES[pill.state]}`" aria-hidden="true"></span></span>
      <span class="pill__text" :class="{ 'pill__text--latin': pill.latin }">{{ pill.text }}</span>
    </span>
    <span v-if="rest.length" class="pill pill--more" :class="{ 'pill--nodot': !restWorst }" aria-hidden="true" data-test="group-pill-more">
      <span v-if="restWorst" class="pill__dot"><span class="status-dot" :class="`status-dot--${DOT_TONES[restWorst.state]}`" aria-hidden="true"></span></span>
      <span class="pill__text">+{{ rest.length }}</span>
    </span>
    <BottomSheet v-if="sheetMounted" :show="sheetOpen" :title="t('admin.accounts.table.groupsSheetTitle', { name: account.name })" test-id="groups-sheet" @close="sheetOpen = false">
      <ul v-if="groups.length" class="gsheet">
        <li v-for="item in sheetItems" :key="item.group.id">
          <button v-if="item.state" type="button" class="gsheet__item" :data-group-id="item.group.id" data-test="groups-sheet-item" @click="openGroup(item.group.id)">
            <span class="status-dot" :class="`status-dot--${DOT_TONES[item.state]}`" aria-hidden="true"></span>
            <span class="gsheet__name">{{ item.group.name }}</span>
            <span class="gsheet__state">{{ stateLabel(item.state) }}</span>
          </button>
          <div v-else class="gsheet__item gsheet__item--plain" :data-group-id="item.group.id" data-test="groups-sheet-item">
            <span class="gsheet__name">{{ item.group.name }}</span>
            <span class="gsheet__state">{{ t('admin.accounts.table.pillNoQuality') }}</span>
          </div>
        </li>
      </ul>
      <p v-else class="gsheet__none">{{ t('admin.accounts.table.groupsSheetNone') }}</p>
      <template v-if="!readonly" #footer>
        <button type="button" class="btn btn-secondary" data-test="groups-sheet-edit" @click="editGroups">{{ t('admin.accounts.editGroups') }}</button>
      </template>
    </BottomSheet>
  </button>
  <div v-else class="pills" :class="{ 'pills--center': groups.length <= 3 }" :data-groups-cell="account.id" data-test="group-pills">
    <button
      v-if="!groups.length"
      type="button"
      class="pill pill--empty"
      :aria-label="t('admin.accounts.table.pillEmptyLabel', { name: account.name })"
      data-test="group-pill-empty"
      :data-groups-opener="account.id"
      @click="emit('edit-groups', $event)"
    >
      <span class="pill--empty__dash" aria-hidden="true">—</span>
      <Icon name="plus" size="xs" class="pill--empty__plus" />
    </button>

    <template v-for="pill in shownPills" :key="pill.group.id">
      <span
        class="pill"
        :class="{ 'pill--nodot': !pill.state }"
        :data-pf="pill.pf"
        :data-group-plan="pill.group.subscription_type || 'standard'"
        :data-group-id="pill.group.id"
        data-test="group-pill"
      >
        <button
          v-if="pill.state"
          type="button"
          class="pill__dot"
          :aria-label="t('admin.accounts.table.pillDotLabel', { name: pill.group.name, state: stateLabel(pill.state) })"
          v-tip="quietTip(`pill:${pill.group.id}`, () => pillCard(pill.group, pill.state))"
          :data-quality-opener="qualityOpenerKey(account.id, pill.group.id)"
          data-test="group-pill-dot"
          @click="hush(`pill:${pill.group.id}`); emit('open-quality', pill.group.id)"
        >
          <span class="status-dot" :class="`status-dot--${DOT_TONES[pill.state]}`" aria-hidden="true"></span>
        </button>
        <button
          type="button"
          class="pill__text"
          :class="{ 'pill__text--latin': pill.latin }"
          :disabled="readonly"
          :aria-label="t('admin.accounts.table.pillTextLabel', { name: pill.group.name })"
          v-tip="quietTip(`pill:${pill.group.id}`, () => pillCard(pill.group, pill.state))"
          data-test="group-pill-text"
          :data-groups-opener="account.id"
          @click="hush(`pill:${pill.group.id}`); emit('edit-groups', $event)"
        >{{ pill.text }}</button>
      </span>
    </template>

    <span v-if="rest.length" class="pill pill--more" :class="{ 'pill--nodot': !restWorst }" data-test="group-pill-more">
      <button
        v-if="restWorst"
        type="button"
        class="pill__dot"
        :aria-label="t('admin.accounts.table.pillMoreWorst', { n: rest.length, state: stateLabel(restWorst.state) })"
        v-tip="quietTip('more', moreTip)"
        :data-quality-opener="qualityOpenerKey(account.id, restWorst.group.id)"
        @click="hush('more'); emit('open-quality', restWorst.group.id)"
      >
        <span class="status-dot" :class="`status-dot--${DOT_TONES[restWorst.state]}`" aria-hidden="true"></span>
      </button>
      <button
        type="button"
        class="pill__text"
        :aria-label="t('admin.accounts.table.pillMoreLabel', { n: rest.length })"
        v-tip="quietTip('more', moreTip)"
        data-test="group-pill-more-text"
        @click="showTipNow($event.currentTarget)"
      >+{{ rest.length }}</button>
    </span>
  </div>
</template>

<script setup lang="ts">
/**
 * Groups column (spec 4.3, prototype): the account's pills in the groups page's order. Round 18 (G4, G5): a pill is as
 * wide as its text — a real alias in the pill's 50px, a group without one its whole name (until round 18 a 3×3 grid of
 * 50px pills cut a name to "Gem") — and the pills flow in at most two rows inside the column's cap (GROUPS_WRAP,
 * accountGroups.packPills); what does not fit is "+N" with the worst folded state. Hovering or clicking its text lists
 * every folded group (spec 4.3, 7d-7), its dot opens the worst one. Each pill has two hit
 * zones: the dot opens the quality panel on that group, the text edits the account's groups; both show the group's
 * tip card (12.7): its full name and state, and the state's data. Non-OpenAI accounts have no quality data and no dot.
 *
 * On a touch screen (coarse pointer, whatever the width; mobile list plan) 50x20 pills are too small to hit: the whole
 * cell opens a bottom sheet listing every group (its dot, name and state, 48px each); one with quality data opens the
 * quality panel on that group, and managers edit the groups from the sheet's foot (`edit-groups-at`, with the cell as
 * the picker's anchor). Editing also goes through the row menu's "edit groups". A mouse keeps the two zones.
 */
import { computed, nextTick, onScopeDispose, ref, watch, type WatchStopHandle } from 'vue'
import BottomSheet from '@/components/common/BottomSheet.vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import type { StatusDotTone } from '@/components/common/StatusDot.vue'
import { usePointerCoarse } from '@/composables/usePointerCoarse'
import { qualityOpenerKey } from '@/composables/useSchedLayers'
import type { Account, AdminGroup } from '@/types'
import type { BackendDim, BackendLineDetail, BackendRear, BackendTrial } from '@/api/admin/schedQualityTypes'
import { basisReading, endTime, knownDim, LACK_UNITS, lacksText, lineStay, rearStay, trialNote, trialStay } from '@/components/admin/account/quality/qualityPanel'
import { anyOverlayOpen, overlaysClosed } from '@/utils/overlayStack'
import { DASH, kindName } from '@/utils/schedQualityFormat'
import { hideTip, showTipNow, vTip, type TipCard, type TipCell, type TipContent, type TipTone } from '@/utils/tip'
import { groupPillText, isLatinPillText } from '@/utils/groupAlias'
import { groupDotState, packPills, pillWidth, worstDotState, type AccountQualityView, type GroupDotState } from './accountGroups'
import { GROUPS_WRAP } from './accountColumns'
import { formatShortTime } from './accountTime'

const props = defineProps<{
  account: Account
  /** The account's groups, already in the groups page's order. */
  groups: AdminGroup[]
  /**
   * The account's quality summary; null for accounts without quality data. Round 20: or a getter of it, read in this
   * cell's own render: the accounts table passes one, so a new summary re-renders this cell and not its whole row (the
   * table runs its cell slots in the row's render).
   */
  quality: AccountQualityView | null | (() => AccountQualityView | null)
  readonly?: boolean
  /** Quality scheduling is switched off (a fresh summary's global_enabled; a stale one cannot tell): an unknown dot says so. */
  gateOff?: boolean
}>()
const emit = defineEmits<{
  'open-quality': [groupId: number]
  'edit-groups': [event: MouseEvent]
  /** The touch sheet's "edit groups": the picker opens beside the cell, focus coming back to it. */
  'edit-groups-at': [opener: HTMLElement]
}>()
const { t, te } = useI18n()
const coarse = usePointerCoarse()

// Trial is blue (info); unknown keeps the grey of the former "observing". The dots are StatusDot's span written in
// place (round 10, T9): the same element and classes, without a component instance for each pill of each row.
const DOT_TONES: Record<GroupDotState, StatusDotTone> = { ok: 'ok', back: 'back', exempt: 'exempt', trial: 'info', unknown: 'observe', stopped: 'off' }
const stateLabel = (state: GroupDotState) => t(`admin.accounts.table.dotStates.${state}`)
const TIP_TONES: Record<GroupDotState, TipTone> = { ok: 'ok', back: 'back', exempt: 'exempt', trial: 'info', unknown: 'observe', stopped: 'stopped' }
const stateCell = (state: GroupDotState): TipCell => ({ text: stateLabel(state), tone: TIP_TONES[state], dot: true })

const quality = computed(() => (typeof props.quality === 'function' ? props.quality() : props.quality))
const stateOf = (group: AdminGroup): GroupDotState | null => (quality.value ? groupDotState(quality.value, group.id) : null)

/** Round 20: each pill's text and both of its widths follow the groups only, not every new summary. */
const pillTexts = computed(() =>
  props.groups.map((group) => {
    const text = groupPillText(group)
    return { group, text, latin: isLatinPillText(text), pf: group.platform || undefined, dotWidth: pillWidth(text, true), plainWidth: pillWidth(text, false) }
  })
)
const allPills = computed(() =>
  pillTexts.value.map(({ group, text, latin, pf, dotWidth, plainWidth }) => {
    const state = stateOf(group)
    // The pill takes its platform's wash, ink and hairline, as every group capsule (round 13, as upstream: a group is
    // its platform's colour); a dot at its left keeps the group's scheduling state (round 10: the pill was neutral
    // beside a dot).
    return { group, text, latin, state, pf, width: state ? dotWidth : plainWidth }
  })
)
const split = computed(() => packPills(allPills.value, (pill) => pill.width, GROUPS_WRAP))
const shownPills = computed(() => split.value.shown)
const rest = computed(() => split.value.rest.map((pill) => pill.group))

// ---- Touch: the cell's bottom sheet ----
/** The cell's name (round 20: kept while the account's name and group count stay, not written again on every summary). */
const sheetOpenLabel = computed(() => t('admin.accounts.table.groupsSheetOpen', { name: props.account.name, n: props.groups.length }))
const cellRef = ref<HTMLElement | null>(null)
const sheetOpen = ref(false)
/**
 * The sheet is created on first use (round 10): a closed dialog still puts its anchors into <body>, and a row the list
 * windows into view while it scrolls must not change <body>.
 */
const sheetMounted = ref(false)
let stopPointerWatch: WatchStopHandle | undefined
const openSheet = () => {
  // Only an opened sheet needs to react to a pointer change. The component scope owns this synchronous setup watcher
  // through explicit disposal because it starts in a click handler.
  stopPointerWatch ??= watch(coarse, (touch) => { if (!touch) sheetOpen.value = false })
  sheetMounted.value = true
  sheetOpen.value = true
}
/** The quality panel gives focus back to the element with its opener key: the cell, for the group opened last. */
const openerKey = ref<string | undefined>(undefined)
const sheetItems = computed(() => props.groups.map((group) => ({ group, state: stateOf(group) })))
// The sheet belongs to the touch layout: leaving it (a mouse becomes the main pointer) closes the sheet, so it does not
// open again by itself on the next switch back to touch.
onScopeDispose(() => stopPointerWatch?.())
/** The sheet closes first (focus back on the cell), then the layer it asked for opens. */
const openGroup = async (groupId: number) => {
  openerKey.value = qualityOpenerKey(props.account.id, groupId)
  sheetOpen.value = false
  await nextTick()
  emit('open-quality', groupId)
}
const editGroups = async () => {
  sheetOpen.value = false
  await nextTick()
  if (cellRef.value) emit('edit-groups-at', cellRef.value)
}
const restWorst = computed(() => {
  if (!quality.value) return null
  const states = rest.value.map((group) => ({ group, state: stateOf(group)! }))
  const worst = worstDotState(states.map((item) => item.state))
  return worst ? states.find((item) => item.state === worst)! : null
})

const lineName = (dim: BackendDim) => t(`admin.schedQuality.dim.${dim}`)
const qualityModelLabel = (model: string) => ({ 'gpt-6-astra': 'Astra', 'gpt-6.1-sol': 'Sol' })[model] ?? model
/** A line on its own row of the card, named as the panel's column it sits in (首字慢: the reading is a share). */
const colName = (dim: BackendDim) => t(`admin.schedQuality.panel.col.${dim}`)
const reasonCell = (lines: BackendDim[]): TipCell => ({ text: lines.map((line) => t(`admin.accounts.table.dimReasons.${line}`)).join('、'), tone: 'back' })
/** "15:30 复核": the review of the line at the back that ends last. */
const rearEnd = (item: BackendRear) => rearStay(t, item.until)
/** "15:10 起 · 最晚 17:10": when the trial that ends last started, and when it ends at the latest. */
const trialEnd = (item: BackendTrial) => trialStay(t, item.trial_started_at, item.until)
/** A stay with its line named before it, when the answer says which line it is of. */
const namedEnd = (line: unknown, stay: string) => {
  const dim = knownDim(line)
  return dim ? lineStay(t, lineName(dim), stay) : stay
}
/**
 * A restricted line on its own row (the model named on the first of its rows), written by the line's own identity:
 * at the rear what the decision that put it there read against it ("76.2 / 86", as the panel's cell and the opened
 * decision show it) and its own review; on trial its latest assessment (达标 in green, what it still lacks, or unknown)
 * and when it ends at the latest. A line whose record keeps neither (no basis, not assessed on trial yet) has a grey
 * dash there, as the panel's cell.
 */
function lineRow(model: string, detail: BackendLineDetail, identity: 'rear' | 'trial'): (string | TipCell)[] {
  if (identity === 'rear') {
    const reading = basisReading(detail.basis)
    return [model, colName(detail.line), reading ? { text: reading, tone: 'back' } : MISSING, rearStay(t, detail.until)]
  }
  const note = detail.last_eval ? trialNote(detail.last_eval, detail.line, t) : null
  return [model, colName(detail.line), note && note.text !== DASH ? { text: note.text, tone: note.pass ? 'ok' : 'info' } : MISSING, trialEndBy(detail.until)]
}

/**
 * A model's rows: a row per restricted line when the answer has them (an item of rear[] lists its lines on trial too;
 * a line without its identity takes the item's kind). An older answer has no lines of their own: at the back, its line
 * that ends last with the model's review on the first row and its other lines under it, or the lines together beside
 * the review when it does not say which; on trial, the line that ends last with its start and latest end.
 */
function modelRows(item: BackendRear | BackendTrial, kind: 'rear' | 'trial', own: boolean): (string | TipCell)[][] {
  const model = qualityModelLabel(item.model)
  if (own && item.line_details) return item.line_details.map((detail, index) => lineRow(index === 0 ? model : '', detail, detail.identity ?? kind))
  if (kind === 'trial') {
    const line = knownDim(item.until_line)
    return [[model, line ? { text: lineName(line), tone: 'info' } : { text: DASH, tone: 'muted' }, trialEnd(item as BackendTrial)]]
  }
  const rear = item as BackendRear
  const last = knownDim(rear.until_line)
  if (!last) return [[model, reasonCell(rear.lines), rearEnd(rear)]]
  return [[model, reasonCell([last]), rearEnd(rear)], ...rear.lines.filter((line) => line !== last).map((line) => ['', reasonCell([line]), ''])]
}

/** A figure the record does not have: a grey dash. */
const MISSING: TipCell = { text: DASH, tone: 'muted' }

/** Every model of the card has its lines on their own (all rows then have the same columns). */
const ownLines = (items: (BackendRear | BackendTrial)[]) => items.every((item) => !!item.line_details?.length)

/** "最晚 17:10": when a line's trial ends at the latest. */
const trialEndBy = (until: string) => t('admin.schedQuality.stay.trialEnd', { time: formatShortTime(until) })

/**
 * The widest text of each column of a card of lines, so the card keeps one width whatever the figures and times this
 * time, at the back or on trial alike (the model is as long as its name): every line's name, the widest reading and
 * assessment, the review and the trial's end at their widest clock (digits are of one width).
 */
function lineSizer(): string[] {
  const names = (['ttfo', 'error', 'cache'] as const).map(colName)
  const lacks = [null, ...LACK_UNITS].map((unit) => lacksText(t, unit, 99, 99))
  const notes = ['100.0 / 99.9', t('admin.schedQuality.verdict.pass'), t('admin.schedQuality.verdict.unknown'), ...lacks]
  const stays = [t('admin.schedQuality.stay.rear', { time: '00:00' }), t('admin.schedQuality.stay.trialEnd', { time: '00:00' })]
  return ['', names.join('\n'), notes.join('\n'), stays.join('\n')]
}
/** The group's model that ends last; one with a known end before any without. */
const lastOf = <T extends { group_id: number; until?: string | null }>(items: T[], group: AdminGroup) =>
  items.filter((item) => item.group_id === group.id).reduce<T | undefined>((last, item) => (!last || endTime(item.until) > endTime(last.until) ? item : last), undefined)

const exemptionOf = (quality: AccountQualityView, group: AdminGroup) =>
  quality.exemptions.find((item) => item.group_id === group.id) ?? quality.exemptions.find((item) => item.group_id === 0)
const exemptEnd = (expiresAt: string | null | undefined) => (expiresAt ? formatShortTime(expiresAt) : t('admin.accounts.table.tip.forever'))

/**
 * The rows of the group's state (12.7): at the back or on trial a row per restricted line of every restricted model,
 * the models by name (older answers: a model at the back on the row of its line that ends last with its review, its
 * other lines under it; a model on trial with its line, start and latest end); the exemption, …
 */
function stateRows(group: AdminGroup, state: GroupDotState): TipCard['rows'] {
  const summary = quality.value
  if (!summary) return []
  // At the back or on trial: every restricted model of the group, whichever list it came in (a model with one line at
  // the rear and one on trial comes as a rear item; a model only on trial, beside one at the rear, as a trial item).
  if (state === 'back' || state === 'trial') {
    const items = [
      ...(summary.rear ?? []).filter((item) => item.group_id === group.id).map((item) => ({ item, kind: 'rear' as const })),
      ...(summary.trial ?? []).filter((item) => item.group_id === group.id).map((item) => ({ item, kind: 'trial' as const }))
    ].sort((a, b) => (a.item.model < b.item.model ? -1 : a.item.model > b.item.model ? 1 : 0))
    const own = ownLines(items.map(({ item }) => item))
    return items.flatMap(({ item, kind }) => modelRows(item, kind, own))
  }
  if (state === 'exempt') {
    const exemption = exemptionOf(summary, group)
    const rows = [[t('admin.accounts.table.tip.exemptUntil'), exemptEnd(exemption?.expires_at)]]
    return exemption?.reason ? [...rows, [t('admin.accounts.table.tip.reason'), exemption.reason]] : rows
  }
  // Unknown may come from any of the three lines: the panel has each line's evidence. With quality scheduling switched
  // off nothing is judged, as the panel says (a group's own gate is not in the summary).
  if (state === 'unknown') {
    return [[t('admin.accounts.table.tip.reason'), t(props.gateOff ? 'admin.schedQuality.identity.gateOffGlobal' : 'admin.accounts.table.tip.unknownWhy')]]
  }
  if (state === 'stopped' && summary.stop) {
    const rows = [
      [t('admin.accounts.table.tip.reason'), kindName(summary.stop.reason, t, te)],
      [t('admin.accounts.table.tip.source'), t(`admin.accounts.table.tip.sources.${summary.stop.source === 'manual' ? 'manual' : 'auto'}`)]
    ]
    return summary.stop.until ? [...rows, [t('admin.accounts.table.tip.resume'), formatShortTime(summary.stop.until)]] : rows
  }
  return []
}

/**
 * A click on a hit zone that opens the quality panel or the group picker puts its tip away at once, and while that
 * layer is open neither zone of the same pill shows the card, the two zones showing the same one (7i-3, 12.12-8); once
 * the layer closes the pill's card is back, even with some other layer open (7m-2). Other pills' cards show as usual.
 */
let quiet: { pill: string; closed: number } | null = null
const hush = (pill: string) => {
  quiet = { pill, closed: overlaysClosed() }
  hideTip()
}
const quietTip = (pill: string, content: () => TipContent) => () => {
  if (quiet && overlaysClosed() !== quiet.closed) quiet = null
  return quiet?.pill === pill && anyOverlayOpen() ? '' : content()
}

/**
 * The group's card: its full name, its state at the top right and the state's rows; no state without quality data. Rows
 * of lines (at the back or on trial, from an answer with each line's own) are four columns kept at their widest.
 */
function pillCard(group: AdminGroup, state: GroupDotState | null): TipCard {
  if (!state) return { title: group.name, chip: { text: t('admin.accounts.table.pillNoQuality'), tone: 'muted' } }
  const rows = stateRows(group, state) ?? []
  const ofLines = (state === 'back' || state === 'trial') && rows[0]?.length === 4
  return ofLines ? { title: group.name, chip: stateCell(state), rows, sizer: lineSizer() } : { title: group.name, chip: stateCell(state), rows }
}

/** "+N": a row per folded group, with its dot and state and, at the back or on trial, the line that ends last, or when its exemption ends. */
function moreTip(): TipCard {
  const title = t('admin.accounts.table.pillMore', { n: rest.value.length })
  const summary = quality.value
  if (!summary) return { title, chip: { text: t('admin.accounts.table.pillNoQuality'), tone: 'muted' }, rows: rest.value.map((group) => [group.name]) }
  return {
    title,
    rows: rest.value.map((group) => {
      const state = stateOf(group)!
      const rear = state === 'back' ? lastOf(summary.rear ?? [], group) : undefined
      const trial = state === 'trial' ? lastOf(summary.trial ?? [], group) : undefined
      const end = rear
        ? namedEnd(rear.until_line, rearEnd(rear))
        : trial
          ? namedEnd(trial.until_line, trialEnd(trial))
          : state === 'exempt'
            ? exemptEnd(exemptionOf(summary, group)?.expires_at)
            : ''
      return [group.name, stateCell(state), end]
    })
  }
}
</script>

<style scoped>
@reference "../../../../style.css";

/* Round 10: the pill sized for the console's larger type, here only: two Chinese characters at 13px or three letters
   and digits at 12px beside a 14px dot zone, in 50px. Round 18: at least 50px, as wide as its text past that (a whole
   group name), the pills flowing in rows 4px apart (two rows at most, accountGroups.packPills). */
.pills {
  --pill-width: 50px;
  --pill-height: 20px;
  --pill-dot-zone: 14px;
  --pill-gap-x: 4px;
  --pill-gap-y: 4px;
  display: flex;
  flex-wrap: wrap;
  align-content: center;
  gap: var(--pill-gap-y) var(--pill-gap-x);
}
.pill {
  display: flex;
  flex: none;
  min-width: var(--pill-width);
  height: var(--pill-height);
  border-radius: var(--radius-sm);
  background: var(--color-bg-pill);
  color: var(--color-text-primary);
  font-size: var(--font-size-small);
  line-height: var(--pill-height);
}
.pill__dot,
.pill__text {
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  transition: background-color var(--motion-fast) var(--ease-out);
}
.pill__dot {
  display: grid;
  flex: none;
  width: var(--pill-dot-zone);
  place-items: center;
  border-radius: var(--radius-sm) 0 0 var(--radius-sm);
  cursor: pointer;
}
.pill__dot :deep(.status-dot) {
  transition: transform var(--motion-fast) var(--ease-out);
}
.pill__text {
  flex: 1;
  min-width: 0;
  padding-right: 6px;
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  font-size: var(--fs-small);
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}
.pill__text:disabled {
  cursor: default;
}
.pill__text--latin {
  font-size: var(--fs-micro);
}
/* Round 19: the same platform and subscription wash as GroupBadge (styles/capsule.css). */
.pill[data-pf] {
  background: var(--cap-fill);
  color: var(--cap-ink);
}
.pill__dot:focus-visible,
.pill__text:focus-visible {
  outline: 2px solid theme('colors.primary.500');
  outline-offset: -2px;
}
@media (hover: hover) {
  .pill__dot:hover {
    background: var(--color-bg-pill-hover);
  }
  .pill__dot:hover :deep(.status-dot) {
    transform: scale(1.3);
  }
  .pill__text:hover:not(:disabled) {
    background: var(--color-bg-pill-hover);
  }
  /* Each zone sits on the wash. Tint it once with the group's own ink. */
  .pill[data-pf] .pill__dot:hover,
  .pill[data-pf] .pill__text:hover:not(:disabled) {
    background: color-mix(in oklab, var(--cap-ink) 10%, transparent);
  }
}
.pill--nodot .pill__text {
  padding: 0 6px;
  border-radius: var(--radius-sm);
  text-align: center;
}
.pill--more .pill__text {
  color: var(--color-text-secondary);
}
/* Touch: the cell is one button, at least 44px high, the pills inside drawn as they are. */
.pills--touch {
  width: 100%;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.pills--touch:focus-visible {
  outline: 2px solid theme('colors.primary.500');
  outline-offset: 1px;
}
.pills--touch .pill__dot {
  display: inline-grid;
  place-items: center;
}
.gsheet {
  display: grid;
  margin: 0 -8px;
  padding: 0;
  list-style: none;
}
.gsheet__item {
  display: grid;
  width: 100%;
  min-height: 48px;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 0 8px;
  border: 0;
  border-bottom: 1px solid var(--color-line-row);
  border-radius: 0;
  background: transparent;
  color: var(--color-text-primary);
  font-size: var(--font-size-name);
  text-align: left;
}
button.gsheet__item {
  cursor: pointer;
}
.gsheet__item--plain {
  grid-template-columns: minmax(0, 1fr) auto;
}
.gsheet__item:focus-visible {
  outline: 2px solid theme('colors.primary.500');
  outline-offset: -2px;
}
@media (hover: hover) {
  button.gsheet__item:hover {
    background: var(--color-bg-control-hover);
  }
}
.gsheet__name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.gsheet__state {
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}
.gsheet__none {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-body);
}
.pill--empty {
  position: relative;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
/* The dashed edge is a layer of its own (round 12 review, Astra suggestion 2): it shows and hides by its opacity, as the
   "+" does; no border colour is animated. */
.pill--empty::before {
  position: absolute;
  inset: 0;
  border: 1px dashed var(--color-line-control);
  border-radius: inherit;
  content: '';
  pointer-events: none;
}
/* The "—" and the "+" share the pill's place: the dash shows instead of the "+" at rest with a mouse (below). */
.pill--empty > * {
  grid-area: 1 / 1;
}
.pill--empty__dash {
  color: var(--ink-4);
  font-size: var(--font-size-small);
  opacity: 0;
}
/* No group and no right to place one: the empty cell's faint "—". */
.pills-none {
  color: var(--ink-4);
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
}
/* Round 12 (lane A's count: 60 dashed edges a screen): with a mouse, a row without groups shows a faint "—" at rest;
   the dashed "+" that adds them shows on the row under the pointer or with keyboard focus in it (Tab reaches it and it
   shows), the way round 10 shows a user's "Deposit". It keeps its place, so nothing moves; only opacities change. Touch
   keeps it in view (the sheet's cell above, and this rule needs a fine pointer that hovers). */
@media (hover: hover) and (pointer: fine) {
  .pill--empty::before,
  .pill--empty > * {
    transition: opacity var(--motion-fast);
  }
  tr:not(:hover):not(:focus-within) .pill--empty::before {
    opacity: 0;
  }
  tr:not(:hover):not(:focus-within) .pill--empty__dash {
    opacity: 1;
  }
  tr:not(:hover):not(:focus-within) .pill--empty__plus {
    opacity: 0;
  }
}
@media (hover: hover) {
  .pill--empty:hover {
    background: var(--color-bg-pill);
    color: var(--color-text-primary);
  }
  .pill--empty:hover::before {
    border-color: var(--color-text-muted);
  }
}
</style>
