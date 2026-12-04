<template>
  <section class="ops-cell ops-conc" :aria-label="t('admin.ops.board.conc.title')" data-od-id="ops-concurrency">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.board.conc.title') }}</h2>
      <UiSegmented v-model="view" :options="viewOptions" size="sm" :aria-label="t('admin.ops.board.conc.title')" data-od-id="ops-concurrency-view" />
      <span class="cell-head__spacer"></span>
      <span v-if="stamp && realtimeEnabled" class="ops-stamp">{{ t('admin.ops.board.sampledAt') }} <b class="num">{{ stamp }}</b></span>
    </header>

    <div class="ops-conc__body">
      <p v-if="!realtimeEnabled" class="ops-empty">{{ t('admin.ops.concurrency.disabledHint') }}</p>
      <template v-else>
        <p v-if="errorMessage" class="ops-empty ops-empty--err">{{ errorMessage }}</p>
        <div class="ops-conc__sum">
          <span>{{ t('admin.ops.board.conc.concurrency') }} <b class="num">{{ fmtInt(summary.used) }}</b> / <span class="num">{{ fmtInt(summary.cap) }}</span></span>
          <span v-if="summary.total != null">{{ t('admin.ops.board.conc.available') }} <b class="num">{{ fmtInt(summary.avail) }}</b> / <span class="num">{{ fmtInt(summary.total) }}</span></span>
          <!-- Round 18: the groups listed are the filtered platform's; it is said once here, not after every group name -->
          <span v-if="displayDimension === 'group' && props.platformFilter" data-od-id="ops-concurrency-platform">{{ t('admin.ops.board.filter.platform') }} <b>{{ platformName(props.platformFilter) }}</b></span>
        </div>

        <p v-if="displayRows.length === 0 && !loading" class="ops-empty">{{ t('admin.ops.concurrency.empty') }}</p>

        <div v-else class="ops-conc__rows">
          <!-- users -->
          <template v-if="displayDimension === 'user'">
            <div v-for="row in (displayRows as UserRow[])" :key="row.key" class="ops-conc__row">
              <!-- Round 18 (G1): one name a row, the e-mail; the username in its tip -->
              <span class="ops-conc__nm" v-tip="row.username || null" :tabindex="row.username ? 0 : undefined"><BreakText :text="row.user_email || row.username" kind="email" /></span>
              <span class="ops-conc__bar"><HBar :value="loadPct(row.current_in_use, row.max_capacity)" :warn-at="80" :err-at="95" /></span>
              <span class="ops-conc__use num"><b>{{ fmtInt(row.current_in_use) }}</b> / {{ fmtInt(row.max_capacity) }}</span>
              <span class="ops-conc__pct num">{{ pctText(row.current_in_use, row.max_capacity) }}</span>
              <span class="ops-conc__fl"><span v-if="row.waiting_in_queue > 0" class="is-warn" data-f="queue">{{ t('admin.ops.concurrency.queued', { count: row.waiting_in_queue }) }}</span></span>
            </div>
          </template>

          <!-- accounts of a group -->
          <template v-else-if="displayDimension === 'account'">
            <div v-for="row in shownAccounts" :key="row.key" class="ops-conc__row is-acct">
              <span class="ops-conc__nm"><BreakText :text="row.name" kind="slug" /></span>
              <span class="ops-conc__bar"><HBar :value="loadPct(row.current_in_use, row.max_capacity)" :warn-at="80" :err-at="95" /></span>
              <span class="ops-conc__use num"><b>{{ fmtInt(row.current_in_use) }}</b> / {{ fmtInt(row.max_capacity) }}</span>
              <span class="ops-conc__pct num">{{ pctText(row.current_in_use, row.max_capacity) }}</span>
              <span class="ops-conc__fl"><span v-if="row.waiting_in_queue > 0" class="is-warn" data-f="queue">{{ t('admin.ops.concurrency.queued', { count: row.waiting_in_queue }) }}</span></span>
              <span class="ops-conc__av">
                <span v-tip="accountState(row).tip || null" class="status" :data-tone="accountState(row).tone" :tabindex="accountState(row).tip ? 0 : undefined" data-f="state">
                  <i class="status__dot"></i><span>{{ accountState(row).text }}</span>
                </span>
              </span>
            </div>
            <button v-if="accountRows.length > ACCOUNT_PREVIEW" type="button" class="ops-conc__more" data-od-id="ops-concurrency-more" @click="showAllAccounts = !showAllAccounts">
              <template v-if="showAllAccounts">{{ t('admin.ops.board.conc.collapse') }}</template>
              <template v-else>{{ t('admin.ops.board.conc.rest', { n: accountRows.length - ACCOUNT_PREVIEW }) }}</template>
            </button>
          </template>

          <!-- platforms, or the groups of one platform -->
          <template v-else>
            <button
              v-for="row in (displayRows as SummaryRow[])"
              :key="row.key"
              type="button"
              class="ops-conc__row"
              :data-od-id="`ops-concurrency-${displayDimension}-${row.key}`"
              @click="pickSummary(row)"
            >
              <span class="ops-conc__nm">
                <template v-if="displayDimension === 'platform'">{{ platformName(row.key) }}</template>
                <BreakText v-else :text="row.name" kind="name" />
              </span>
              <span class="ops-conc__bar"><HBar :value="loadPct(row.used_concurrency, row.total_concurrency)" :warn-at="80" :err-at="95" /></span>
              <span class="ops-conc__use num"><b>{{ fmtInt(row.used_concurrency) }}</b> / {{ fmtInt(row.total_concurrency) }}</span>
              <span class="ops-conc__pct num">{{ pctText(row.used_concurrency, row.total_concurrency) }}</span>
              <!-- Round 18 (G1): the anomalies (queued, rate-limited, failing) apart from the available accounts, each
                   under its own name -->
              <span class="ops-conc__fl">
                <span v-if="row.waiting_in_queue > 0" class="is-warn" data-f="queue">{{ t('admin.ops.concurrency.queued', { count: row.waiting_in_queue }) }}</span>
                <span v-if="row.rate_limited_accounts > 0" class="status" data-tone="warn" data-f="limited"><i class="status__dot"></i><span>{{ t('admin.ops.concurrency.rateLimited', { count: row.rate_limited_accounts }) }}</span></span>
                <span v-if="row.error_accounts > 0" class="status" data-tone="err" data-f="errors"><i class="status__dot"></i><span>{{ t('admin.ops.concurrency.errorAccounts', { count: row.error_accounts }) }}</span></span>
              </span>
              <span class="ops-conc__av" data-f="available">{{ t('admin.ops.board.conc.availableShort') }} <b class="num">{{ fmtInt(row.available_accounts) }}</b> / <span class="num">{{ fmtInt(row.total_accounts) }}</span></span>
            </button>
          </template>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
