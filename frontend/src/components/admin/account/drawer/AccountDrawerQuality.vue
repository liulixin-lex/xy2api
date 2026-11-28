<template>
  <div data-test="drawer-quality">
    <div v-if="account.platform !== 'openai'" class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.accountsDesk.drawer.quality.title') }}</span>
        <span class="ad-flag">{{ platformLabel }}</span>
      </div>
      <p class="ad-empty">{{ t('admin.accountsDesk.drawer.quality.unsupported') }}</p>
    </div>
    <template v-else>
      <div class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.accountsDesk.drawer.quality.title') }}</span>
          <span v-if="meta" class="ad-flag" :class="meta.global_enabled ? 'is-on' : 'is-off'">{{ meta.global_enabled ? t('admin.accountsDesk.drawer.quality.globalOn') : t('admin.accountsDesk.drawer.quality.globalOff') }}</span>
          <span v-if="meta?.stale" class="ad-flag is-warn">{{ t('admin.accountsDesk.drawer.quality.stale') }}</span>
          <span class="dsec__read">{{ windowTitle }}</span>
        </div>
        <p v-if="meta && !meta.global_enabled" class="ad-line is-warn"><i></i>{{ t('admin.accountsDesk.drawer.quality.globalOffLine') }}</p>
        <p v-else-if="meta?.stale" class="ad-line is-warn"><i></i>{{ t('admin.accountsDesk.drawer.quality.staleLine') }}</p>
        <p class="ad-scope">{{ t('admin.accountsDesk.drawer.quality.scope') }}</p>
        <p v-if="quality === null" class="ad-empty">{{ t('admin.accountsDesk.drawer.quality.noSummary') }}</p>
        <dl v-else class="dkv ad-q4" style="--dkv-cols: 4">
          <div v-for="row in rows" :key="row.key" :class="{ 'is-muted': row.muted, [`is-${toneOf(row.key)}`]: !!toneOf(row.key) }" :data-key="row.key">
            <dt>{{ row.label }}</dt>
            <dd class="num">{{ row.text }}</dd>
            <small class="num">{{ row.note || '—' }}</small>
          </div>
        </dl>
      </div>

      <div v-for="group in groupRows" :key="group.id" class="dsec ad-grp" :data-group="group.id">
        <div class="dsec__head">
          <span class="dsec__title">{{ group.name }}</span>
          <span v-if="group.status" class="ad-qv" :data-v="group.status"><i></i>{{ t(`admin.schedQuality.identity.${group.status}`) }}</span>
          <span v-if="group.exempt" class="ad-flag">{{ t('admin.accountsDesk.drawer.quality.exempt') }}</span>
          <span class="dsec__read">
            <button type="button" class="ad-link" :data-test="`quality-open-${group.id}`" @click="emit('open-panel', group.id)">{{ t('admin.accountsDesk.drawer.quality.openPanel') }}</button>
          </span>
        </div>
        <div v-for="rear in group.rear" :key="rear.model" class="ad-qt">
          <span class="ad-qt__model">{{ rear.model }}</span>
          <span class="ad-qt__lines">{{ rear.lines.map((line) => t(`admin.accounts.table.dimReasons.${line}`)).join('、') }}</span>
          <span class="ad-qt__until num">{{ rear.until }}</span>
        </div>
      </div>
      <p v-if="!groupRows.length" class="ad-empty">{{ t('admin.accountsDesk.drawer.quality.noGroups') }}</p>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * The account drawer's quality tab (prototype §抽屉 质量) from the summary the table already reads every 5 s: the
 * site-wide switch and staleness, the recent four readings with their samples (the same rows as the recent cell's
 * card), then each OpenAI group with its verdict, exemption and the models at its rear. The evidence, the board and
 * every action stay in the quality panel, which each group opens on itself.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BackendAccountSummary } from '@/api/admin/schedQualityTypes'
import { platformDisplayName } from '@/constants/platformCatalog'
import type { AdminGroup } from '@/types'
import { formatShortTime } from '../table/accountTime'
import { recentRows, recentTitle, recentTone } from '../table/accountRecent'

