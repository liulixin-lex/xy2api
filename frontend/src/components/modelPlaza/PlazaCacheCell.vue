<template>
  <!-- 缓存价:每档一块,写入 / 1h 写入 / 读取各占一行;标签一列、数字一列各自对齐,缺值写 — -->
  <div v-if="blocks" class="pz-cache" :style="numWidth ? { '--pz-cnum': numWidth } : undefined">
    <dl v-for="(b, i) in blocks" :key="i" class="pz-cache__block" :title="title || undefined">
      <dt>{{ t('modelPlaza.table.cacheWrite') }}</dt>
      <dd>{{ b.write }}</dd>
      <template v-if="with1h">
        <dt>{{ t('modelPlaza.table.cacheWrite1h') }}</dt>
        <dd>{{ b.write1h }}</dd>
      </template>
      <dt>{{ t('modelPlaza.table.cacheRead') }}</dt>
      <dd>{{ b.read }}</dd>
    </dl>
  </div>
  <span v-else class="pz-cache__none">—</span>
</template>

<script setup lang="ts">
/*
 * One cache cell of the plaza's price table. Every row of a zone (paid / official) takes the same shape: write, the
 * 1h write when any model of the zone has one, read. The number column has the zone's widest figure as its width, so
 * labels and figures line up from row to row; a missing figure is "—".
 */
import { useI18n } from 'vue-i18n'

export interface PlazaCacheBlock {
  write: string
  write1h: string
  read: string
}

defineProps<{
  /** 每档一块(无阶梯时一块);null = 该区没有任何缓存价,整格写 —。 */
  blocks: PlazaCacheBlock[] | null
  /** 本区有任一模型带 1h 写入价时,每行都留出 1h 一行。 */
  with1h: boolean
  /** 数字列宽(本区最长的数字,如 "7ch")。 */
  numWidth?: string
  title?: string
}>()

const { t } = useI18n()
</script>

<style scoped>
.pz-cache { display: grid; row-gap: var(--pz-band-gap, 6px); justify-items: end; }
.pz-cache__block {
  display: grid; grid-template-columns: max-content var(--pz-cnum, max-content); column-gap: 10px;
  margin: 0; font-family: var(--font-num); font-size: 13px; line-height: var(--pz-lh, 20px);
  font-variant-numeric: tabular-nums;
}
.pz-cache__block dt { font-family: var(--font-ui); font-size: 12px; color: var(--ink-3); text-align: left; white-space: nowrap; }
.pz-cache__block dd { margin: 0; text-align: right; white-space: nowrap; color: inherit; }
.pz-cache__none { color: var(--ink-3); }
</style>
