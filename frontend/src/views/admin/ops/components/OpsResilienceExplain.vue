<template>
  <div data-testid="ops-resilience-explain">
    <form class="ops-explain" @submit.prevent="run">
      <label class="field"><span class="t-label">{{ t('admin.resilience.explain.group') }}</span>
        <Select :model-value="groupId" :options="groupOptions" :placeholder="t('admin.resilience.explain.groupPlaceholder')" :aria-label="t('admin.resilience.explain.group')" data-testid="resilience-explain-group" @update:model-value="selectGroup" />
      </label>
      <label class="field"><span class="t-label">{{ t('admin.resilience.explain.model') }}</span>
        <input v-model.trim="model" type="text" class="input" autocomplete="off" data-testid="resilience-explain-model">
      </label>
      <label class="field"><span class="t-label">{{ t('admin.resilience.explain.sessionHash') }}</span>
        <input v-model.trim="session" type="text" class="input ops-mono" autocomplete="off" data-testid="resilience-explain-session">
      </label>
      <label class="field" :title="t('admin.resilience.explain.modeHint')"><span class="t-label">{{ t('admin.resilience.explain.mode') }}</span>
        <select v-model="mode" class="input" data-testid="resilience-explain-mode">
          <option value="">{{ t('admin.resilience.explain.modes.any') }}</option>
          <option value="responses">{{ t('admin.resilience.explain.modes.responses') }}</option>
          <option value="chat">{{ t('admin.resilience.explain.modes.chat') }}</option>
        </select>
      </label>
      <div class="ops-explain__run">
        <button type="submit" class="btn btn-secondary" :disabled="running || !groupId" data-testid="resilience-explain-run">{{ running ? t('admin.resilience.explain.running') : t('admin.resilience.explain.run') }}</button>
      </div>
    </form>
    <p v-if="error" role="alert" class="ops-empty ops-empty--err">{{ error }}</p>
    <ResilienceExplainResult v-if="result" class="ops-explain__result" :explanation="result" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Select from '@/components/common/Select.vue'
import ResilienceExplainResult from '@/components/admin/resilience/ResilienceExplainResult.vue'
import { adminAPI } from '@/api/admin'
import type { ResilienceExplainQuery, ResilienceExplanation } from '@/api/admin/resilience'
import { extractApiErrorMessage } from '@/utils/apiError'

// groups, when given, comes from the parent panel; otherwise it is loaded
// here.
const props = defineProps<{ groups?: { id: number; name: string }[]; initialGroupId?: number | null }>()

const { t } = useI18n()

const loadedGroups = ref<{ id: number; name: string }[]>([])
const groups = computed(() => props.groups ?? loadedGroups.value)
const groupId = ref<number | null>(props.initialGroupId ?? null)
watch(() => props.initialGroupId, (id) => { if (id != null) groupId.value = id })
const model = ref('')
const session = ref('')
// '' explains overall health; a protocol explains a non-streaming request of it.
const mode = ref<'' | 'responses' | 'chat'>('')
const result = ref<ResilienceExplanation | null>(null)
const running = ref(false)
const error = ref('')
let request = 0

const groupOptions = computed(() => groups.value.map(g => ({ value: g.id, label: `${g.name} #${g.id}` })))

function selectGroup(value: string | number | boolean | null) {
  groupId.value = typeof value === 'number' ? value : null
}

watch(groupId, () => {
  request++
  result.value = null
  error.value = ''
  running.value = false
})

async function run() {
  if (running.value || !groupId.value) return
  error.value = ''
  const current = ++request
  running.value = true
  try {
    const query: ResilienceExplainQuery = {}
    if (model.value) query.model = model.value
    if (session.value) query.session_hash = session.value
    if (mode.value) {
      query.protocol = mode.value
      query.stream = false
    }
    const explanation = await adminAPI.resilience.explain(groupId.value, query)
    if (current === request) result.value = explanation
  } catch (cause) {
    if (current === request) error.value = extractApiErrorMessage(cause, t('admin.resilience.explain.failed'))
  } finally {
    if (current === request) running.value = false
  }
}

onMounted(async () => {
  if (props.groups) return
  try {
    const list = await adminAPI.groups.getAll()
    loadedGroups.value = list.map(g => ({ id: g.id, name: g.name }))
  } catch (cause) {
    error.value = extractApiErrorMessage(cause, t('admin.resilience.explain.groupsFailed'))
  }
})
</script>