/*
 * Concurrency and availability (prototype pages/ops.js §conc): a snapshot at its sampling time, never history.
 * All sites → platforms → the groups of a platform → the accounts of a group, following the board's filter; a
 * platform or group row sets that filter. Each row: name, a 2px load bar, in use / capacity, the share, and the
 * available accounts with the rate-limited and failing ones. The users view (the old card's switch) lists per-user
 * concurrency.
 */
import { computed, ref, watch } from 'vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { useI18n } from 'vue-i18n'
import { HBar } from '@/components/viz'
import BreakText from '@/components/common/BreakText.vue'
import { vTip } from '@/utils/tip'
import { fmtInt, hhmm, loadPct } from '../utils/opsBoard'
import { platformName } from '../utils/opsNames'
import { opsAPI, type OpsAccountAvailabilityStatsResponse, type OpsConcurrencyStatsResponse, type OpsUserConcurrencyStatsResponse } from '@/api/admin/ops'

interface Props {
  platformFilter?: string
  groupIdFilter?: number | null
  refreshToken: number
}

const props = withDefaults(defineProps<Props>(), {
  platformFilter: '',
  groupIdFilter: null
})

const emit = defineEmits<{
  (e: 'selectPlatform', platform: string): void
  (e: 'selectGroup', id: number): void
}>()

const { t } = useI18n()

const loading = ref(false)
const errorMessage = ref('')
const concurrency = ref<OpsConcurrencyStatsResponse | null>(null)
const availability = ref<OpsAccountAvailabilityStatsResponse | null>(null)
const userConcurrency = ref<OpsUserConcurrencyStatsResponse | null>(null)

// 用户视图开关
const showByUser = ref(false)

const realtimeEnabled = computed(() => {
  return (concurrency.value?.enabled ?? true) && (availability.value?.enabled ?? true)
})

