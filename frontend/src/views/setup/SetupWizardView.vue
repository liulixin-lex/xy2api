<template>
  <div class="pub-page setup">
    <AmbientBackdrop />
    <header class="pub-top">
      <SiteBrand size="lg" />
      <PublicTools />
    </header>

    <main class="setup-main">
      <div class="setup-col">
        <h1 class="setup-title">{{ t('setup.title') }}</h1>
        <p class="setup-lede">{{ t('setup.description') }}</p>

        <ol class="setup-steps">
          <li
            v-for="(step, index) in steps"
            :key="step.id"
            class="setup-step"
            :class="{ 'is-done': currentStep > index, 'is-current': currentStep === index }"
            :aria-current="currentStep === index ? 'step' : undefined"
          >
            <span class="setup-step__n">
              <Icon v-if="currentStep > index" name="check" size="xs" :stroke-width="2.4" />
              <template v-else>{{ String(index + 1).padStart(2, '0') }}</template>
            </span>
            <span class="setup-step__t">{{ step.title }}</span>
          </li>
        </ol>

        <section class="paper setup-paper">
          <div class="setup-paper__body">
        <!-- Step 1: Database -->
        <div v-if="currentStep === 0" class="setup-step-body">
          <div class="setup-head">
            <h2 class="setup-h2">{{ t('setup.database.title') }}</h2>
            <p class="setup-lede">{{ t('setup.database.description') }}</p>
          </div>

          <div class="setup-grid">
            <div>
              <label class="input-label">{{ t('setup.database.host') }}</label>
              <input
                v-model="formData.database.host"
                type="text"
                class="input"
                placeholder="localhost"
              />
            </div>
            <div>
              <label class="input-label">{{ t('setup.database.port') }}</label>
              <input
                v-model.number="formData.database.port"
                type="number"
                class="input"
                placeholder="5432"
              />
            </div>
          </div>

          <div class="setup-grid">
            <div>
              <label class="input-label">{{ t('setup.database.username') }}</label>
              <input
                v-model="formData.database.user"
                type="text"
                class="input"
                placeholder="postgres"
              />
            </div>
            <div>
              <label class="input-label">{{ t('setup.database.password') }}</label>
              <input
                v-model="formData.database.password"
                type="password"
                class="input"
                :placeholder="t('setup.database.passwordPlaceholder')"
              />
            </div>
          </div>

          <div class="setup-grid">
            <div>
              <label class="input-label">{{ t('setup.database.databaseName') }}</label>
              <input
                v-model="formData.database.dbname"
                type="text"
                class="input"
                placeholder="xy2api"
              />
            </div>
            <div>
              <label class="input-label">{{ t('setup.database.sslMode') }}</label>
              <Select
                v-model="formData.database.sslmode"
                :options="[
                  { value: 'disable', label: t('setup.database.ssl.disable') },
                  { value: 'require', label: t('setup.database.ssl.require') },
                  { value: 'verify-ca', label: t('setup.database.ssl.verifyCa') },
                  { value: 'verify-full', label: t('setup.database.ssl.verifyFull') }
                ]"
              />
            </div>
          </div>

          <button
            @click="testDatabaseConnection"
            :disabled="testingDb"
            class="btn btn--secondary setup-test"
          >
            <Icon v-if="dbConnected && !testingDb" name="check" size="sm" class="setup-test__ok" :stroke-width="2.4" />
            {{
              testingDb
                ? t('setup.status.testing')
                : dbConnected
                  ? t('setup.status.success')
                  : t('setup.status.testConnection')
            }}
          </button>
        </div>

        <!-- Step 2: Redis -->
        <div v-if="currentStep === 1" class="setup-step-body">
          <div class="setup-head">
            <h2 class="setup-h2">{{ t('setup.redis.title') }}</h2>
            <p class="setup-lede">{{ t('setup.redis.description') }}</p>
          </div>

          <div class="setup-grid">
            <div>
              <label class="input-label">{{ t('setup.redis.host') }}</label>
              <input
                v-model="formData.redis.host"
                type="text"
                class="input"
                placeholder="localhost"
              />
            </div>
            <div>
              <label class="input-label">{{ t('setup.redis.port') }}</label>
              <input
                v-model.number="formData.redis.port"
                type="number"
                class="input"
                placeholder="6379"
              />
            </div>
          </div>

          <div class="setup-grid">
            <div>
              <label class="input-label">{{ t('setup.redis.username') }}</label>
              <input
                v-model="formData.redis.username"
                type="text"
                class="input"
                :placeholder="t('setup.redis.usernamePlaceholder')"
              />
            </div>
            <div>
              <label class="input-label">{{ t('setup.redis.password') }}</label>
              <input
                v-model="formData.redis.password"
                type="password"
                class="input"
                :placeholder="t('setup.redis.passwordPlaceholder')"
              />
            </div>
            <div>
              <label class="input-label">{{ t('setup.redis.database') }}</label>
              <input
                v-model.number="formData.redis.db"
                type="number"
                class="input"
                placeholder="0"
              />
            </div>
          </div>

          <div class="setup-row">
            <div>
              <p class="setup-row__label">
                {{ t("setup.redis.enableTls") }}
              </p>
              <p class="setup-row__hint">
                {{ t("setup.redis.enableTlsHint") }}
              </p>
            </div>
            <Toggle v-model="formData.redis.enable_tls" />
          </div>

          <button
            @click="testRedisConnection"
            :disabled="testingRedis"
            class="btn btn--secondary setup-test"
          >
            <Icon v-if="redisConnected && !testingRedis" name="check" size="sm" class="setup-test__ok" :stroke-width="2.4" />
            {{
              testingRedis
                ? t('setup.status.testing')
                : redisConnected
                  ? t('setup.status.success')
                  : t('setup.status.testConnection')
            }}
          </button>
        </div>

        <!-- Step 3: Admin -->
        <div v-if="currentStep === 2" class="setup-step-body">
          <div class="setup-head">
            <h2 class="setup-h2">{{ t('setup.admin.title') }}</h2>
            <p class="setup-lede">{{ t('setup.admin.description') }}</p>
          </div>

          <div>
            <label class="input-label">{{ t('setup.admin.email') }}</label>
            <input
              v-model="formData.admin.email"
              type="email"
              class="input"
              placeholder="admin@example.com"
            />
          </div>

          <div>
            <label class="input-label">{{ t('setup.admin.password') }}</label>
            <input
              v-model="formData.admin.password"
              type="password"
              class="input"
              :placeholder="t('setup.admin.passwordPlaceholder')"
            />
          </div>

          <div>
            <label class="input-label">{{ t('setup.admin.confirmPassword') }}</label>
            <input
              v-model="confirmPassword"
              type="password"
              class="input"
              :placeholder="t('setup.admin.confirmPasswordPlaceholder')"
            />
            <p
              v-if="confirmPassword && formData.admin.password !== confirmPassword"
              class="au-msg au-msg--err"
            >
              {{ t('setup.admin.passwordMismatch') }}
            </p>
          </div>
        </div>

        <!-- Step 4: Complete -->
        <div v-if="currentStep === 3" class="setup-step-body">
          <div class="setup-head">
            <h2 class="setup-h2">{{ t('setup.ready.title') }}</h2>
            <p class="setup-lede">{{ t('setup.ready.description') }}</p>
          </div>

          <dl class="au-kv setup-kv">
            <div>
              <dt>
                {{ t('setup.ready.database') }}
              </dt>
              <dd>
                {{ formData.database.user }}@{{ formData.database.host }}:{{
                  formData.database.port
                }}/{{ formData.database.dbname }}
              </dd>
            </div>

            <div>
              <dt>
                {{ t('setup.ready.redis') }}
              </dt>
              <dd>
                {{ formData.redis.host }}:{{ formData.redis.port }}
              </dd>
            </div>

            <div>
              <dt>
                {{ t('setup.ready.adminEmail') }}
              </dt>
              <dd>{{ formData.admin.email }}</dd>
            </div>
          </dl>
        </div>

        <p v-if="errorMessage" class="au-msg au-msg--err au-msg--lg setup-note" role="alert">{{ errorMessage }}</p>
        <div v-if="installSuccess" class="setup-note setup-done" role="status">
          <span v-if="!serviceReady" class="au-busy setup-done__busy" aria-hidden="true"><i></i></span>
          <p class="au-msg au-msg--ok au-msg--lg">{{ t('setup.status.completed') }}</p>
          <p class="setup-lede">{{ serviceReady ? t('setup.status.redirecting') : t('setup.status.restarting') }}</p>
        </div>
          </div>
        </section>

        <div class="setup-actions">
          <div class="setup-actions__bar">
          <button
            v-if="currentStep > 0 && !installSuccess"
            @click="currentStep--"
            class="btn btn--secondary"
          >
            <Icon name="chevronLeft" size="sm" />
            {{ t('common.back') }}
          </button>
          <div v-else></div>

          <button
            v-if="currentStep < 3"
            @click="nextStep"
            :disabled="!canProceed"
            class="btn btn--primary"
          >
            {{ t('common.next') }}
            <Icon name="chevronRight" size="sm" />
          </button>

          <button
            v-else-if="!installSuccess"
            @click="performInstall"
            :disabled="installing"
            class="btn btn--primary"
          >
            {{ installing ? t('setup.status.installing') : t('setup.status.completeInstallation') }}
          </button>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import '@/components/public/public.css'
