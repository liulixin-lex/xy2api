<template>
  <div class="set-desk">
    <nav class="set-nav" :aria-label="ariaLabel">
      <ul class="set-nav__list">
        <template v-if="groups">
          <li v-for="item in groups" :key="item.key" class="set-nav__item">
            <button
              :id="`settings-tab-${item.key}`"
              type="button"
              class="set-nav__group"
              :class="{ 'is-current': item.key === group, 'has-secs': item.key === group && nav.sections.value.length > 0 }"
              :aria-current="item.key === group ? 'page' : undefined"
              :data-group="item.key"
              @click="selectGroup(item.key)"
            >
              {{ item.label }}
            </button>
            <ul v-if="item.key === group && nav.sections.value.length" class="set-nav__secs">
              <li v-for="section in nav.sections.value" :key="section.id">
                <a
                  :href="`#${section.id}`"
                  class="set-nav__sec"
                  :class="{ 'is-current': section.id === nav.current.value, 'is-danger': section.danger }"
                  :aria-current="section.id === nav.current.value ? 'location' : undefined"
                  @click.prevent="nav.scrollTo(section.id)"
                >
                  {{ section.title() }}
                </a>
              </li>
            </ul>
          </li>
        </template>
        <template v-else>
          <li v-for="section in nav.sections.value" :key="section.id" class="set-nav__item">
            <a
              :href="`#${section.id}`"
              class="set-nav__group"
              :class="{ 'is-current': section.id === nav.current.value, 'is-danger': section.danger }"
              :aria-current="section.id === nav.current.value ? 'location' : undefined"
              @click.prevent="nav.scrollTo(section.id)"
            >
              {{ section.title() }}
            </a>
          </li>
        </template>
      </ul>
    </nav>
    <div class="set-desk__main"><slot /></div>
  </div>
</template>

<script setup lang="ts">
/*
 * The settings-type page (系统设置、备份、插件): a sticky section directory on the left and one sheet of paper per
 * section on the right. With `groups` (the settings page's tabs) the directory lists the groups and, under the
 * current one, its sections; a group's content is the page's [data-settings-group] block, shown with v-show.
 * Below 880px of main column the directory becomes a strip of groups (or sections) scrolled sideways, sticky under the
 * floating bar, and the forms go single-column (SettingsRow's own container query).
 */
import { computed, nextTick, watch } from 'vue'
import './desk.css'
import { provideSettingsNav } from './settingsNav'

const props = withDefaults(
  defineProps<{
    groups?: { key: string; label: string }[] | null
    /** v-model:group — the group shown */
    group?: string | null
    ariaLabel?: string
  }>(),
  { groups: null, group: null, ariaLabel: undefined }
)

const emit = defineEmits<{ (e: 'update:group', value: string): void }>()

const nav = provideSettingsNav(computed(() => (props.groups ? props.group : null)))

function selectGroup(key: string) {
  if (key === props.group) return
  emit('update:group', key)
}

// A new group starts at its top; the strip keeps the chosen group in view
watch(
  () => props.group,
  (key, old) => {
    if (old === undefined || old === null) return
    void nextTick(() => {
      nav.resetScroll()
      const chip = document.getElementById(`settings-tab-${key}`)
      const strip = chip?.closest('.set-nav__list')
      if (chip && strip && strip.scrollWidth > strip.clientWidth) {
        strip.scrollTo({ left: chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2, behavior: 'auto' })
      }
    })
  }
)
</script>

<style scoped>
.set-desk {
  --set-nav-top: calc(var(--bar-stick-top) + var(--bars-h, var(--bar-h)) + var(--gutter));
  display: grid;
  max-width: 1280px;
  margin: 0 auto;
  grid-template-columns: 188px minmax(0, 1fr);
  column-gap: 28px;
  align-items: start;
}
.set-nav {
  position: sticky;
  top: var(--set-nav-top);
  max-height: calc(100vh - var(--set-nav-top) - 16px);
  overflow-y: auto;
  padding: 4px 0 16px;
  scrollbar-width: thin;
}
.set-nav__list,
.set-nav__secs {
  margin: 0;
  padding: 0;
  list-style: none;
}
.set-nav__group {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: flex;
  width: 100%;
  min-height: 34px;
  align-items: center;
  padding: 6px 12px;
  color: var(--ink-2);
  cursor: pointer;
  font-size: var(--fs-ui);
  line-height: 1.4;
  transition: color var(--motion-fast), background-color var(--motion-fast);
}
.set-nav__group:hover {
  color: var(--ink-1);
  background: var(--surface-hover);
}
.set-nav__group.is-current {
  color: var(--ink-1);
  font-weight: var(--fw-strong);
}
/* The current entry: the sidebar's 2px ink rule */
.set-nav__group.is-current:not(.has-secs)::before,
.set-nav__sec.is-current::before {
  content: '';
  position: absolute;
  top: 7px;
  bottom: 7px;
  left: 0;
  width: 2px;
  background: var(--accent);
}
.set-nav__secs {
  margin: 2px 0 8px;
}
.set-nav__sec {
  position: relative;
  display: block;
  padding: 5px 12px 5px 24px;
  color: var(--ink-3);
  font-size: var(--fs-small);
  line-height: 1.45;
  text-decoration: none;
  transition: color var(--motion-fast);
}
.set-nav__sec::before {
  top: 6px;
  bottom: 6px;
}
.set-nav__sec:hover,
.set-nav__sec.is-current {
  color: var(--ink-1);
}
.set-nav__sec.is-danger,
.set-nav__group.is-danger {
  color: var(--err-ink);
}
.set-nav__sec.is-danger.is-current::before,
.set-nav__group.is-danger.is-current::before {
  background: var(--err);
}
.set-nav__group:focus-visible,
.set-nav__sec:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.set-desk__main {
  min-width: 0;
}

/* Narrow: the directory is a strip under the floating bar (maincol is the shell's main column, see shell.css) */
@container maincol (max-width: 879px) {
  .set-desk {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 12px;
  }
  .set-nav {
    z-index: 5;
    max-height: none;
    overflow: visible;
    margin: 0 calc(-1 * var(--gutter));
    padding: 0;
    background: var(--surface-recessed);
    box-shadow: 0 1px 0 var(--line);
  }
  .set-nav__list {
    display: flex;
    overflow-x: auto;
    gap: 4px;
    padding: 6px var(--gutter);
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(90deg, transparent, #000 var(--gutter), #000 calc(100% - 24px), transparent);
    mask-image: linear-gradient(90deg, transparent, #000 var(--gutter), #000 calc(100% - 24px), transparent);
  }
  .set-nav__list::-webkit-scrollbar {
    display: none;
  }
  .set-nav__item {
    flex: none;
  }
  .set-nav__secs {
    display: none;
  }
  .set-nav__group {
    width: auto;
    min-height: 36px;
    padding: 0 14px;
    border-radius: var(--r-round);
    white-space: nowrap;
  }
  .set-nav__group.is-current {
    color: var(--ink-inverse);
    background: var(--ink-1);
  }
  .set-nav__group.is-current::before {
    display: none;
  }
}
@media (pointer: coarse) {
  .set-nav__group {
    min-height: 44px;
  }
  .set-nav__sec {
    padding-block: 9px;
  }
}
</style>
