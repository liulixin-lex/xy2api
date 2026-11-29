<template>
  <section
    ref="el"
    :id="id"
    class="paper set-sec"
    :class="{ 'set-sec--danger': danger }"
    :aria-labelledby="titleId"
    data-settings-section
  >
    <header class="set-sec__head">
      <h2 :id="titleId" class="set-sec__title" tabindex="-1" data-settings-heading>{{ title }}</h2>
      <SettingsHint v-if="hint" :text="hint" />
      <div v-if="$slots.actions" class="set-sec__acts"><slot name="actions" /></div>
    </header>
    <div class="set-sec__body"><slot /></div>
    <footer v-if="$slots.foot" class="set-sec__foot"><slot name="foot" /></footer>
  </section>
</template>

<script setup lang="ts">
/*
 * One section of a settings-type page: a sheet of paper with its title (the long description folded into ⓘ), rows of
 * label | control, and a foot for a section that saves on its own. `danger` is the last section with destructive
 * actions: its title and the paper's corner marks take the error ink, no coloured block.
 * It registers with the page's section directory (settingsNav) when there is one.
 */
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import SettingsHint from './SettingsHint.vue'
import { useSettingsNav } from './settingsNav'

const props = withDefaults(
  defineProps<{
    title: string
    hint?: string
    danger?: boolean
    /** A fixed id for the title (a link elsewhere focuses it) */
    headingId?: string
  }>(),
  { hint: '', danger: false, headingId: undefined }
)

const uid = useId()
const id = `set-sec-${uid}`
const titleId = props.headingId ?? `${id}-title`
const el = ref<HTMLElement | null>(null)
const nav = useSettingsNav()
let unregister: (() => void) | null = null

onMounted(() => {
  if (!nav || !el.value) return
  unregister = nav.register({
    id,
    title: () => props.title,
    el: el.value,
    group: el.value.closest('[data-settings-group]')?.getAttribute('data-settings-group') ?? null,
    danger: props.danger
  })
})
onBeforeUnmount(() => unregister?.())
</script>

<style scoped>
.set-sec {
  container: setsec / inline-size;
  --set-pad-x: 28px;
}
.set-sec + .set-sec {
  margin-top: 20px;
}
.set-sec__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 56px;
  padding: 18px var(--set-pad-x) 10px;
}
.set-sec__title {
  margin: 0;
  color: var(--ink-1);
  font-size: 15px;
  font-weight: var(--fw-strong);
  line-height: 1.4;
  outline: none;
}
.set-sec__title:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 3px;
}
.set-sec__acts {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.set-sec__body {
  padding: 0 var(--set-pad-x) 10px;
}
.set-sec__foot {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px var(--set-pad-x) 18px;
}
.set-sec__foot::before {
  content: '';
  position: absolute;
  top: 0;
  right: var(--set-pad-x);
  left: var(--set-pad-x);
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--line) 10%, var(--line) 90%, transparent);
}
.set-sec--danger {
  --sp-corner: color-mix(in oklab, var(--err) 70%, transparent);
}
.set-sec--danger .set-sec__title {
  color: var(--err-ink);
}
@container setsec (max-width: 560px) {
  .set-sec__head,
  .set-sec__body,
  .set-sec__foot {
    --set-pad-x: 16px;
  }
  /* A narrow paper: the section's own actions take the next line instead of squeezing the title a character a line. */
  .set-sec__head {
    flex-wrap: wrap;
    row-gap: 8px;
  }
  .set-sec__acts {
    flex-basis: 100%;
    flex-wrap: wrap;
    margin-left: 0;
  }
}
</style>
