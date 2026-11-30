<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="item?.title ?? ''"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="item" class="ld-num ld-muted">#{{ item.id }}</span>
    </template>
    <template v-if="item" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 4" data-test="ann-drawer-head">
        <div>
          <dt>{{ t('admin.announcements.columns.status') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': item.status !== 'active' }"><StatusDot :tone="announcementTone(item.status)" />{{ announcementStatusLabel(item.status, t) }}</span>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.announcements.columns.notifyMode') }}</dt>
          <dd><span class="cd-kind" :data-cat="notifyModeHue(item.notify_mode)">{{ t(`admin.announcements.notifyModeLabels.${item.notify_mode === 'popup' ? 'popup' : 'silent'}`) }}</span></dd>
        </div>
        <div>
          <dt>{{ t('admin.annDesk.starts') }}</dt>
          <dd class="ld-num">{{ item.starts_at ? formatListDateTime(item.starts_at) : t('admin.announcements.timeImmediate') }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.annDesk.ends') }}</dt>
          <dd class="ld-num">{{ item.ends_at ? formatListDateTime(item.ends_at) : t('admin.announcements.timeNever') }}</dd>
        </div>
      </dl>
    </template>
    <template v-if="canManage" #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.announcements.title')" data-test="ann-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>

    <template v-if="item">
      <div v-if="tab === 'overview' || !canManage" :key="`o${item.id}`" data-test="ann-drawer-overview">
        <section class="dsec">
          <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.annDesk.targeting') }}</h3></header>
          <p v-if="!lines.length" class="ann-line">{{ t('admin.announcements.targetingSummaryAll') }}</p>
          <ol v-else class="ann-or">
            <li v-for="(group, i) in lines" :key="i" class="ann-or__g">
              <span class="ann-or__k">{{ t('admin.annDesk.orGroup', { n: i + 1 }) }}</span>
              <span class="ann-or__v">
                <template v-for="(cond, j) in group" :key="j"><span v-if="j" class="ld-sep">AND</span>{{ cond }}</template>
              </span>
            </li>
          </ol>
        </section>
        <section class="dsec">
          <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.annDesk.content') }}</h3></header>
          <div class="markdown-body ann-md" data-test="ann-drawer-content" v-html="rendered"></div>
        </section>
        <section class="dsec">
          <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.annDesk.record') }}</h3></header>
          <dl class="ld-kv">
            <dt>{{ t('admin.annDesk.created') }}</dt>
            <dd class="ld-num">{{ formatDateTime(item.created_at) }}</dd>
            <dt>{{ t('admin.annDesk.updated') }}</dt>
            <dd class="ld-num">{{ formatDateTime(item.updated_at) }}</dd>
          </dl>
        </section>
        <div class="ld-dacts">
          <UiButton variant="secondary" size="sm" icon="eye" :label="t('admin.announcements.preview')" data-test="ann-drawer-preview" @click="emit('act', 'preview', item)" />
          <UiButton variant="secondary" size="sm" icon="chartBar" :label="t('admin.announcements.readStatus')" data-test="ann-drawer-reads" @click="emit('act', 'reads', item)" />
          <template v-if="canManage">
            <UiButton variant="secondary" size="sm" icon="edit" :label="t('admin.usersDesk.drawer.fullEdit')" data-test="ann-drawer-full" @click="emit('act', 'edit', item)" />
            <UiButton variant="ghost" size="sm" icon="trash" class="ann-danger" :label="t('common.delete')" data-test="ann-drawer-delete" @click="emit('act', 'delete', item)" />
          </template>
        </div>
      </div>
      <AnnouncementDrawerEdit v-else :key="`e${item.id}`" :item="item" @saved="emit('saved', $event)" @full-edit="emit('act', 'edit', item)" />
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * One announcement in the drawer (batch 3 page guide §1): opened from a row, it keeps that row marked; previous / next
 * (K / J) walk the page's rows. The head reads the status, the notify mode and the window. The overview reads the
 * audience (each OR group's AND conditions in words), the content as the users see it (Markdown, sanitised) and the
 * record's times, then hands preview, read status, the full editor and delete to the page. The edit tab changes the
 * status, the notify mode and the window in place; the title, content and audience stay in the full editor.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { marked } from 'marked'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { AdminGroup, Announcement } from '@/types'
import { formatDateTime, formatListDateTime } from '@/utils/format'
import { sanitizeHtml } from '@/utils/sanitize'
import '@/styles/announcement-markdown.css'
import { announcementStatusLabel, announcementTone, targetingLines } from '../announcementRows'
import AnnouncementDrawerEdit from './AnnouncementDrawerEdit.vue'
import { notifyModeHue } from '@/components/admin/commerceDesk/cdKinds'
import '@/components/admin/commerceDesk/commerceDesk.css'

export type AnnouncementAct = 'preview' | 'reads' | 'edit' | 'delete'

const props = defineProps<{
  open: boolean
  tab: 'overview' | 'edit'
  item: Announcement | null
  /** The page's row ids in their order (previous / next) */
  ids: number[]
  groups: AdminGroup[]
  canManage: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:tab': [tab: 'overview' | 'edit']
  navigate: [id: number]
  act: [act: AnnouncementAct, item: Announcement]
  saved: [item: Announcement]
}>()
const { t } = useI18n()

const tabOptions = computed(() => (['overview', 'edit'] as const).map((value) => ({ value, label: t(`admin.annDesk.tabs.${value}`) })))
const index = computed(() => (props.item ? props.ids.indexOf(props.item.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}
const lines = computed(() => targetingLines(props.item?.targeting, props.groups, t))
const rendered = computed(() => (props.item?.content ? sanitizeHtml(marked.parse(props.item.content, { async: false, breaks: true, gfm: true }) as string) : ''))
</script>

<style scoped>
/* The head's window times: in a narrow drawer (a phone) the date and the time take a line each, never overflow. */
.dkv dd.ld-num {
  white-space: normal;
}
.ann-line {
  margin: 0;
  color: var(--ink-1);
  font-size: var(--fs-small);
}
.ann-or {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.ann-or__g {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  column-gap: 16px;
  padding: 7px 0;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-small);
  line-height: 18px;
}
.ann-or__g:last-child {
  border-bottom: 0;
}
.ann-or__k {
  color: var(--ink-3);
}
.ann-or__v {
  color: var(--ink-1);
  overflow-wrap: anywhere;
}
.ann-md {
  color: var(--ink-1);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.ann-danger {
  color: var(--err-ink);
}
</style>
