<template>
  <!-- The primary model alone (round 18, G1: its state, the extra models and the quota snapshot have columns of their
       own — MonitorStatePill, MonitorExtraModelsCell, MonitorQuotaView). A long id wraps after '-', '_', '.' or '/'
       only (G4). A pure-quota monitor's "quota" placeholder reads as the mode's name. -->
  <span class="ld-code mpm__model"><BreakText :text="formatMonitorModel(row.primary_model)" kind="slug" /></span>
</template>

<script setup lang="ts">
import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import BreakText from '@/components/common/BreakText.vue'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'

defineProps<{
  row: ChannelMonitor
}>()

const { formatMonitorModel } = useChannelMonitorFormat()
</script>

<style scoped>
.mpm__model {
  font-size: var(--fs-small);
}
</style>