import '@/components/auth/auth.css'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import PublicTools from '@/components/public/PublicTools.vue'
import SiteBrand from '@/components/public/SiteBrand.vue'
import { ref, reactive, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { testDatabase, testRedis, install, type InstallRequest } from '@/api/setup'
import { buildGatewayUrl } from '@/api/client'
import Select from '@/components/common/Select.vue'
import Toggle from '@/components/common/Toggle.vue'
import Icon from '@/components/icons/Icon.vue'

const { t } = useI18n()

const steps = computed(() => [
  { id: 'database', title: t('setup.database.title') },
  { id: 'redis', title: t('setup.redis.title') },
  { id: 'admin', title: t('setup.admin.title') },
  { id: 'complete', title: t('setup.ready.title') }
])

const currentStep = ref(0)
const errorMessage = ref('')
const installSuccess = ref(false)

// Connection test states
const testingDb = ref(false)
const testingRedis = ref(false)
const dbConnected = ref(false)
const redisConnected = ref(false)
const installing = ref(false)
const confirmPassword = ref('')
const serviceReady = ref(false)

// Default server port
const getCurrentPort = (): number => {
  const port = window.location.port
  if (port) {
    return parseInt(port, 10)
  }

  return window.location.protocol === 'https:' ? 443 : 80
}

const formData = reactive<InstallRequest>({
  database: {
    host: 'localhost',
    port: 5432,
    user: 'postgres',
    password: '',
    dbname: 'xy2api',
    sslmode: 'disable'
  },
  redis: {
    host: 'localhost',
    port: 6379,
    username: '',
    password: '',
    db: 0,
    enable_tls: false
  },
  admin: {
    email: '',
    password: ''
  },
  server: {
    host: '0.0.0.0',
    port: getCurrentPort(), // Use current port from browser
    mode: 'release'
  }
})

const canProceed = computed(() => {
  switch (currentStep.value) {
    case 0:
      return dbConnected.value
    case 1:
      return redisConnected.value
    case 2:
      return (
        formData.admin.email &&
        formData.admin.password.length >= 8 &&
        formData.admin.password === confirmPassword.value
      )
    default:
      return true
  }
})

async function testDatabaseConnection() {
  testingDb.value = true
  errorMessage.value = ''
  dbConnected.value = false

  try {
    await testDatabase(formData.database)
    dbConnected.value = true
  } catch (error: unknown) {
    const err = error as { response?: { data?: { detail?: string; message?: string } }; message?: string }
    errorMessage.value =
      err.response?.data?.detail || err.response?.data?.message || err.message || 'Connection failed'
  } finally {
    testingDb.value = false
  }
}

async function testRedisConnection() {
  testingRedis.value = true
  errorMessage.value = ''
  redisConnected.value = false

  try {
    await testRedis(formData.redis)
    redisConnected.value = true
  } catch (error: unknown) {
    const err = error as { response?: { data?: { detail?: string; message?: string } }; message?: string }
    errorMessage.value =
      err.response?.data?.detail || err.response?.data?.message || err.message || 'Connection failed'
  } finally {
    testingRedis.value = false
  }
}

function nextStep() {
  if (canProceed.value) {
    errorMessage.value = ''
    currentStep.value++
  }
}

async function performInstall() {
  installing.value = true
  errorMessage.value = ''

  try {
    await install(formData)
    installSuccess.value = true
    // Start polling for service restart
    waitForServiceRestart()
  } catch (error: unknown) {
    const err = error as { response?: { data?: { detail?: string; message?: string } }; message?: string }
    errorMessage.value =
      err.response?.data?.detail || err.response?.data?.message || err.message || 'Installation failed'
  } finally {
    installing.value = false
  }
}

// Wait for service to restart and become available
async function waitForServiceRestart() {
  const maxAttempts = 60 // Increase to 60 attempts, ~60 seconds max
  const interval = 1000 // 1 second between attempts

  // Wait a moment for the service to start restarting
  await new Promise((resolve) => setTimeout(resolve, 3000))

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      // Use setup status endpoint as it tells us the real mode
      // Service might return 404 or connection refused while restarting
      const response = await fetch(buildGatewayUrl('/setup/status'), {
        method: 'GET',
        cache: 'no-store'
      })

      if (response.ok) {
        const data = await response.json()
        // If needs_setup is false, service has restarted in normal mode
        if (data.data && !data.data.needs_setup) {
          serviceReady.value = true
          // Redirect to login page after a short delay
          setTimeout(() => {
            window.location.href = '/login'
          }, 1500)
          return
        }
      }
    } catch {
      // Service not ready or network error during restart, continue polling
    }

    await new Promise((resolve) => setTimeout(resolve, interval))
  }

  // If we reach here, service didn't restart in time
  // Show a message to refresh manually
  errorMessage.value = t('setup.status.timeout')
}
</script>

