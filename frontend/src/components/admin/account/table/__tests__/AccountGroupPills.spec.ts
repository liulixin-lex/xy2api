import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import AccountGroupPills from '../AccountGroupPills.vue'
import { GROUPS_WRAP } from '../accountColumns'
import { packPills, pillWidth } from '../accountGroups'
import { formatShortTime } from '../accountTime'
import type { BackendAccountSummary } from '@/api/admin/schedQualityTypes'
import type { AdminGroup } from '@/types'
import { closeOverlay, openOverlay } from '@/utils/overlayStack'
import type { TipCard, TipContent } from '@/utils/tip'
import { basis, cacheEvidence, ttfoEvidence } from '@/__tests__/fixtures/schedQuality/lines'
import { lastEval } from '@/__tests__/fixtures/schedQuality/performance'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key), te: () => true })
}))

type Quality = Pick<BackendAccountSummary, 'group_status' | 'stop' | 'rear' | 'trial' | 'exemptions'>
const group = (id: number) => ({ id, name: `Group ${id}`, platform: 'openai', status: 'active' }) as AdminGroup
/** Every group passing, but for the identities given (H.11: the summary's group_status). */
const statuses = (patch: Quality['group_status'] = {}): Quality['group_status'] =>
  ({ ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), 'pass' as const])), ...patch })
const baseQuality = (patch: Partial<Quality> = {}): Quality => ({
  group_status: statuses(), stop: null, rear: [], trial: [], exemptions: [], ...patch
})
const quality = baseQuality()
/**
 * Round 18: the pills are as wide as their text and fill two rows of the column's cap; how many show for `count` groups
 * named "Group N" (with a dot when they have quality data), the rest behind "+N".
 */
const shownCount = (count: number, dot = true) =>
  packPills(Array.from({ length: count }, (_, i) => `Group ${i + 1}`), (text) => pillWidth(text, dot), GROUPS_WRAP).shown.length
const names = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `Group ${from + i}`)
const mountPills = (count: number, withQuality: Quality | boolean = true) => mount(AccountGroupPills, {
  attachTo: document.body,
  props: {
    account: { id: 7, name: 'acc-7' } as never,
    groups: Array.from({ length: count }, (_, i) => group(i + 1)),
    quality: withQuality === true ? quality : withQuality || null
  }
})
type Dim = Quality['rear'][number]['until_line']
/** A model at the back: `lines` there, the one ending last (`untilLine`, the first by default) at `level` until `until`. */
const back = (groupId: number, model: string, lines: Dim[], until: string, level = 0, untilLine = lines[0]) =>
  ({ group_id: groupId, model, lines, until_line: untilLine, until, level, exempt: false, effective: true })
/** A model on trial: the trial ending last, on `line`, from `start` to `until` at the latest. */
const onTrial = (groupId: number, model: string, line: Dim, start: string, until: string) =>
  ({ group_id: groupId, model, until_line: line, trial_started_at: start, until })
/** What the mocked t writes for a key and its params. */
const tk = (key: string, params: Record<string, unknown>) => `${key}:${JSON.stringify(params)}`
const rearText = (until: string) => tk('admin.schedQuality.stay.rear', { time: formatShortTime(until) })
const trialText = (start: string, end: string) => tk('admin.schedQuality.stay.trial', { start: formatShortTime(start), end: formatShortTime(end) })
const named = (dim: Dim, stay: string) => tk('admin.schedQuality.stay.line', { line: `admin.schedQuality.dim.${dim}`, stay })
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString()
/** The card the zone's tip shows (its v-tip value, called as the tip does when it shows). */
const cardOf = (el: { element: Element }) => {
  const value = (el.element as HTMLElement & { __tipText?: TipContent | (() => TipContent) }).__tipText
  return typeof value === 'function' ? value() : value
}
const layer = { modal: false, root: () => null, panel: () => null }
const tipShown = () => document.getElementById('sq-tip')?.hidden === false
/** Leaves whatever was hovered, hovers the zone for the tip's delay (fake timers) and says whether a tip shows. */
let hovered: Element | null = null
function hoverShows(el: Element) {
  hovered?.dispatchEvent(new Event('mouseleave'))
  el.dispatchEvent(new Event('mouseenter'))
  hovered = el
  vi.advanceTimersByTime(400)
  return tipShown()
}