const props = defineProps<{
  account: { id: number; platform: string; group_ids?: number[] | null }
  /** The account's summary: undefined before the first one, null when the summary has none for it */
  quality: BackendAccountSummary | null | undefined
  meta: { global_enabled: boolean; stale: boolean } | null
  groups: AdminGroup[]
}>()
const emit = defineEmits<{ 'open-panel': [groupId: number] }>()
const { t } = useI18n()

const platformLabel = computed(() => platformDisplayName(props.account.platform))
const rows = computed(() => recentRows(props.quality ?? null, t))
const windowTitle = computed(() => recentTitle(props.quality ?? null, t))
const toneOf = (key: string) => {
  if (key === 'slow' || !props.quality) return null
  const tone = recentTone(props.quality, key as 'ttfo' | 'error' | 'cache')
  return tone === 'critical' ? 'err' : tone === 'warn' ? 'warn' : null
}

const groupRows = computed(() => {
  const q = props.quality
  return props.groups
    .filter((group) => group.platform === 'openai')
    .map((group) => ({
      id: group.id,
      name: group.name,
      status: q?.group_status?.[String(group.id)] ?? null,
      exempt: !!q?.exemptions?.some((item) => item.group_id === group.id || item.group_id === 0),
      rear: (q?.rear ?? []).filter((item) => item.group_id === group.id).map((item) => ({ model: item.model, lines: item.lines, until: formatShortTime(item.until) }))
    }))
})
</script>

<style scoped>
.ad-flag {
  padding: 0 5px;
  border: 1px solid var(--line);
  border-radius: var(--r-ctl);
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 18px;
  white-space: nowrap;
}
.ad-flag.is-on {
  border-color: color-mix(in oklab, var(--accent) 40%, var(--line));
  background: var(--accent-soft);
  color: var(--accent-ink);
}
.ad-flag.is-off {
  border-color: var(--line-strong);
  color: var(--ink-2);
}
.ad-flag.is-warn {
  border-color: color-mix(in oklab, var(--warn) 45%, var(--line));
  background: var(--warn-soft);
  color: var(--warn-ink);
}
.ad-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0 8px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ad-line > i {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: var(--r-round);
  background: var(--ink-4);
}
.ad-line.is-warn {
  color: var(--warn-ink);
}
.ad-line.is-warn > i {
  background: var(--warn);
}
.ad-scope {
  margin: 0 0 8px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.ad-empty {
  margin: 4px var(--cell-pad-x) 10px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.dsec .ad-empty {
  margin-inline: 0;
}
.ad-q4 > div {
  min-width: 0;
}
.ad-q4 dd {
  font-family: var(--font-num);
  font-size: var(--fs-num-2);
  font-weight: var(--fw-hero);
  letter-spacing: var(--track-hero);
  line-height: 1.15;
}
.ad-q4 small {
  display: block;
  margin-top: 4px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.ad-q4 .is-err dd {
  color: var(--err-ink);
}
.ad-q4 .is-warn dd {
  color: var(--warn-ink);
}
.ad-q4 .is-muted dd {
  color: var(--ink-3);
}
.ad-qv {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ad-qv > i {
  width: 6px;
  height: 6px;
  border-radius: var(--r-round);
  background: var(--ink-4);
}
.ad-qv[data-v='pass'] > i {
  background: var(--ok);
}
.ad-qv[data-v='rear'] {
  color: var(--err-ink);
}
.ad-qv[data-v='rear'] > i {
  background: var(--err);
}
.ad-qv[data-v='trial'] {
  color: var(--warn-ink);
}
.ad-qv[data-v='trial'] > i {
  background: var(--warn);
}
.ad-link {
  padding: 2px 0;
  border: 0;
  background: none;
  color: var(--accent-ink);
  font-size: var(--fs-small);
  cursor: pointer;
}
.ad-link:hover {
  text-decoration: underline;
}
.ad-link:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.ad-qt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: baseline;
  column-gap: 12px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  font-size: var(--fs-small);
}
.ad-qt + .ad-qt {
  border-top: 0;
}
.ad-qt__model {
  min-width: 0;
  color: var(--ink-1);
  font-weight: var(--fw-medium);
  overflow-wrap: anywhere;
}
.ad-qt__lines {
  color: var(--err-ink);
}
.ad-qt__until {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
</style>