<style scoped>
/* The install wizard: the settings page type in one column — a step bar, one sheet of paper per step, a sticky
   action bar at the bottom (the app's floating glass). */
.setup-main { flex: 1 0 auto; display: grid; justify-items: center; padding: 8px var(--pub-pad) 0; }
.setup-col { width: 100%; max-width: 720px; min-width: 0; }
.setup-title { margin: 0; font-family: var(--font-display); font-size: 28px; font-weight: var(--fw-strong); line-height: 1.35; letter-spacing: .02em; }
.setup-lede { margin: 6px 0 0; font-size: var(--fs-ui); line-height: 1.6; color: var(--ink-3); overflow-wrap: anywhere; }

.setup-steps { list-style: none; margin: 28px 0 20px; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.setup-step { position: relative; display: flex; align-items: center; gap: 10px; min-width: 0; padding-top: 12px; color: var(--ink-3); font-size: var(--fs-ui); }
.setup-step::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 2px; background: var(--line-strong); }
.setup-step.is-done::before { background: color-mix(in oklab, var(--accent) 55%, transparent); }
.setup-step.is-current::before { background: var(--accent); }
.setup-step.is-current, .setup-step.is-done { color: var(--ink-1); }
.setup-step__n { flex: none; display: inline-grid; place-items: center; min-width: 22px; font-family: var(--tp-code, var(--font-mono)); font-size: 11px; letter-spacing: .04em; color: inherit; }
.setup-step.is-current .setup-step__n { font-weight: var(--fw-strong); }
.setup-step__t { min-width: 0; font-weight: var(--fw-medium); overflow-wrap: anywhere; line-height: 1.4; }

