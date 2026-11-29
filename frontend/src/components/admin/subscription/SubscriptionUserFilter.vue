<template>
  <div class="suf" data-filter-user-search>
    <label class="suf__box">
      <span class="sr-only">{{ placeholder }}</span>
      <Icon name="search" size="sm" class="suf__i" />
      <input
        :value="keyword"
        type="text"
        class="suf__in"
        :placeholder="placeholder"
        autocomplete="off"
        data-test="subscription-user-filter"
        @input="emit('update:keyword', ($event.target as HTMLInputElement).value)"
        @focus="emit('update:open', true)"
        @keydown.esc="onEscape"
      />
      <button v-if="selected" type="button" class="suf__x" :title="t('common.clear')" :aria-label="t('common.clear')" @click="emit('clear')">
        <Icon name="x" size="sm" :stroke-width="2" />
      </button>
    </label>
    <div v-if="open && (results.length > 0 || keyword)" class="suf__pop" role="listbox">
      <div v-if="loading" class="suf__note">{{ t('common.loading') }}</div>
      <div v-else-if="results.length === 0 && keyword" class="suf__note">{{ t('common.noOptionsFound') }}</div>
      <button v-for="user in results" :key="user.id" type="button" role="option" class="suf__opt" @click="emit('select', user)">
        <span class="suf__mail">{{ user.email }}</span>
        <span class="suf__id">#{{ user.id }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The subscriptions' user filter: a search for a user (current or deleted, so old subscriptions stay findable) whose
 * pick filters the list by that user. The results list opens under the field; Esc closes it, then clears the field.
 * The page keeps the keyword, the results and the pick.
 */
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import type { SimpleUser } from '@/api/admin/usage'

const props = defineProps<{
  keyword: string
  results: SimpleUser[]
  loading: boolean
  open: boolean
  selected: SimpleUser | null
  placeholder: string
}>()
const emit = defineEmits<{
  'update:keyword': [value: string]
  'update:open': [value: boolean]
  select: [user: SimpleUser]
  clear: []
}>()
const { t } = useI18n()

const onEscape = (event: KeyboardEvent) => {
  if (props.open) {
    event.stopPropagation()
    emit('update:open', false)
  } else if (props.keyword) {
    event.stopPropagation()
    emit('clear')
  }
}
</script>

<style scoped>
.suf {
  position: relative;
  width: 260px;
  flex: none;
}
.suf__box {
  position: relative;
  display: flex;
  height: 32px;
  align-items: center;
  border-radius: var(--r-ctl);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  transition: box-shadow var(--motion-fast) var(--ease-out);
}
.suf__box:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
.suf__i {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  pointer-events: none;
}
.suf__in {
  width: 100%;
  height: 100%;
  padding: 0 30px 0 32px;
  border: 0;
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  outline: none;
}
.suf__in::placeholder {
  color: var(--ink-3);
}
.suf__x {
  position: absolute;
  right: 4px;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-3);
  cursor: pointer;
}
.suf__x:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.suf__pop {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  display: flex;
  width: max(100%, 300px);
  max-height: 240px;
  flex-direction: column;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-float);
  background: var(--surface-elevated);
  box-shadow: var(--pop-shadow);
}
.suf__note {
  padding: 8px 10px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.suf__opt {
  display: flex;
  min-height: 34px;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  text-align: left;
  cursor: pointer;
}
.suf__opt:hover,
.suf__opt:focus-visible {
  background: var(--surface-hover);
  outline: none;
}
.suf__mail {
  min-width: 0;
  overflow-wrap: anywhere;
}
.suf__id {
  flex: none;
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}
@media (max-width: 767px) {
  .suf {
    width: 100%;
  }
  .suf__box {
    height: 40px;
  }
}
@media (pointer: coarse) {
  .suf__opt {
    min-height: 40px;
  }
  .suf__x {
    width: 40px;
    height: 40px;
  }
}
</style>
