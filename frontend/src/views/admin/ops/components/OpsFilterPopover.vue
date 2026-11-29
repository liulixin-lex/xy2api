<template>
  <UiPopover
    :open="open"
    :anchor="anchor"
    placement="bottom-end"
    padded
    :aria-label="t('admin.ops.board.filter.title')"
    @update:open="(v: boolean) => emit('update:open', v)"
  >
    <div class="ops-fpop" data-od-id="ops-filter-popover">
      <div class="ops-fpop__sec">
        <span class="t-label">{{ t('admin.ops.board.filter.platform') }}</span>
        <div class="ops-fpop__opts">
          <button type="button" class="ops-fpop__opt" :aria-pressed="!platform" @click="pickPlatform('')">{{ t('common.all') }}</button>
          <button v-for="p in platformOptions" :key="p.value" type="button" class="ops-fpop__opt" :aria-pressed="platform === p.value" @click="pickPlatform(p.value)">
            {{ p.label }}
          </button>
        </div>
      </div>
      <div class="ops-fpop__sec">
        <span class="t-label">{{ t('admin.ops.board.filter.group') }}</span>
        <div class="ops-fpop__list">
          <button type="button" class="ops-fpop__opt" :aria-pressed="groupId == null" @click="pickGroup(null)">{{ t('common.all') }}</button>
          <button v-for="g in shownGroups" :key="g.id" type="button" class="ops-fpop__opt" :aria-pressed="groupId === g.id" @click="pickGroup(g.id)">
            <span>{{ g.name }}</span><small>{{ platformName(g.platform) }}</small>
          </button>
        </div>
      </div>
    </div>
  </UiPopover>
</template>

<script setup lang="ts">
/*
 * Platform and group (prototype pages/ops.js openFilter): platforms as pills, the groups of the chosen platform as a
 * list (each with its platform). Picking closes the popover; the choice becomes one chip on the bar, written at its
 * narrowest level.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UiPopover from '@/components/ui/UiPopover.vue'
import { CONCRETE_PLATFORM_OPTIONS } from '@/constants/platforms'
import { platformName } from '../utils/opsNames'

export interface OpsGroupOption {
  id: number
  name: string
  platform: string
}

const props = defineProps<{
  open: boolean
  anchor: HTMLElement | null
  platform: string
  groupId: number | null
  groups: OpsGroupOption[]
}>()

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'pick', v: { platform: string; groupId: number | null }): void
}>()

const { t } = useI18n()
const platformOptions = computed(() => CONCRETE_PLATFORM_OPTIONS)
const shownGroups = computed(() => (props.platform ? props.groups.filter((g) => g.platform === props.platform) : props.groups))

function pickPlatform(p: string) {
  emit('update:open', false)
  emit('pick', { platform: p, groupId: null })
}

function pickGroup(id: number | null) {
  emit('update:open', false)
  const g = id == null ? null : props.groups.find((x) => x.id === id)
  emit('pick', { platform: g ? g.platform : props.platform, groupId: id })
}
</script>
