<template>
  <div ref="desk" class="set-desk" :class="{ 'set-desk--sheet': sheet }">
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
              <span class="set-nav__t" :data-label="item.label">{{ item.label }}</span>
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
              <span class="set-nav__t" :data-label="section.title()">{{ section.title() }}</span>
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
 * Below 880px of main column the directory becomes the groups (or sections) as chips wrapped into rows above the page,
 * each written whole (no sideways strip; 4E), and the forms go single-column (SettingsRow's own container query).
 */
import { computed, nextTick, ref, watch } from 'vue'
import './desk.css'
import { provideSettingsNav } from './settingsNav'
import { riseIn } from '@/utils/interactionSpring'

const props = withDefaults(
  defineProps<{
    groups?: { key: string; label: string }[] | null
    /** v-model:group — the group shown */
    group?: string | null
    ariaLabel?: string
    /**
     * One sheet (round 11): the sections on one surface, parted by rules fading at both ends, instead of a sheet of
     * paper each (desk.css .set-desk--sheet). For a page whose sections are one task (the profile, the MCP page).
     */
    sheet?: boolean
  }>(),
  { groups: null, group: null, ariaLabel: undefined, sheet: false }
)

const emit = defineEmits<{ (e: 'update:group', value: string): void }>()

const nav = provideSettingsNav(computed(() => (props.groups ? props.group : null)))

function selectGroup(key: string) {
  if (key === props.group) return
  emit('update:group', key)
}

const desk = ref<HTMLElement | null>(null)

// A new group starts at its top, and comes in (round 11, A0 M-04: the switch was instant): its block fades up from .4
// and rises 6px on the soft spring (utils/interactionSpring.ts riseIn). Nothing with reduced motion.
watch(
  () => props.group,
  (key, old) => {
    if (old === undefined || old === null) return
    void nextTick(() => {
      nav.resetScroll()
      const block = key ? desk.value?.querySelector(`[data-settings-group="${CSS.escape(key)}"]`) : null
      if (block) riseIn(block)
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
}
.set-nav__group:hover {
  color: var(--ink-1);
  background: var(--surface-hover);
}
.set-nav__group.is-current {
  color: var(--ink-1);
  font-weight: var(--fw-strong);
}
/* Round 18 (G7): an entry reserves its bold width (an invisible bold copy of its label stacked under it), so becoming
   the current one — on a click or while the page scrolls — never widens it and never moves the chips after it. */
.set-nav__t {
  display: inline-grid;
}
.set-nav__t::after {
  content: attr(data-label);
  height: 0;
  overflow: hidden;
  visibility: hidden;
  font-weight: var(--fw-strong);
  pointer-events: none;
  user-select: none;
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

/* Narrow: the directory is the chips wrapped into rows above the page (maincol is the shell's main column, see
   shell.css). Rows of 36–44px chips would take too much of a phone pinned under the bar, so they scroll with the page. */
@container maincol (max-width: 879px) {
  .set-desk {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 12px;
  }
  .set-nav {
    position: static;
    z-index: auto;
    max-height: none;
    overflow: visible;
    margin: 0 calc(-1 * var(--gutter));
    padding: 0;
    background: var(--surface-recessed);
    box-shadow: 0 1px 0 var(--line);
  }
  .set-nav__list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px var(--gutter);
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
    max-width: 100%;
    border-radius: var(--r-round);
    overflow-wrap: anywhere;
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
