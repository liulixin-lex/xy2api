import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Column } from '@/components/common/types'
import { useColumnVisibility } from '@/composables/useColumnVisibility'

export function useTicketColumns(admin: boolean) {
  const { t } = useI18n()
  const all = computed<Column[]>(() => [
    { key: 'unread', label: t('supportTickets.columns.unread'), align: 'center', width: 12, class: 'tk-mark' },
    { key: 'id', label: t('supportTickets.columns.id'), class: 'sticky-col sticky-col-left' },
    { key: 'title', label: t('supportTickets.form.subject'), wrap: admin ? 440 : 560 },
    { key: 'category', label: t('supportTickets.columns.category') },
    ...(admin ? [{ key: 'user', label: t('supportTickets.columns.user'), wrap: 180 }, { key: 'user_id', label: t('supportTickets.admin.userId') }] : []),
    { key: 'status', label: t('supportTickets.columns.status') },
    { key: 'message_count', label: t('supportTickets.columns.messages'), align: 'right' },
    { key: 'last_message_at', label: t('supportTickets.columns.updated') },
    { key: 'last_message_role', label: t('supportTickets.columns.lastSender') },
  ])
  const optional = computed(() => all.value.filter(c => !['id', 'title', 'unread'].includes(c.key)))
  const storageKey = admin ? 'admin-tickets-hidden-columns' : 'my-tickets-hidden-columns'
  const defaultHidden = admin ? ['last_message_role', 'user_id'] : ['last_message_role']
  const visibility = useColumnVisibility({
    keys: computed(() => optional.value.map(c => c.key)),
    wide: { storageKey, defaultHidden },
    narrow: { storageKey: storageKey + '-narrow', defaultHidden },
  })
  const columns = computed(() => all.value.filter(c => visibility.isVisible(c.key)))
  return { columns, optional, visibility }
}