function safeNumber(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}

// 计算显示维度
const displayDimension = computed<'platform' | 'group' | 'account' | 'user'>(() => {
  if (showByUser.value) {
    return 'user'
  }
  if (typeof props.groupIdFilter === 'number' && props.groupIdFilter > 0) {
    return 'account'
  }
  if (props.platformFilter) {
    return 'group'
  }
  return 'platform'
})

// 平台/分组汇总行数据
interface SummaryRow {
  key: string
  name: string
  platform?: string
  // 账号统计
  total_accounts: number
  available_accounts: number
  rate_limited_accounts: number
  error_accounts: number
  // 并发统计
  total_concurrency: number
  used_concurrency: number
  waiting_in_queue: number
  // 计算字段
  availability_percentage: number
  concurrency_percentage: number
}

// 账号详细行数据
interface AccountRow {
  key: string
  name: string
  platform: string
  group_name: string
  // 并发
  current_in_use: number
  max_capacity: number
  waiting_in_queue: number
  load_percentage: number
  // 状态
  is_available: boolean
  is_rate_limited: boolean
  rate_limit_remaining_sec?: number
  is_overloaded: boolean
  overload_remaining_sec?: number
  has_error: boolean
  error_message?: string
}

// 用户行数据
interface UserRow {
  key: string
  user_id: number
  user_email: string
  username: string
  current_in_use: number
  max_capacity: number
  waiting_in_queue: number
  load_percentage: number
}

// 平台维度汇总
const platformRows = computed((): SummaryRow[] => {
  const concStats = concurrency.value?.platform || {}
  const availStats = availability.value?.platform || {}

  const platforms = new Set([...Object.keys(concStats), ...Object.keys(availStats)])

  return Array.from(platforms).map(platform => {
    const conc = concStats[platform] || {}
    const avail = availStats[platform] || {}

    const totalAccounts = safeNumber(avail.total_accounts)
    const availableAccounts = safeNumber(avail.available_count)
    const totalConcurrency = safeNumber(conc.max_capacity)
    const usedConcurrency = safeNumber(conc.current_in_use)

    return {
      key: platform,
      name: platform.toUpperCase(),
      total_accounts: totalAccounts,
      available_accounts: availableAccounts,
      rate_limited_accounts: safeNumber(avail.rate_limit_count),

      error_accounts: safeNumber(avail.error_count),
      total_concurrency: totalConcurrency,
      used_concurrency: usedConcurrency,
      waiting_in_queue: safeNumber(conc.waiting_in_queue),
      availability_percentage: totalAccounts > 0 ? Math.round((availableAccounts / totalAccounts) * 100) : 0,
      concurrency_percentage: totalConcurrency > 0 ? Math.round((usedConcurrency / totalConcurrency) * 100) : 0
    }
  }).sort((a, b) => b.concurrency_percentage - a.concurrency_percentage)
})