.setup-paper__body { padding: 32px clamp(20px, 4vw, 40px) 36px; }
.setup-step-body { display: grid; gap: 20px; }
.setup-head { margin-bottom: 4px; }
.setup-h2 { margin: 0; font-family: var(--font-display); font-size: 18px; font-weight: var(--fw-strong); letter-spacing: .02em; line-height: 1.4; }
.setup-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 20px; }
.setup-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; position: relative; }
.setup-row::before, .setup-row::after { content: ""; position: absolute; left: 0; right: 0; height: 1px; background: var(--sp-fade-h, var(--line)); }
.setup-row::before { top: 0; }
.setup-row::after { bottom: 0; }
.setup-row__label { margin: 0; font-size: var(--fs-ui); font-weight: var(--fw-medium); color: var(--ink-1); }
.setup-row__hint { margin: 2px 0 0; font-size: var(--fs-small); color: var(--ink-3); }
.setup-test.btn { justify-self: start; min-height: 36px; gap: 8px; }
.setup-test__ok { color: var(--ok); }
.setup-kv { margin-top: 0; }
.setup-note { margin-top: 24px; }
.setup-done { position: relative; display: grid; gap: 6px; padding-top: 14px; }
.setup-done__busy { top: 0; }

.setup-actions { position: sticky; bottom: 0; z-index: 5; padding: 20px 0 24px; }
.setup-actions__bar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  height: var(--bar-h); padding: 0 8px; border-radius: var(--bar-radius);
  background: var(--glass-bg); box-shadow: var(--bar-shadow, var(--pop-shadow));
}
:root[data-fx~="liquid"]:not([data-transparency="reduce"]) .setup-actions__bar {
  background: color-mix(in oklab, var(--fx-tint, var(--surface-base)) 72%, transparent);
  -webkit-backdrop-filter: blur(18px) saturate(1.3); backdrop-filter: blur(18px) saturate(1.3);
  box-shadow: var(--fx-drop-stuck, var(--pop-shadow));
}
.setup-actions__bar .btn { min-height: 36px; gap: 6px; }

@media (max-width: 639px) {
  .setup-grid { grid-template-columns: 1fr; }
  .setup-steps { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  .setup-step { flex-direction: column; align-items: flex-start; gap: 2px; font-size: var(--fs-small); }
  .setup-title { font-size: 24px; }
}
</style>