// The pointer type is one shared media query: it is read again once no pill uses it.
enableAutoUnmount(afterEach)
afterEach(() => {
  hovered = null
  document.body.innerHTML = ''
})

// Groups column (7d-12): each pill has two hit zones.
describe('AccountGroupPills', () => {
  it('opens the quality panel on the dot and edits the groups on the text', async () => {
    const wrapper = mountPills(2)
    const [first, second] = wrapper.findAll('[data-test="group-pill"]')
    await second.get('[data-test="group-pill-dot"]').trigger('click')
    expect(wrapper.emitted('open-quality')).toEqual([[2]])
    expect(wrapper.emitted('edit-groups')).toBeUndefined()
    await first.get('[data-test="group-pill-text"]').trigger('click')
    expect(wrapper.emitted('edit-groups')).toHaveLength(1)
    expect(wrapper.emitted('open-quality')).toHaveLength(1)
  })

  it('puts a pill\'s card away on the click that opens a layer, and keeps it away while that layer is open (7i-3)', async () => {
    vi.useFakeTimers()
    const wrapper = mountPills(1)
    const dot = wrapper.get('[data-test="group-pill-dot"]').element
    hoverShows(dot)
    expect(tipShown()).toBe(true)
    await wrapper.get('[data-test="group-pill-dot"]').trigger('click')
    expect(tipShown()).toBe(false)
    // The panel it opened is open: no card, so Escape reaches the panel.
    const panel = Symbol('panel')
    openOverlay(panel, layer)
    hoverShows(dot)
    expect(tipShown()).toBe(false)
    closeOverlay(panel)
    hoverShows(dot)
    expect(tipShown()).toBe(true)
    vi.useRealTimers()
  })

  // Both zones show the same card, so the quiet is the pill's, not the zone's (12.12-8).
  it('opened from the dot: hovering the same pill\'s text shows no card, other pills and "+N" show theirs', async () => {
    vi.useFakeTimers()
    onTestFinished(() => vi.useRealTimers())
    const wrapper = mountPills(10)
    const [first, second] = wrapper.findAll('[data-test="group-pill"]')
    await first.get('[data-test="group-pill-dot"]').trigger('click')
    const panel = Symbol('panel')
    openOverlay(panel, layer)
    expect(hoverShows(first.get('[data-test="group-pill-text"]').element)).toBe(false)
    expect(hoverShows(first.get('[data-test="group-pill-dot"]').element)).toBe(false)
    expect(hoverShows(second.get('[data-test="group-pill-text"]').element)).toBe(true)
    expect(hoverShows(wrapper.get('[data-test="group-pill-more-text"]').element)).toBe(true)
    closeOverlay(panel)
    expect(hoverShows(first.get('[data-test="group-pill-text"]').element)).toBe(true)

    // "+N" alike: opened from its dot, its text shows no card.
    await wrapper.get('[data-test="group-pill-more"] .pill__dot').trigger('click')
    openOverlay(panel, layer)
    expect(hoverShows(wrapper.get('[data-test="group-pill-more-text"]').element)).toBe(false)
    expect(hoverShows(first.get('[data-test="group-pill-text"]').element)).toBe(true)
    closeOverlay(panel)
  })

  it('opened from the text: hovering the same pill\'s dot shows no card until the picker closes', async () => {
    vi.useFakeTimers()
    onTestFinished(() => vi.useRealTimers())
    const wrapper = mountPills(2)
    const [first, second] = wrapper.findAll('[data-test="group-pill"]')
    await first.get('[data-test="group-pill-text"]').trigger('click')
    const picker = Symbol('picker')
    openOverlay(picker, layer)
    expect(hoverShows(first.get('[data-test="group-pill-dot"]').element)).toBe(false)
    expect(hoverShows(second.get('[data-test="group-pill-dot"]').element)).toBe(true)
    closeOverlay(picker)
    expect(hoverShows(first.get('[data-test="group-pill-dot"]').element)).toBe(true)
  })

  it('is quiet only until its own layer closes; over any layer Escape closes the tip and goes on to the layer (7m-2)', async () => {
    vi.useFakeTimers()
    const wrapper = mountPills(1)
    await wrapper.get('[data-test="group-pill-dot"]').trigger('click')
    const panel = Symbol('panel')
    openOverlay(panel, layer)
    closeOverlay(panel)
    const other = Symbol('other')
    openOverlay(other, layer)
    expect(hoverShows(wrapper.get('[data-test="group-pill-text"]').element)).toBe(true)

    const reached = vi.fn()
    document.body.addEventListener('keydown', reached)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(tipShown()).toBe(false)
    expect(reached).toHaveBeenCalledTimes(1)
    document.body.removeEventListener('keydown', reached)
    closeOverlay(other)
    vi.useRealTimers()
  })

  it('has no dot without quality data: the whole pill edits', () => {
    const wrapper = mountPills(1, false)
    expect(wrapper.find('[data-test="group-pill-dot"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="group-pill"]').classes()).toContain('pill--nodot')
  })

  it('lists the folded groups when "+N" is clicked, without opening the editor (7d-7)', async () => {
    const wrapper = mountPills(12)
    const shown = shownCount(12)
    // Round 18: whole names ("Group 12", 86px with its dot) fill two rows of the 180px cap: three show, "+9".
    expect(shown).toBe(3)
    expect(wrapper.findAll('[data-test="group-pill"]')).toHaveLength(shown)
    const more = wrapper.get('[data-test="group-pill-more-text"]')
    expect(more.text()).toBe(`+${12 - shown}`)
    await more.trigger('click')
    expect(wrapper.emitted('edit-groups')).toBeUndefined()
    const tip = document.getElementById('sq-tip')!
    expect(tip.hidden).toBe(false)
    expect(Array.from(tip.querySelectorAll('.sq-tip__c.sq-tip__first'), (el) => el.textContent)).toEqual(names(shown + 1, 12))
  })

  // Tip cards (12.7): data and state words only, the same card on both zones.
  it('shows the group\'s name and state on both zones; at the back a row per model with why and its review, never a step', () => {
    const astraEnd = inMinutes(15)
    const dueEnd = inMinutes(-1)
    const wrapper = mountPills(2, baseQuality({
      group_status: statuses({ 2: 'rear' }),
      rear: [back(2, 'gpt-6-astra', ['ttfo', 'error'], astraEnd, 2, 'error'), back(2, 'gpt-5', ['cache'], dueEnd)]
    }))
    const [ok, atBack] = wrapper.findAll('[data-test="group-pill"]')
    expect(cardOf(ok.get('[data-test="group-pill-dot"]'))).toEqual({
      title: 'Group 1', chip: { text: 'admin.accounts.table.dotStates.ok', tone: 'ok', dot: true }, rows: []
    })
    const card = cardOf(atBack.get('[data-test="group-pill-dot"]'))
    expect(cardOf(atBack.get('[data-test="group-pill-text"]'))).toEqual(card)
    expect(card).toEqual({
      title: 'Group 2',
      chip: { text: 'admin.accounts.table.dotStates.back', tone: 'back', dot: true },
      rows: [
        // The models by name. A review already due still shows its time: the account stays at the back until the review
        // is done.
        ['gpt-5', { text: 'admin.accounts.table.dimReasons.cache', tone: 'back' }, rearText(dueEnd)],
        // Two lines at the back: the review sits on the row of the error line, the one that ends last (its level 2 is not
        // shown); the other line is under it.
        ['Astra', { text: 'admin.accounts.table.dimReasons.error', tone: 'back' }, rearText(astraEnd)],
        ['', { text: 'admin.accounts.table.dimReasons.ttfo', tone: 'back' }, '']
      ]
    })
  })

  // Plan item 20: each line at the back on its own row, with what put it there against its line and its own review;
  // each line on trial with its latest assessment and its own end. No step. The card keeps its columns at their widest.
  it('lists each line at the back with its reading and own review, and each line on trial with its assessment and end', () => {
    const ttfoEnd = inMinutes(15)
    const cacheEnd = inMinutes(55)
    const rearItem = {
      ...back(2, 'gpt-6-astra', ['ttfo', 'cache'], cacheEnd, 0, 'cache'),
      line_details: [
        { line: 'ttfo' as const, identity: 'rear' as const, until: ttfoEnd, basis: basis('ttfo', { ttft: ttfoEvidence({ n: 40, k: 27, tolerance: 0.2 }) }) },
        { line: 'cache' as const, identity: 'rear' as const, until: cacheEnd, basis: basis('cache', { cache: cacheEvidence({ ratio: 0.762, min_ratio: 0.86 }) }) }
      ]
    }
    const rear = mountPills(2, baseQuality({ group_status: statuses({ 2: 'rear' }), rear: [rearItem] }))
    const card = cardOf(rear.findAll('[data-test="group-pill-dot"]')[1]) as TipCard
    expect(card.rows).toEqual([
      ['Astra', 'admin.schedQuality.panel.col.ttfo', { text: '67.5 / 20', tone: 'back' }, rearText(ttfoEnd)],
      ['', 'admin.schedQuality.panel.col.cache', { text: '76.2 / 86', tone: 'back' }, rearText(cacheEnd)]
    ])
    expect(JSON.stringify(card)).not.toMatch(/level|档/)
    // One width for every card of lines, at the back or on trial: the widest reading, assessment and stay.
    expect(card.sizer).toEqual([
      '',
      'admin.schedQuality.panel.col.ttfo\nadmin.schedQuality.panel.col.error\nadmin.schedQuality.panel.col.cache',
      [
        '100.0 / 99.9', 'admin.schedQuality.verdict.pass', 'admin.schedQuality.verdict.unknown', tk('admin.schedQuality.panel.lacks', { have: 99, need: 99 }),
        ...['samples', 'sessions', 'slowSessions', 'turns', 'lowSessions'].map((unit) => tk(`admin.schedQuality.panel.lacksUnit.${unit}`, { have: 99, need: 99 }))
      ].join('\n'),
      [tk('admin.schedQuality.stay.rear', { time: '00:00' }), tk('admin.schedQuality.stay.trialEnd', { time: '00:00' })].join('\n')
    ])
    // A line whose record kept no basis: a grey dash, as the panel's cell, no reading made up.
    const bare = mountPills(1, baseQuality({ group_status: statuses({ 1: 'rear' }), rear: [{ ...back(1, 'gpt-5', ['error'], ttfoEnd), line_details: [{ line: 'error', identity: 'rear', until: ttfoEnd }] }] }))
    expect((cardOf(bare.get('[data-test="group-pill-dot"]')) as TipCard).rows).toEqual([['gpt-5', 'admin.schedQuality.panel.col.error', { text: '—', tone: 'muted' }, rearText(ttfoEnd)]])

    // A model with one line at the back and another on trial is one rear item listing both, each by its own identity
    // (not guessed from what the record holds), each with its own time.
    const mixedTrialEnd = inMinutes(65)
    const mixed = mountPills(1, baseQuality({
      group_status: statuses({ 1: 'rear' }),
      rear: [{
        ...back(1, 'gpt-5', ['ttfo'], ttfoEnd),
        line_details: [
          { line: 'ttfo', identity: 'rear', until: ttfoEnd, basis: basis('ttfo', { ttft: ttfoEvidence({ n: 40, k: 27, tolerance: 0.2 }) }) },
          { line: 'cache', identity: 'trial', until: mixedTrialEnd, last_eval: lastEval({ reason: 'trial_open', causes: ['turns_insufficient'], have: 39, need: 40 }) },
          { line: 'error', identity: 'trial', until: mixedTrialEnd }
        ]
      }]
    }))
    expect((cardOf(mixed.get('[data-test="group-pill-dot"]')) as TipCard).rows).toEqual([
      ['gpt-5', 'admin.schedQuality.panel.col.ttfo', { text: '67.5 / 20', tone: 'back' }, rearText(ttfoEnd)],
      ['', 'admin.schedQuality.panel.col.cache', { text: tk('admin.schedQuality.panel.lacksUnit.turns', { have: 39, need: 40 }), tone: 'info' }, tk('admin.schedQuality.stay.trialEnd', { time: formatShortTime(mixedTrialEnd) })],
      // Not assessed on trial yet: a grey dash too.
      ['', 'admin.schedQuality.panel.col.error', { text: '—', tone: 'muted' }, tk('admin.schedQuality.stay.trialEnd', { time: formatShortTime(mixedTrialEnd) })]
    ])

    const passEnd = inMinutes(40)
    const shortEnd = inMinutes(70)
    const trialItem = {
      ...onTrial(1, 'gpt-5', 'cache', inMinutes(-20), shortEnd),
      line_details: [
        { line: 'ttfo' as const, identity: 'trial' as const, until: passEnd, last_eval: lastEval({ reason: 'within', causes: [], have: null, need: null }) },
        { line: 'cache' as const, until: shortEnd, last_eval: lastEval({ reason: 'trial_open', causes: ['turns_insufficient'], have: 12, need: 40 }) }
      ]
    }
    const trial = mountPills(1, baseQuality({ group_status: statuses({ 1: 'trial' }), trial: [trialItem] }))
    const trialCard = cardOf(trial.get('[data-test="group-pill-dot"]')) as TipCard
    const by = (until: string) => tk('admin.schedQuality.stay.trialEnd', { time: formatShortTime(until) })
    expect(trialCard.rows).toEqual([
      ['gpt-5', 'admin.schedQuality.panel.col.ttfo', { text: 'admin.schedQuality.verdict.pass', tone: 'ok' }, by(passEnd)],
      ['', 'admin.schedQuality.panel.col.cache', { text: tk('admin.schedQuality.panel.lacksUnit.turns', { have: 12, need: 40 }), tone: 'info' }, by(shortEnd)]
    ])
    // A line without its identity (the first answers with details) takes its item's kind.
    expect(trialCard.sizer).toEqual(card.sizer)
  })

  // Astra review of fe, must 3: a group whose dot is at the back lists every restricted model, the one only on trial
  // too (it comes in trial[], beside the rear item of another model); each line by its own identity; models by name.
  it('lists the models on trial beside the ones at the back of the same group, by name, each line by its identity', () => {
    const rearEnd = inMinutes(30)
    const trialEnd = inMinutes(80)
    const ttfoRear = { line: 'ttfo' as const, identity: 'rear' as const, until: rearEnd, basis: basis('ttfo', { ttft: ttfoEvidence({ n: 40, k: 27, tolerance: 0.2 }) }) }
    const cacheTrial = { line: 'cache' as const, identity: 'trial' as const, until: trialEnd, last_eval: lastEval({ reason: 'trial_open', causes: ['turns_insufficient'], have: 12, need: 40 }) }
    const errorTrial = { line: 'error' as const, identity: 'trial' as const, until: trialEnd, last_eval: lastEval({ reason: 'within', causes: [], have: null, need: null }) }
    const by = (until: string) => tk('admin.schedQuality.stay.trialEnd', { time: formatShortTime(until) })
    const rowsOf = (patch: Partial<Quality>) => {
      const w = mountPills(1, baseQuality({ group_status: statuses({ 1: patch.rear?.length ? 'rear' : 'trial' }), ...patch }))
      return (cardOf(w.get('[data-test="group-pill-dot"]')) as TipCard).rows
    }
    const reading = { text: '67.5 / 20', tone: 'back' }
    const lacks = { text: tk('admin.schedQuality.panel.lacksUnit.turns', { have: 12, need: 40 }), tone: 'info' }
    const pass = { text: 'admin.schedQuality.verdict.pass', tone: 'ok' }
    // A at the back, B only on trial: both, A (gpt-b) after B (gpt-a) by name whatever the lists' order.
    const a = { ...back(1, 'gpt-b', ['ttfo'], rearEnd), line_details: [ttfoRear] }
    const b = { ...onTrial(1, 'gpt-a', 'cache', inMinutes(-10), trialEnd), line_details: [cacheTrial] }
    const both = [
      ['gpt-a', 'admin.schedQuality.panel.col.cache', lacks, by(trialEnd)],
      ['gpt-b', 'admin.schedQuality.panel.col.ttfo', reading, rearText(rearEnd)]
    ]
    expect(rowsOf({ rear: [a], trial: [b] })).toEqual(both)
    // A at the back with one of its lines on trial, B only on trial.
    const aMixed = { ...a, line_details: [ttfoRear, errorTrial] }
    expect(rowsOf({ rear: [aMixed], trial: [b] })).toEqual([
      both[0],
      both[1],
      ['', 'admin.schedQuality.panel.col.error', pass, by(trialEnd)]
    ])
    // Only on trial: the trial's models alone.
    expect(rowsOf({ rear: [], trial: [b] })).toEqual([both[0]])
    // An older backend without line_details: the model at the back and the one on trial, each as before.
    const oldA = back(1, 'gpt-b', ['ttfo'], rearEnd)
    const oldB = onTrial(1, 'gpt-a', 'cache', inMinutes(-10), trialEnd)
    expect(rowsOf({ rear: [oldA], trial: [oldB] })).toEqual([
      ['gpt-a', { text: 'admin.schedQuality.dim.cache', tone: 'info' }, trialText(inMinutes(-10), trialEnd)],
      ['gpt-b', { text: 'admin.accounts.table.dimReasons.ttfo', tone: 'back' }, rearText(rearEnd)]
    ])
  })

  it('shows a trial\'s line, start and latest end, an exemption\'s end and reason, why unknown, and a stop\'s reason, source and end', async () => {
    // An old 60-minute trial and a new 120-minute one: each shows its own start and end, not one worked back from the
    // other; one at its end is still shown until the engine ends it.
    const oldStart = inMinutes(-20)
    const oldEnd = inMinutes(40)
    const newStart = inMinutes(-121)
    const newEnd = inMinutes(-1)
    const trial = mountPills(1, baseQuality({
      group_status: statuses({ 1: 'trial' }),
      trial: [onTrial(1, 'gpt-6-astra', 'ttfo', oldStart, oldEnd), onTrial(1, 'gpt-5', 'cache', newStart, newEnd), onTrial(2, 'gpt-5', 'error', oldStart, oldEnd)]
    }))
    expect(cardOf(trial.get('[data-test="group-pill-dot"]'))).toEqual({
      title: 'Group 1',
      chip: { text: 'admin.accounts.table.dotStates.trial', tone: 'info', dot: true },
      rows: [
        ['gpt-5', { text: 'admin.schedQuality.dim.cache', tone: 'info' }, trialText(newStart, newEnd)],
        ['Astra', { text: 'admin.schedQuality.dim.ttfo', tone: 'info' }, trialText(oldStart, oldEnd)]
      ]
    })
    const exempt = mountPills(1, baseQuality({ exemptions: [{ group_id: 0, expires_at: null, reason: '试用' }] }))
    expect(cardOf(exempt.get('[data-test="group-pill-dot"]'))).toMatchObject({
      chip: { text: 'admin.accounts.table.dotStates.exempt', tone: 'exempt', dot: true },
      rows: [['admin.accounts.table.tip.exemptUntil', 'admin.accounts.table.tip.forever'], ['admin.accounts.table.tip.reason', '试用']]
    })
    // A trial group in a summary without `trial` (left out or null): the card has no rows, nothing throws.
    const noTrial = mountPills(1, { ...baseQuality({ group_status: statuses({ 1: 'trial' }) }), trial: null } as never)
    expect(cardOf(noTrial.get('[data-test="group-pill-dot"]'))).toMatchObject({ chip: { text: 'admin.accounts.table.dotStates.trial' }, rows: [] })
    // Unknown may come from any line, not only first output: the tip says why and points at the panel, no TTFT count.
    const unknown = mountPills(1, baseQuality({ group_status: statuses({ 1: 'unknown' }) }))
    expect(cardOf(unknown.get('[data-test="group-pill-dot"]'))).toMatchObject({
      chip: { text: 'admin.accounts.table.dotStates.unknown', tone: 'observe' }, rows: [['admin.accounts.table.tip.reason', 'admin.accounts.table.tip.unknownWhy']]
    })
    // Quality scheduling switched off: nothing is judged, as the panel says, not "not enough evidence".
    await unknown.setProps({ gateOff: true })
    expect(cardOf(unknown.get('[data-test="group-pill-dot"]'))).toMatchObject({
      rows: [['admin.accounts.table.tip.reason', 'admin.schedQuality.identity.gateOffGlobal']]
    })
    const until = inMinutes(90)
    const stopped = mountPills(1, baseQuality({ stop: { source: 'manual', reason: 'manual_off', until } }))
    expect(cardOf(stopped.get('[data-test="group-pill-dot"]'))).toMatchObject({
      chip: { text: 'admin.accounts.table.dotStates.stopped', tone: 'stopped', dot: true },
      rows: [
        ['admin.accounts.table.tip.reason', 'admin.schedQuality.kind.manual_off'],
        ['admin.accounts.table.tip.source', 'admin.accounts.table.tip.sources.manual'],
        ['admin.accounts.table.tip.resume', formatShortTime(until)]
      ]
    })
  })

  it('lists each folded group under "+N" with its dot, state and end; without quality data names only; "+" has no tip', () => {
    const expires = inMinutes(120)
    const rearEnd = inMinutes(5)
    const start = inMinutes(-30)
    const lastEnd = inMinutes(90)
    const wrapper = mountPills(12, baseQuality({
      group_status: statuses({ 10: 'rear', 12: 'trial' }),
      rear: [back(10, 'gpt-6.1-sol', ['error'], rearEnd)],
      // The group's model that ends last.
      trial: [onTrial(12, 'gpt-a', 'cache', start, inMinutes(30)), onTrial(12, 'gpt-b', 'error', start, lastEnd), onTrial(12, 'gpt-c', 'ttfo', start, inMinutes(60))],
      exemptions: [{ group_id: 11, expires_at: expires, reason: '' }]
    }))
    const shown = shownCount(12)
    expect(cardOf(wrapper.get('[data-test="group-pill-more-text"]'))).toEqual({
      title: `admin.accounts.table.pillMore:{"n":${12 - shown}}`,
      rows: [
        ...names(shown + 1, 9).map((name) => [name, { text: 'admin.accounts.table.dotStates.ok', tone: 'ok', dot: true }, '']),
        ['Group 10', { text: 'admin.accounts.table.dotStates.back', tone: 'back', dot: true }, named('error', rearText(rearEnd))],
        ['Group 11', { text: 'admin.accounts.table.dotStates.exempt', tone: 'exempt', dot: true }, formatShortTime(expires)],
        ['Group 12', { text: 'admin.accounts.table.dotStates.trial', tone: 'info', dot: true }, named('error', trialText(start, lastEnd))]
      ]
    })
    const plain = mountPills(10, false)
    const plainShown = shownCount(10, false)
    expect(cardOf(plain.get('[data-test="group-pill-text"]'))).toEqual({ title: 'Group 1', chip: { text: 'admin.accounts.table.pillNoQuality', tone: 'muted' } })
    expect(cardOf(plain.get('[data-test="group-pill-more-text"]'))).toEqual({
      title: `admin.accounts.table.pillMore:{"n":${10 - plainShown}}`, chip: { text: 'admin.accounts.table.pillNoQuality', tone: 'muted' }, rows: names(plainShown + 1, 10).map((name) => [name])
    })
    expect(cardOf(mountPills(0).get('[data-test="group-pill-empty"]'))).toBeUndefined()
  })

  // Round 10: a row the list windows into view while it scrolls must not change <body>; the sheet (a dialog, which puts
  // its anchors into <body> even closed) is created on the first tap.
  it('on a touch screen creates its bottom sheet only on the first tap', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
    onTestFinished(() => { window.matchMedia = matchMedia })
    const before = document.body.childNodes.length
    const wrapper = mountPills(3)
    // attachTo adds the wrapper's own element, nothing else.
    expect(document.body.childNodes.length).toBe(before + 1)
    await wrapper.get('button[data-test="group-pills"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="groups-sheet"]')).not.toBeNull()
    wrapper.unmount()
  })

  // Mobile list plan (review #5): 50x20 pills are too small to hit by touch. The whole cell opens a bottom sheet with
  // every group, 48px each; a group with quality data opens its panel, managers edit the groups from the sheet's foot.
  it('on a touch screen lists every group in a bottom sheet from the whole cell, at any width', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
    onTestFinished(() => { window.matchMedia = matchMedia })
    const wrapper = mountPills(12)
    expect(wrapper.find('[data-test="group-pill-dot"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="group-pill-text"]').exists()).toBe(false)
    const cell = wrapper.get('button[data-test="group-pills"]')
    expect(cell.findAll('button')).toHaveLength(0)
    expect(cell.findAll('[data-test="group-pill"]')).toHaveLength(shownCount(12))
    await cell.trigger('click')
    await flushPromises()
    const items = () => Array.from(document.querySelectorAll<HTMLElement>('[data-test="groups-sheet"] [data-test="groups-sheet-item"]'))
    expect(items()).toHaveLength(12)
    expect(items()[1].tagName).toBe('BUTTON')
    expect(items()[1].textContent).toContain('Group 2')
    items()[1].click()
    await flushPromises()
    expect(wrapper.emitted('open-quality')).toEqual([[2]])
    // The sheet has closed (its leave transition runs on the next frames; a loaded machine takes longer than 50ms).
    await vi.waitFor(() => expect(document.querySelector('[data-test="groups-sheet"]')).toBeNull(), { timeout: 2000 })
    expect(cell.attributes('data-quality-opener')).toBeTruthy()

    await cell.trigger('click')
    await flushPromises()
    ;(document.querySelector('[data-test="groups-sheet-edit"]') as HTMLElement).click()
    await flushPromises()
    expect(wrapper.emitted('edit-groups-at')).toEqual([[cell.element]])
    wrapper.unmount()
    await vi.waitFor(() => expect(document.querySelector('[data-test="groups-sheet"]')).toBeNull(), { timeout: 2000 })

    // Without quality data a group has nothing to open: its name and "no quality data"; a viewer has no edit.
    const plain = mount(AccountGroupPills, { props: { account: { id: 1, name: 'acc-1', platform: 'anthropic' } as never, groups: [{ id: 1, name: 'Group 1' }] as never, quality: null, readonly: true } })
    await plain.get('button[data-test="group-pills"]').trigger('click')
    await flushPromises()
    expect(items()[0].tagName).toBe('DIV')
    expect(items()[0].textContent).toContain('admin.accounts.table.pillNoQuality')
    expect(document.querySelector('[data-test="groups-sheet-edit"]')).toBeNull()
    plain.unmount()
  })

  // Astra re-review, suggestion: switching the main pointer to a mouse and back to touch reopened an old sheet.
  it('closes the touch sheet when the pointer becomes a mouse, so it does not come back by itself', async () => {
    const matchMedia = window.matchMedia
    let fine = false
    const listeners = new Set<(event: { matches: boolean }) => void>()
    window.matchMedia = ((query: string) => ({
      get matches() { return query.includes('pointer: fine') ? fine : !fine },
      media: query,
      addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener)
    })) as unknown as typeof window.matchMedia
    onTestFinished(() => { window.matchMedia = matchMedia })
    const setFine = async (next: boolean) => {
      fine = next
      listeners.forEach((listener) => listener({ matches: next }))
      await flushPromises()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const wrapper = mountPills(3)
    await wrapper.get('button[data-test="group-pills"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="groups-sheet"]')).not.toBeNull()
    await setFine(true)
    expect(document.querySelector('[data-test="groups-sheet"]')).toBeNull()
    await setFine(false)
    expect(document.querySelector('[data-test="groups-sheet"]')).toBeNull()
    wrapper.unmount()
  })

  it('keeps a tip a tap brought up through the mouse events after the tap, until a press elsewhere or 4s (7q-6)', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    // "+N" lists what it folds on a click or tap (7l-5).
    const wrapper = mountPills(10, false)
    const pill = wrapper.get('[data-test="group-pill-more-text"]')
    const tap = async (pointerType: string) => {
      pill.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }))
      await pill.trigger('click')
    }

    await tap('touch')
    await pill.trigger('mouseleave')
    expect(document.getElementById('sq-tip')!.hidden).toBe(false)
    vi.advanceTimersByTime(4000)
    expect(document.getElementById('sq-tip')!.hidden).toBe(true)

    await tap('touch')
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    expect(document.getElementById('sq-tip')!.hidden).toBe(true)

    // A mouse click's tip goes on mouseleave, as a hover tip does.
    await tap('mouse')
    await pill.trigger('mouseleave')
    expect(document.getElementById('sq-tip')!.hidden).toBe(true)
  })

  // Round 10: a short name is written whole ("测5", not "测"). Round 13: a pill takes its platform's colours with or
  // without a dot (as upstream, a group is its platform's colour); the dot keeps the scheduling state.
  it('writes a short group name whole, and colours every pill by its platform, a dot or not', () => {
    const groups = [{ id: 1, name: '测5', platform: 'anthropic', status: 'active' }, { id: 2, name: 'Q画', platform: 'gemini', subscription_type: 'subscription', status: 'active' }] as AdminGroup[]
    const plain = mount(AccountGroupPills, { props: { account: { id: 7, name: 'acc-7' } as never, groups, quality: null } })
    expect(plain.findAll('[data-test="group-pill-text"]').map((el) => el.text())).toEqual(['测5', 'Q画'])
    expect(plain.findAll('[data-test="group-pill"]').map((el) => el.attributes('data-pf'))).toEqual(['anthropic', 'gemini'])
    // Round 19: groups without a plan use the standard wash, subscription groups their upstream variant.
    expect(plain.findAll('[data-test="group-pill"]').map((el) => el.attributes('data-group-plan'))).toEqual(['standard', 'subscription'])
    const dotted = mount(AccountGroupPills, { props: { account: { id: 7, name: 'acc-7' } as never, groups, quality } })
    expect(dotted.findAll('[data-test="group-pill"]').map((el) => el.attributes('data-pf'))).toEqual(['anthropic', 'gemini'])
    expect(dotted.findAll('[data-test="group-pill-dot"]')).toHaveLength(2)
  })
})