// 分组维度汇总
const groupRows = computed((): SummaryRow[] => {
  const concStats = concurrency.value?.group || {}
  const availStats = availability.value?.group || {}

  const groupIds = new Set([...Object.keys(concStats), ...Object.keys(availStats)])

  const rows = Array.from(groupIds)
    .map(gid => {
      const conc = concStats[gid] || {}
      const avail = availStats[gid] || {}

      // 只显示匹配的平台
      if (props.platformFilter && conc.platform !== props.platformFilter && avail.platform !== props.platformFilter) {
        return null
      }

      const totalAccounts = safeNumber(avail.total_accounts)
      const availableAccounts = safeNumber(avail.available_count)
      const totalConcurrency = safeNumber(conc.max_capacity)
      const usedConcurrency = safeNumber(conc.current_in_use)

      return {
        key: gid,
        name: String(conc.group_name || avail.group_name || `Group ${gid}`),
        platform: String(conc.platform || avail.platform || ''),
        total_accounts: totalAccounts,
        available_accounts: availableAccounts,
        rate_limited_accounts: safeNumber(avail.rate_limit_count),
  
        error_accounts: safeNumber(avail.error_count),
        total_concurrency: totalConcurrency,
        used_concurrency: usedConcurrency,
        waiting_in_queue: safeNumber(conc.waiting_in_queue),
        availability_percentage: totalAccounts > 0 ? Math.round((availableAccounts / totalAccounts) * 100) : 0,
        concurrency_percentage: totalConcurrency > 0 ? Math.round((usedConcurrency / totalConcurrency) * 100) : 0
      }
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)

  return rows.sort((a, b) => b.concurrency_percentage - a.concurrency_percentage)
})

// 账号维度详细
const accountRows = computed((): AccountRow[] => {
  const concStats = concurrency.value?.account || {}
  const availStats = availability.value?.account || {}

  const accountIds = new Set([...Object.keys(concStats), ...Object.keys(availStats)])

  const rows = Array.from(accountIds)
    .map(aid => {
      const conc = concStats[aid] || {}
      const avail = availStats[aid] || {}

      // 只显示匹配的分组
      if (typeof props.groupIdFilter === 'number' && props.groupIdFilter > 0) {
        if (conc.group_id !== props.groupIdFilter && avail.group_id !== props.groupIdFilter) {
          return null
        }
      }

      return {
        key: aid,
        name: String(conc.account_name || avail.account_name || `Account ${aid}`),
        platform: String(conc.platform || avail.platform || ''),
        group_name: String(conc.group_name || avail.group_name || ''),
        current_in_use: safeNumber(conc.current_in_use),
        max_capacity: safeNumber(conc.max_capacity),
        waiting_in_queue: safeNumber(conc.waiting_in_queue),
        load_percentage: safeNumber(conc.load_percentage),
        is_available: avail.is_available || false,
        is_rate_limited: avail.is_rate_limited || false,
        rate_limit_remaining_sec: avail.rate_limit_remaining_sec,
        is_overloaded: avail.is_overloaded || false,
        overload_remaining_sec: avail.overload_remaining_sec,
        has_error: avail.has_error || false,
        error_message: avail.error_message || ''
      }
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)

  return rows.sort((a, b) => {
    // 优先显示异常账号
    if (a.has_error !== b.has_error) return a.has_error ? -1 : 1
    if (a.is_rate_limited !== b.is_rate_limited) return a.is_rate_limited ? -1 : 1
    // 然后按负载排序
    return b.load_percentage - a.load_percentage
  })
})

// 用户维度详细
const userRows = computed((): UserRow[] => {
  const userStats = userConcurrency.value?.user || {}

  return Object.keys(userStats)
    .map(uid => {
      const u = userStats[uid] || {}
      return {
        key: uid,
        user_id: safeNumber(u.user_id),
        user_email: u.user_email || `User ${uid}`,
        username: u.username || '',
        current_in_use: safeNumber(u.current_in_use),
        max_capacity: safeNumber(u.max_capacity),
        waiting_in_queue: safeNumber(u.waiting_in_queue),
        load_percentage: safeNumber(u.load_percentage)
      }
    })
    .sort((a, b) => b.current_in_use - a.current_in_use || b.load_percentage - a.load_percentage)
})

// 根据维度选择数据
const displayRows = computed(() => {
  if (displayDimension.value === 'user') return userRows.value
  if (displayDimension.value === 'account') return accountRows.value
  if (displayDimension.value === 'group') return groupRows.value
  return platformRows.value
})

/*
 * Only the newest read commits: the view (accounts or users) and the filters it was asked for travel with it, so a
 * late answer for the other view or the old filter cannot land on the one shown.
 */
let loadSeq = 0
async function loadData() {
  const seq = ++loadSeq
  const byUser = showByUser.value
  loading.value = true
  errorMessage.value = ''
  try {
    if (byUser) {
      // 用户视图模式只加载用户并发数据
      const userData = await opsAPI.getUserConcurrencyStats()
      if (seq !== loadSeq) return
      userConcurrency.value = userData
    } else {
      // 常规模式加载账号/平台/分组数据
      const [concData, availData] = await Promise.all([
        opsAPI.getConcurrencyStats(props.platformFilter, props.groupIdFilter),
        opsAPI.getAccountAvailabilityStats(props.platformFilter, props.groupIdFilter)
      ])
      if (seq !== loadSeq) return
      concurrency.value = concData
      availability.value = availData
    }
  } catch (err: any) {
    if (seq !== loadSeq) return
    console.error('[OpsConcurrencyCard] Failed to load data', err)
    errorMessage.value = err?.response?.data?.detail || t('admin.ops.concurrency.loadFailed')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

// 刷新节奏由父组件统一控制（OpsDashboard Header 的刷新状态/倒计时）
watch(
  () => props.refreshToken,
  () => {
    if (!realtimeEnabled.value) return
    loadData()
  }
)

// 切换用户视图时重新加载数据
watch(
  () => showByUser.value,
  () => {
    loadData()
  }
)


const pctText = (used: number, cap: number) => {
  const p = loadPct(used, cap)
  return p == null ? '—' : `${Math.round(p)}%`
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0s'
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return `${hours}h`
}

/* ---------- the redesign's rows ---------- */

const ACCOUNT_PREVIEW = 7
const showAllAccounts = ref(false)
watch(() => [props.platformFilter, props.groupIdFilter], () => (showAllAccounts.value = false))

const viewOptions = computed(() => [
  { value: 'account' as const, label: t('admin.ops.board.conc.accounts') },
  { value: 'user' as const, label: t('admin.ops.board.conc.users') }
])
const view = computed({
  get: () => (showByUser.value ? 'user' : 'account'),
  set: (v: 'account' | 'user') => (showByUser.value = v === 'user')
})

const stamp = computed(() => {
  const ts = showByUser.value ? userConcurrency.value?.timestamp : concurrency.value?.timestamp || availability.value?.timestamp
  return ts ? hhmm(ts) : ''
})

/** Platforms never share accounts, so their counts add up; groups may share, so a group's own snapshot is used. */
const summary = computed(() => {
  if (displayDimension.value === 'user') {
    const rows = userRows.value
    return { used: rows.reduce((s, r) => s + r.current_in_use, 0), cap: rows.reduce((s, r) => s + r.max_capacity, 0), avail: null, total: null }
  }
  if (displayDimension.value === 'account') {
    const gid = String(props.groupIdFilter)
    const c = concurrency.value?.group?.[gid]
    const a = availability.value?.group?.[gid]
    return { used: c?.current_in_use ?? null, cap: c?.max_capacity ?? null, avail: a?.available_count ?? null, total: a?.total_accounts ?? null }
  }
  if (displayDimension.value === 'group' && props.platformFilter) {
    const c = concurrency.value?.platform?.[props.platformFilter]
    const a = availability.value?.platform?.[props.platformFilter]
    return { used: c?.current_in_use ?? null, cap: c?.max_capacity ?? null, avail: a?.available_count ?? null, total: a?.total_accounts ?? null }
  }
  const rows = platformRows.value
  return {
    used: rows.reduce((s, r) => s + r.used_concurrency, 0),
    cap: rows.reduce((s, r) => s + r.total_concurrency, 0),
    avail: rows.reduce((s, r) => s + r.available_accounts, 0),
    total: rows.reduce((s, r) => s + r.total_accounts, 0)
  }
})

const shownAccounts = computed(() => (showAllAccounts.value ? accountRows.value : accountRows.value.slice(0, ACCOUNT_PREVIEW)))

function pickSummary(row: SummaryRow) {
  if (displayDimension.value === 'platform') emit('selectPlatform', row.key)
  else if (displayDimension.value === 'group') {
    const id = Number.parseInt(row.key, 10)
    if (Number.isFinite(id) && id > 0) emit('selectGroup', id)
  }
}

function accountState(row: AccountRow): { tone: 'ok' | 'warn' | 'err' | 'neutral'; text: string; tip: string } {
  if (row.has_error) return { tone: 'err', text: t('admin.ops.accountAvailability.accountError'), tip: row.error_message || '' }
  if (row.is_rate_limited) {
    const left = row.rate_limit_remaining_sec ? ` ${formatDuration(row.rate_limit_remaining_sec)}` : ''
    return { tone: 'warn', text: `${t('admin.ops.board.conc.rateLimited')}${left}`, tip: '' }
  }
  if (row.is_overloaded) {
    const left = row.overload_remaining_sec ? ` ${formatDuration(row.overload_remaining_sec)}` : ''
    return { tone: 'warn', text: `${t('admin.ops.board.conc.overloaded')}${left}`, tip: '' }
  }
  if (row.is_available) return { tone: 'ok', text: t('admin.ops.accountAvailability.available'), tip: '' }
  return { tone: 'neutral', text: t('admin.ops.accountAvailability.unavailable'), tip: '' }
}
</script>
