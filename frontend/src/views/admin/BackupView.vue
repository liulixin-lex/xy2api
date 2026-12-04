<template>
    <div class="set-flow">
      <!-- S3 Storage Config -->
      <SettingsSection :title="t('admin.backup.s3.title')">
        <template #actions>
          <button type="button" class="set-link" @click="showR2Guide = true">Cloudflare R2</button>
        </template>
        <!-- Saving needs this section's own settings as read: until then (or when the read failed) no form, only the
             state and a retry. -->
        <p v-if="sectionLoad.s3 !== 'ok'" class="set-note set-loadstate" :class="{ 'set-note--err': sectionLoad.s3 === 'error' }" :role="sectionLoad.s3 === 'error' ? 'alert' : undefined" data-testid="backup-s3-load">
          <span>{{ sectionLoad.s3 === 'error' ? sectionErrors.s3 : t('common.loading') }}</span>
          <button v-if="sectionLoad.s3 === 'error'" type="button" class="btn btn-secondary btn-sm" data-testid="backup-s3-load-retry" @click="loadS3Config()">{{ t('admin.insight.retry') }}</button>
        </p>
        <template v-else>
        <SettingsRow :label="t('admin.backup.s3.endpoint')" label-for="backup-s3-endpoint">
          <textarea id="backup-s3-endpoint" v-model="s3Form.endpoint" class="input set-autogrow font-mono" placeholder="https://<account_id>.r2.cloudflarestorage.com" rows="1" spellcheck="false" @keydown.enter.prevent></textarea>
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.s3.region')" label-for="backup-s3-region">
          <input id="backup-s3-region" v-model="s3Form.region" class="input w-48" placeholder="auto" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.s3.bucket')" label-for="backup-s3-bucket">
          <input id="backup-s3-bucket" v-model="s3Form.bucket" class="input" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.s3.prefix')" label-for="backup-s3-prefix">
          <input id="backup-s3-prefix" v-model="s3Form.prefix" class="input font-mono" placeholder="backups/" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.s3.accessKeyId')" label-for="backup-s3-key">
          <input id="backup-s3-key" v-model="s3Form.access_key_id" class="input font-mono" autocomplete="off" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.s3.secretAccessKey')" label-for="backup-s3-secret">
          <input id="backup-s3-secret" v-model="s3Form.secret_access_key" type="password" class="input font-mono" autocomplete="new-password" :placeholder="s3SecretConfigured ? t('admin.backup.s3.secretConfigured') : ''" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.s3.forcePathStyle')" control="switch">
          <UiSwitch v-model="s3Form.force_path_style" :aria-label="t('admin.backup.s3.forcePathStyle')" />
        </SettingsRow>
        </template>
        <template v-if="sectionLoad.s3 === 'ok'" #foot>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="testingS3" @click="testS3">
            {{ testingS3 ? t('common.loading') : t('admin.backup.s3.testConnection') }}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="savingS3" @click="saveS3Config">
            {{ savingS3 ? t('common.loading') : t('common.save') }}
          </button>
        </template>
      </SettingsSection>

      <!-- Async image object storage -->
      <SettingsSection :title="t('admin.backup.imageStorage.title')" :hint="t('admin.backup.imageStorage.description')">
        <!-- Saving needs this section's own settings as read: until then (or when the read failed) no form, only the
             state and a retry. -->
        <p v-if="sectionLoad.image !== 'ok'" class="set-note set-loadstate" :class="{ 'set-note--err': sectionLoad.image === 'error' }" :role="sectionLoad.image === 'error' ? 'alert' : undefined" data-testid="backup-image-load">
          <span>{{ sectionLoad.image === 'error' ? sectionErrors.image : t('common.loading') }}</span>
          <button v-if="sectionLoad.image === 'error'" type="button" class="btn btn-secondary btn-sm" data-testid="backup-image-load-retry" @click="loadImageStorageConfig()">{{ t('admin.insight.retry') }}</button>
        </p>
        <template v-else>
        <SettingsRow :label="t('admin.backup.imageStorage.enabled')" control="switch">
          <UiSwitch v-model="imageStorageForm.enabled" :aria-label="t('admin.backup.imageStorage.enabled')" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.imageStorage.reuseBackupS3')" control="switch">
          <UiSwitch v-model="imageStorageForm.reuse_backup_s3" :aria-label="t('admin.backup.imageStorage.reuseBackupS3')" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.imageStorage.bucket')" label-for="backup-image-bucket">
          <input id="backup-image-bucket" v-model="imageStorageForm.bucket" class="input" :placeholder="imageStorageForm.reuse_backup_s3 ? t('admin.backup.imageStorage.bucketInherited') : ''" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.imageStorage.prefix')" label-for="backup-image-prefix">
          <input id="backup-image-prefix" v-model="imageStorageForm.prefix" class="input font-mono" placeholder="images/" />
        </SettingsRow>
        <div v-if="!imageStorageForm.reuse_backup_s3" class="set-nest">
          <SettingsRow :label="t('admin.backup.s3.endpoint')" label-for="backup-image-endpoint">
            <textarea id="backup-image-endpoint" v-model="imageStorageForm.endpoint" class="input set-autogrow font-mono" placeholder="https://<account_id>.r2.cloudflarestorage.com" rows="1" spellcheck="false" @keydown.enter.prevent></textarea>
          </SettingsRow>
          <SettingsRow :label="t('admin.backup.s3.region')" label-for="backup-image-region">
            <input id="backup-image-region" v-model="imageStorageForm.region" class="input w-48" placeholder="auto" />
          </SettingsRow>
          <SettingsRow :label="t('admin.backup.s3.accessKeyId')" label-for="backup-image-key">
            <input id="backup-image-key" v-model="imageStorageForm.access_key_id" class="input font-mono" autocomplete="off" />
          </SettingsRow>
          <SettingsRow :label="t('admin.backup.s3.secretAccessKey')" label-for="backup-image-secret">
            <input id="backup-image-secret" v-model="imageStorageForm.secret_access_key" type="password" class="input font-mono" autocomplete="new-password" :placeholder="imageStorageSecretConfigured ? t('admin.backup.s3.secretConfigured') : ''" />
          </SettingsRow>
          <SettingsRow :label="t('admin.backup.s3.forcePathStyle')" control="switch">
            <UiSwitch v-model="imageStorageForm.force_path_style" :aria-label="t('admin.backup.s3.forcePathStyle')" />
          </SettingsRow>
        </div>
        <SettingsRow :label="t('admin.backup.imageStorage.publicBaseUrl')" label-for="backup-image-public">
          <textarea id="backup-image-public" v-model="imageStorageForm.public_base_url" class="input set-autogrow font-mono" :placeholder="t('admin.backup.imageStorage.publicBaseUrlPlaceholder')" rows="1" spellcheck="false" @keydown.enter.prevent></textarea>
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.imageStorage.presignExpiryHours')" label-for="backup-image-expiry">
          <input id="backup-image-expiry" v-model.number="imageStorageForm.presign_expiry_hours" type="number" min="1" class="input w-32" />
        </SettingsRow>
        </template>
        <template v-if="sectionLoad.image === 'ok'" #foot>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="testingImageStorage" @click="testImageStorage">
            {{ testingImageStorage ? t('common.loading') : t('admin.backup.s3.testConnection') }}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="savingImageStorage" @click="saveImageStorageConfig">
            {{ savingImageStorage ? t('common.loading') : t('common.save') }}
          </button>
        </template>
      </SettingsSection>

      <!-- Schedule Config -->
      <SettingsSection :title="t('admin.backup.schedule.title')" :hint="t('admin.backup.schedule.description')" data-testid="backup-schedule">
        <!-- Saving needs this section's own settings as read: until then (or when the read failed) no form, only the
             state and a retry. -->
        <p v-if="sectionLoad.schedule !== 'ok'" class="set-note set-loadstate" :class="{ 'set-note--err': sectionLoad.schedule === 'error' }" :role="sectionLoad.schedule === 'error' ? 'alert' : undefined" data-testid="backup-schedule-load">
          <span>{{ sectionLoad.schedule === 'error' ? sectionErrors.schedule : t('common.loading') }}</span>
          <button v-if="sectionLoad.schedule === 'error'" type="button" class="btn btn-secondary btn-sm" data-testid="backup-schedule-load-retry" @click="loadSchedule()">{{ t('admin.insight.retry') }}</button>
        </p>
        <template v-else>
        <SettingsRow :label="t('admin.backup.scope.label')" label-for="backup-scope" :hint="t('admin.backup.scope.saveHint')">
          <select id="backup-scope" v-model="scheduleForm.backup_scope" class="input set-select-native" aria-describedby="backup-scope-hint">
            <option value="database">{{ t('admin.backup.scope.database') }}</option>
            <option value="public">{{ t('admin.backup.scope.public') }}</option>
          </select>
          <p id="backup-scope-hint" class="set-meta">{{ t(scheduleForm.backup_scope === 'public' ? 'admin.backup.scope.publicHint' : 'admin.backup.scope.databaseHint') }}</p>
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.schedule.enabled')" control="switch">
          <UiSwitch v-model="scheduleForm.enabled" :aria-label="t('admin.backup.schedule.enabled')" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.schedule.cronExpr')" label-for="backup-cron" :hint="t('admin.backup.schedule.cronHint')">
          <input id="backup-cron" v-model="scheduleForm.cron_expr" class="input w-48 font-mono" placeholder="0 2 * * *" />
        </SettingsRow>
        <div class="set-sub">
          <h3 class="set-sub__title">{{ t('admin.backup.schedule.ordinaryRetention') }}<UiHint :text="t('admin.backup.schedule.ordinaryHint')" /></h3>
        </div>
        <SettingsRow :label="t('admin.backup.schedule.retainDays')" label-for="backup-retain-days" :hint="t('admin.backup.schedule.retainDaysHint')">
          <input id="backup-retain-days" v-model.number="scheduleForm.retain_days" data-testid="backup-retain-days" type="number" min="0" step="1" class="input w-32" />
        </SettingsRow>
        <SettingsRow :label="t('admin.backup.schedule.retainCount')" label-for="backup-retain-count" :hint="t('admin.backup.schedule.retainCountHint')">
          <input id="backup-retain-count" v-model.number="scheduleForm.retain_count" data-testid="backup-retain-count" type="number" min="0" step="1" class="input w-32" />
        </SettingsRow>
        <BackupArchiveSettings v-model="archiveForm" />
        <p v-if="scheduleValidationError" class="set-note set-note--err" role="alert">{{ scheduleValidationError }}</p>
        <SettingsRow :label="t('admin.backup.schedule.preview')">
          <p class="set-meta set-meta--strong" aria-live="polite">{{ retentionPreview }}</p>
        </SettingsRow>
        </template>
        <template v-if="sectionLoad.schedule === 'ok'" #foot>
          <button type="button" class="btn btn-secondary btn-sm" data-testid="backup-schedule-save" :disabled="savingSchedule || !!scheduleValidationError" @click="saveSchedule">
            {{ savingSchedule ? t('common.loading') : t('common.save') }}
          </button>
        </template>
      </SettingsSection>

      <!-- Backup Operations -->
      <SettingsSection :title="t('admin.backup.operations.title')" :hint="t('admin.backup.operations.description')">
        <template #actions>
          <label class="set-inline-field">
            <span>{{ t('admin.backup.operations.expireDays') }}</span>
            <input v-model.number="manualExpireDays" type="number" min="0" class="input w-20" />
          </label>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="loadingBackups" @click="loadBackups">
            {{ loadingBackups ? t('common.loading') : t('common.refresh') }}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="creatingBackup || !savedBackupScope" @click="createBackup">
            {{ creatingBackup ? t('admin.backup.operations.backing') : t('admin.backup.operations.createBackup') }}
          </button>
        </template>
        <p class="set-lead" data-testid="backup-saved-scope">
          {{ t('admin.backup.scope.active') }} {{ t(savedBackupScope ? `admin.backup.scope.${savedBackupScope}` : 'admin.backup.scope.unknown') }}
        </p>

        <div class="set-table-wrap">
          <!-- Round 18 (G1): one field a column — the file name, its scope and (when any backup is a monthly archive) the
               archive's dates apart; a failure's message opens from its state (状态 + 原因) instead of unfolding inside
               the name and making the row taller. Every column as wide as its content, the blank before the actions
               takes the rest (G2). -->
          <table class="set-table bk-tbl" data-testid="backup-records-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>{{ t('admin.backup.columns.status') }}</th>
                <th>{{ t('admin.backup.columns.fileName') }}</th>
                <th>{{ t('admin.backup.columns.scope') }}</th>
                <th v-if="hasArchive">{{ t('admin.backup.columns.archive') }}</th>
                <th class="is-num">{{ t('admin.backup.columns.size') }}</th>
                <th class="is-num">{{ t('admin.backup.columns.parts') }}</th>
                <th>{{ t('admin.backup.columns.expiresAt') }}</th>
                <th>{{ t('admin.backup.columns.triggeredBy') }}</th>
                <th>{{ t('admin.backup.columns.startedAt') }}</th>
                <th class="bk-fill" aria-hidden="true"></th>
                <th class="bk-act">{{ t('admin.backup.columns.actions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="record in backups" :key="record.id">
                <td class="set-table__mono">{{ record.id }}</td>
                <td>
                  <span class="bk-state">
                    <span class="set-state">
                      <StatusDot :tone="statusTone(record.status)" />
                      {{ record.status === 'running' && record.progress
                        ? t(`admin.backup.progress.${record.progress}`)
                        : t(`admin.backup.status.${record.status}`) }}
                    </span>
                    <HelpTooltip v-if="record.error_message" trigger="click" width-class="w-80">
                      <template #trigger>
                        <button type="button" class="bk-err" :aria-label="t('admin.backup.scope.failureDetails')" v-tip="t('admin.backup.scope.failureDetails')" data-testid="backup-record-error"><Icon name="exclamationCircle" size="sm" /></button>
                      </template>
                      <p class="bk-err__msg">{{ record.error_message }}</p>
                    </HelpTooltip>
                  </span>
                </td>
                <td><span class="bk-name"><BreakText :text="record.file_name" kind="slug" /></span></td>
                <td class="bk-scope" data-testid="backup-record-scope"><span class="bk-wrap bk-wrap--scope"><BreakText :text="t(record.backup_scope === 'public' ? 'admin.backup.scope.public' : 'admin.backup.scope.database')" kind="name" /></span></td>
                <td v-if="hasArchive" data-testid="backup-record-archive">
                  <span v-if="record.monthly_archive" class="bk-wrap bk-wrap--dates bk-archive">{{ record.monthly_archive.dates.join(' / ') }}</span>
                  <span v-else class="bk-dim">—</span>
                </td>
                <td class="is-num">{{ formatSize(record.size_bytes) }}</td>
                <td class="is-num">{{ record.parts?.length || (record.status === 'completed' ? 1 : '—') }}</td>
                <td>
                  <span v-if="record.monthly_archive" class="bk-wrap bk-wrap--keep">{{ record.monthly_archive.retain_count === 0 ? t('admin.backup.archive.forever') : t('admin.backup.archive.retainLatest', { count: record.monthly_archive.retain_count }) }}</span>
                  <span v-else-if="whenParts(record.expires_at)" class="bk-when"><span>{{ whenParts(record.expires_at)!.time }}</span><span class="bk-when__d">{{ whenParts(record.expires_at)!.date }}</span></span>
                  <template v-else>{{ record.expires_at || t('admin.backup.neverExpire') }}</template>
                </td>
                <td>
                  {{ record.triggered_by === 'scheduled' ? t('admin.backup.trigger.scheduled') : t('admin.backup.trigger.manual') }}
                </td>
                <td class="set-table__time">
                  <span v-if="whenParts(record.started_at)" class="bk-when"><span>{{ whenParts(record.started_at)!.time }}</span><span class="bk-when__d">{{ whenParts(record.started_at)!.date }}</span></span>
                  <template v-else>{{ record.started_at || '-' }}</template>
                </td>
                <td class="bk-fill" aria-hidden="true"></td>
                <td class="bk-act">
                  <!-- round 18: icon buttons (the label is their accessible name and tip), so the record fits its column of
                       the settings page; a restore in progress disables its button instead of swapping its text (G7) -->
                  <div class="set-inline-acts bk-ops">
                    <button
                      v-if="record.status === 'completed'"
                      type="button"
                      class="ld-op"
                      v-tip="t('admin.backup.actions.download')"
                      @click="downloadBackup(record.id)"
                    >
                      <Icon name="download" size="sm" /><span class="sr-only">{{ t('admin.backup.actions.download') }}</span>
                    </button>
                    <button
                      v-if="record.status === 'completed'"
                      type="button"
                      class="ld-op"
                      :disabled="restoringId === record.id"
                      :aria-busy="restoringId === record.id ? 'true' : undefined"
                      v-tip="restoringId === record.id ? t('common.loading') : t('admin.backup.actions.restore')"
                      @click="restoreBackup(record.id)"
                    >
                      <Icon name="upload" size="sm" /><span class="sr-only">{{ restoringId === record.id ? t('common.loading') : t('admin.backup.actions.restore') }}</span>
                    </button>
                    <button
                      v-if="record.status !== 'running'"
                      type="button"
                      class="ld-op bk-del"
                      v-tip="t('common.delete')"
                      @click="removeBackup(record.id)"
                    >
                      <Icon name="trash" size="sm" /><span class="sr-only">{{ t('common.delete') }}</span>
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="backups.length === 0">
                <td :colspan="hasArchive ? 12 : 11" class="set-table__empty">
                  {{ t('admin.backup.empty') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </SettingsSection>
    </div>

    <!-- Cloudflare R2 Setup Guide Modal -->
    <BaseDialog :show="showR2Guide" :title="t('admin.backup.r2Guide.title')" width="wide" close-on-click-outside @close="showR2Guide = false">
      <div class="set-desk set-dlg">
        <p class="mb-4 text-sm text-gray-500 dark:text-gray-400">{{ t('admin.backup.r2Guide.intro') }}</p>

        <!-- Step 1 -->
        <div class="mb-5">
          <h3 class="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-fg-primary">
            <span class="flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">1</span>
            {{ t('admin.backup.r2Guide.step1.title') }}
          </h3>
          <ol class="ml-8 list-decimal space-y-1 text-sm text-gray-600 dark:text-gray-300">
            <li>{{ t('admin.backup.r2Guide.step1.line1') }}</li>
            <li>{{ t('admin.backup.r2Guide.step1.line2') }}</li>
            <li>{{ t('admin.backup.r2Guide.step1.line3') }}</li>
          </ol>
        </div>

        <!-- Step 2 -->
        <div class="mb-5">
          <h3 class="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-fg-primary">
            <span class="flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">2</span>
            {{ t('admin.backup.r2Guide.step2.title') }}
          </h3>
          <ol class="ml-8 list-decimal space-y-1 text-sm text-gray-600 dark:text-gray-300">
            <li>{{ t('admin.backup.r2Guide.step2.line1') }}</li>
            <li>{{ t('admin.backup.r2Guide.step2.line2') }}</li>
            <li>{{ t('admin.backup.r2Guide.step2.line3') }}</li>
            <li>{{ t('admin.backup.r2Guide.step2.line4') }}</li>
          </ol>
          <div class="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
            {{ t('admin.backup.r2Guide.step2.warning') }}
          </div>
        </div>

        <!-- Step 3 -->
        <div class="mb-5">
          <h3 class="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-fg-primary">
            <span class="flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">3</span>
            {{ t('admin.backup.r2Guide.step3.title') }}
          </h3>
          <p class="ml-8 text-sm text-gray-600 dark:text-gray-300">{{ t('admin.backup.r2Guide.step3.desc') }}</p>
          <code class="ml-8 mt-1 block rounded bg-gray-100 px-3 py-2 text-xs text-gray-800 dark:bg-dark-700 dark:text-gray-200">https://&lt;{{ t('admin.backup.r2Guide.step3.accountId') }}&gt;.r2.cloudflarestorage.com</code>
        </div>

        <!-- Step 4: Fill form -->
        <div class="mb-5">
          <h3 class="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-fg-primary">
            <span class="flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">4</span>
            {{ t('admin.backup.r2Guide.step4.title') }}
          </h3>
          <div class="ml-8 overflow-hidden rounded-lg border border-gray-200 dark:border-dark-600">
            <table class="w-full text-sm">
              <tbody>
                <tr v-for="(row, i) in r2ConfigRows" :key="i" class="border-b border-gray-100 dark:border-dark-700 last:border-0">
                  <td class="whitespace-nowrap bg-gray-50 px-3 py-2 font-medium text-gray-700 dark:bg-dark-700 dark:text-gray-300">{{ row.field }}</td>
                  <td class="px-3 py-2 text-gray-600 dark:text-gray-400"><code class="text-xs">{{ row.value }}</code></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Free tier note -->
        <div class="rounded-lg bg-green-50 p-3 text-xs text-green-700 dark:bg-green-900/20 dark:text-green-300">
          {{ t('admin.backup.r2Guide.freeTier') }}
        </div>
      </div>
      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" @click="showR2Guide = false">{{ t('common.close') }}</button>
      </template>
    </BaseDialog>
    <!-- 分卷下载链接 -->
    <BaseDialog :show="downloadPartsModalOpen" :title="t('admin.backup.actions.downloadParts')" close-on-click-outside @close="closeDownloadParts">
      <div class="set-desk set-dlg">
        <p class="mb-4 text-sm text-gray-500 dark:text-gray-400">{{ t('admin.backup.actions.downloadPartsHint') }}</p>
        <div class="space-y-2">
          <div
            v-for="part in downloadParts"
            :key="part.index"
            class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 dark:border-dark-600"
          >
            <span class="text-sm text-gray-700 dark:text-gray-300">
              {{ t('admin.backup.actions.partLabel', { index: part.index }) }}
              <span class="ml-2 text-xs text-gray-500 dark:text-gray-400">{{ formatSize(part.size_bytes) }}</span>
            </span>
            <a :href="part.url" class="btn btn-secondary btn-xs" rel="noopener">
              {{ t('admin.backup.actions.download') }}
            </a>
          </div>
        </div>
      </div>
      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" @click="closeDownloadParts">{{ t('common.close') }}</button>
      </template>
    </BaseDialog>
    <TotpStepUpDialog :controller="backupStepUp" />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api'
import { useAppStore } from '@/stores'
import type {
  BackupS3Config,
  BackupScope,
  BackupScheduleConfig,
  BackupMonthlyArchiveConfig,
  BackupRecord,
  BackupDownloadPart,
  ImageStorageConfig,
} from '@/api/admin/backup'
import { useStepUp, isStepUpBlocked, isStepUpCancelled, stepUpBlockReason } from '@/composables/useStepUp'
import TotpStepUpDialog from '@/components/auth/TotpStepUpDialog.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import BackupArchiveSettings from '@/components/admin/BackupArchiveSettings.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import UiHint from '@/components/ui/UiHint.vue'
import HelpTooltip from '@/components/common/HelpTooltip.vue'
import BreakText from '@/components/common/BreakText.vue'
import Icon from '@/components/icons/Icon.vue'
import { vTip } from '@/utils/tip'
import '@/components/desk/list/listDesk.css'

const { t } = useI18n()
const appStore = useAppStore()
const backupStepUp = useStepUp()

// 敏感操作被 2FA 门控拦截时的统一提示。
function reportStepUpBlocked(error: unknown): boolean {
  if (!isStepUpBlocked(error)) return false
  appStore.showError(
    stepUpBlockReason(error) === 'STEP_UP_ADMIN_API_KEY_FORBIDDEN'
      ? t('stepUp.adminApiKeyForbidden')
      : t('stepUp.notEnabled')
  )
  return true
}

/**
 * Each writable section's read, kept apart: a section saves only once its own settings were read (a failed read never
 * leaves the defaults to be saved), and another section's success never hides its failure. A failed re-read after a
 * save keeps the form (its base is what was just saved).
 */
type SectionKey = 's3' | 'image' | 'schedule'
const sectionLoad = reactive<Record<SectionKey, 'loading' | 'ok' | 'error'>>({ s3: 'loading', image: 'loading', schedule: 'loading' })
const sectionErrors = reactive<Record<SectionKey, string>>({ s3: '', image: '', schedule: '' })
async function readSection(key: SectionKey, read: () => Promise<void>) {
  if (sectionLoad[key] !== 'ok') sectionLoad[key] = 'loading'
  try {
    await read()
    sectionLoad[key] = 'ok'
    sectionErrors[key] = ''
  } catch (error) {
    const message = (error as { message?: string })?.message || t('errors.networkError')
    if (sectionLoad[key] === 'ok') {
      appStore.showError(message)
      return
    }
    sectionLoad[key] = 'error'
    sectionErrors[key] = message
  }
}

// S3 config
const s3Form = ref<BackupS3Config>({
  endpoint: '',
  region: 'auto',
  bucket: '',
  access_key_id: '',
  secret_access_key: '',
  prefix: 'backups/',
  force_path_style: false,
})
const s3SecretConfigured = ref(false)
const savingS3 = ref(false)
const testingS3 = ref(false)

// Async image object storage. Shares the S3 client with backups, so the default is
// to reuse the credentials configured above and only differ by prefix.
const imageStorageForm = ref<ImageStorageConfig>({
  enabled: false,
  reuse_backup_s3: true,
  bucket: '',
  prefix: 'images/',
  public_base_url: '',
  presign_expiry_hours: 24,
  max_download_bytes: 33554432,
  endpoint: '',
  region: 'auto',
  access_key_id: '',
  secret_access_key: '',
  force_path_style: false,
})
const imageStorageSecretConfigured = ref(false)
const savingImageStorage = ref(false)
const testingImageStorage = ref(false)

// Schedule config
const savedBackupScope = ref<BackupScope | null>(null)
const scheduleForm = ref<BackupScheduleConfig>({
  backup_scope: 'database',
  enabled: false,
  cron_expr: '0 2 * * *',
  retain_days: 14,
  retain_count: 10,
})
const savingSchedule = ref(false)
const archiveForm = ref<BackupMonthlyArchiveConfig>({ enabled: false, days: [1], include_month_end: false, retain_count: 0 })
// Disabling hides the archive parameters, so a save while disabled keeps the
// persisted parameters and only turns the rule off.
const savedArchive = ref<BackupMonthlyArchiveConfig>(cloneArchive(archiveForm.value))
const archivePayload = computed<BackupMonthlyArchiveConfig>(() =>
  archiveForm.value.enabled ? cloneArchive(archiveForm.value) : { ...cloneArchive(savedArchive.value), enabled: false },
)
function cloneArchive(config: BackupMonthlyArchiveConfig): BackupMonthlyArchiveConfig {
  return { ...config, days: [...config.days] }
}
const scheduleValidationError = computed(() => {
  const counts = [scheduleForm.value.retain_days, scheduleForm.value.retain_count]
  if (archiveForm.value.enabled) counts.push(archiveForm.value.retain_count)
  if (!counts.every(value => Number.isSafeInteger(value) && value >= 0)) {
    return t('admin.backup.archive.invalidRetention')
  }
  if (archiveForm.value.enabled && !archiveForm.value.days.length && !archiveForm.value.include_month_end) {
    return t('admin.backup.archive.selectDates')
  }
  return ''
})
const retentionPreview = computed(() => {
  if (scheduleValidationError.value) return scheduleValidationError.value
  const { retain_days: days, retain_count: count } = scheduleForm.value
  const ordinary = days > 0 && count > 0
    ? t('admin.backup.schedule.previewBoth', { days, count })
    : days > 0 ? t('admin.backup.schedule.previewDays', { days })
      : count > 0 ? t('admin.backup.schedule.previewCount', { count }) : t('admin.backup.schedule.previewUnlimited')
  if (!archiveForm.value.enabled) return ordinary
  const dates = [
    ...[...archiveForm.value.days].sort((a, b) => a - b).map(day => t('admin.backup.archive.day', { day })),
    ...(archiveForm.value.include_month_end ? [t('admin.backup.archive.monthEnd')] : []),
  ].join(', ')
  const retention = archiveForm.value.retain_count === 0 ? t('admin.backup.archive.forever') : t('admin.backup.archive.retainLatest', { count: archiveForm.value.retain_count })
  return `${ordinary} ${t('admin.backup.archive.preview', { dates, retention })}`
})

// Backups
const backups = ref<BackupRecord[]>([])
/** A monthly-archive column only when some backup is one (round 18: the archive's dates are not the file name's). */
const hasArchive = computed(() => backups.value.some((record) => !!record.monthly_archive))
const loadingBackups = ref(false)
const creatingBackup = ref(false)
const restoringId = ref('')
const manualExpireDays = ref(14)
const downloadParts = ref<BackupDownloadPart[]>([])
const downloadPartsModalOpen = ref(false)

// Polling
const pollingTimer = ref<ReturnType<typeof setInterval> | null>(null)
const restoringPollingTimer = ref<ReturnType<typeof setInterval> | null>(null)
const MAX_POLL_COUNT = 900
let disposed = false

function updateRecordInList(updated: BackupRecord) {
  const idx = backups.value.findIndex(r => r.id === updated.id)
  if (idx >= 0) {
    backups.value[idx] = updated
  }
}

function startPolling(backupId: string) {
  if (disposed) return
  stopPolling()
  let count = 0
  pollingTimer.value = setInterval(async () => {
    if (count++ >= MAX_POLL_COUNT) {
      stopPolling()
      creatingBackup.value = false
      appStore.showWarning(t('admin.backup.operations.backupRunning'))
      return
    }
    try {
      const record = await adminAPI.backup.getBackup(backupId)
      updateRecordInList(record)
      if (record.status === 'completed' || record.status === 'failed') {
        stopPolling()
        creatingBackup.value = false
        if (record.status === 'completed') {
          appStore.showSuccess(t('admin.backup.operations.backupCreated'))
        } else {
          appStore.showError(record.error_message || t('admin.backup.operations.backupFailed'))
        }
        await loadBackups()
      }
    } catch {
      // 轮询失败时不中断
    }
  }, 2000)
}

function stopPolling() {
  if (pollingTimer.value) {
    clearInterval(pollingTimer.value)
    pollingTimer.value = null
  }
}

function startRestorePolling(backupId: string) {
  if (disposed) return
  stopRestorePolling()
  let count = 0
  restoringPollingTimer.value = setInterval(async () => {
    if (count++ >= MAX_POLL_COUNT) {
      stopRestorePolling()
      restoringId.value = ''
      appStore.showWarning(t('admin.backup.operations.restoreRunning'))
      return
    }
    try {
      const record = await adminAPI.backup.getBackup(backupId)
      updateRecordInList(record)
      if (record.restore_status === 'completed' || record.restore_status === 'failed') {
        stopRestorePolling()
        restoringId.value = ''
        if (record.restore_status === 'completed') {
          appStore.showSuccess(t('admin.backup.actions.restoreSuccess'))
        } else {
          appStore.showError(record.restore_error || t('admin.backup.operations.restoreFailed'))
        }
        await loadBackups()
      }
    } catch {
      // 轮询失败时不中断
    }
  }, 2000)
}

function stopRestorePolling() {
  if (restoringPollingTimer.value) {
    clearInterval(restoringPollingTimer.value)
    restoringPollingTimer.value = null
  }
}

function handleVisibilityChange() {
  if (document.hidden) {
    stopPolling()
    stopRestorePolling()
  } else {
    // 标签页恢复时刷新列表，检查是否仍有活跃操作
    loadBackups().then(() => {
      const running = backups.value.find(r => r.status === 'running')
      if (running) {
        creatingBackup.value = true
        startPolling(running.id)
      }
      const restoring = backups.value.find(r => r.restore_status === 'running')
      if (restoring) {
        restoringId.value = restoring.id
        startRestorePolling(restoring.id)
      }
    })
  }
}

// R2 guide
const showR2Guide = ref(false)
const r2ConfigRows = computed(() => [
  { field: t('admin.backup.s3.endpoint'), value: 'https://<account_id>.r2.cloudflarestorage.com' },
  { field: t('admin.backup.s3.region'), value: 'auto' },
  { field: t('admin.backup.s3.bucket'), value: t('admin.backup.r2Guide.step4.bucketValue') },
  { field: t('admin.backup.s3.prefix'), value: 'backups/' },
  { field: 'Access Key ID', value: t('admin.backup.r2Guide.step4.fromStep2') },
  { field: 'Secret Access Key', value: t('admin.backup.r2Guide.step4.fromStep2') },
  { field: t('admin.backup.s3.forcePathStyle'), value: t('admin.backup.r2Guide.step4.unchecked') },
])

function loadS3Config() {
  return readSection('s3', async () => {
    const cfg = await adminAPI.backup.getS3Config()
    s3Form.value = {
      endpoint: cfg.endpoint || '',
      region: cfg.region || 'auto',
      bucket: cfg.bucket || '',
      access_key_id: cfg.access_key_id || '',
      secret_access_key: '',
      prefix: cfg.prefix || 'backups/',
      force_path_style: cfg.force_path_style,
    }
    s3SecretConfigured.value = Boolean(cfg.access_key_id)
  })
}

async function saveS3Config() {
  if (sectionLoad.s3 !== 'ok') return
  savingS3.value = true
  try {
    await backupStepUp.run(() => adminAPI.backup.updateS3Config(s3Form.value))
    appStore.showSuccess(t('admin.backup.s3.saved'))
    await loadS3Config()
  } catch (error) {
    if (isStepUpCancelled(error)) {
      savingS3.value = false
      return
    }
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  } finally {
    savingS3.value = false
  }
}

function loadImageStorageConfig() {
  return readSection('image', async () => {
    const { config, secret_configured } = await adminAPI.backup.getImageStorageConfig()
    imageStorageForm.value = {
      ...config,
      prefix: config.prefix || 'images/',
      region: config.region || 'auto',
      secret_access_key: '',
    }
    imageStorageSecretConfigured.value = secret_configured
  })
}

async function saveImageStorageConfig() {
  if (sectionLoad.image !== 'ok') return
  savingImageStorage.value = true
  try {
    await backupStepUp.run(() => adminAPI.backup.updateImageStorageConfig(imageStorageForm.value))
    appStore.showSuccess(t('admin.backup.imageStorage.saved'))
    await loadImageStorageConfig()
  } catch (error) {
    if (isStepUpCancelled(error)) {
      savingImageStorage.value = false
      return
    }
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  } finally {
    savingImageStorage.value = false
  }
}

async function testImageStorage() {
  testingImageStorage.value = true
  try {
    const result = await adminAPI.backup.testImageStorageConnection(imageStorageForm.value)
    if (result.ok) {
      appStore.showSuccess(result.message || t('admin.backup.s3.testSuccess'))
    } else {
      appStore.showError(result.message || t('admin.backup.s3.testFailed'))
    }
  } catch (error) {
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  } finally {
    testingImageStorage.value = false
  }
}

async function testS3() {
  testingS3.value = true
  try {
    const result = await adminAPI.backup.testS3Connection(s3Form.value)
    if (result.ok) {
      appStore.showSuccess(result.message || t('admin.backup.s3.testSuccess'))
    } else {
      appStore.showError(result.message || t('admin.backup.s3.testFailed'))
    }
  } catch (error) {
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  } finally {
    testingS3.value = false
  }
}

function loadSchedule() {
  return readSection('schedule', async () => {
    const cfg = await adminAPI.backup.getSchedule()
    const scope = cfg.backup_scope || 'database'
    if (scope !== 'database' && scope !== 'public') throw new Error(t('admin.backup.scope.unsupported'))
    savedBackupScope.value = scope
    scheduleForm.value = {
      backup_scope: scope,
      enabled: cfg.enabled,
      cron_expr: cfg.cron_expr || '0 2 * * *',
      retain_days: cfg.retain_days ?? 14,
      retain_count: cfg.retain_count ?? 10,
    }
    archiveForm.value = {
      enabled: cfg.monthly_archive?.enabled ?? false,
      days: cfg.monthly_archive?.days ?? [1],
      include_month_end: cfg.monthly_archive?.include_month_end ?? false,
      retain_count: cfg.monthly_archive?.retain_count ?? 0,
    }
    savedArchive.value = cloneArchive(archiveForm.value)
  })
}

async function saveSchedule() {
  if (sectionLoad.schedule !== 'ok' || scheduleValidationError.value) return
  savingSchedule.value = true
  try {
    const archive = archivePayload.value
    const saved = await adminAPI.backup.updateSchedule({ ...scheduleForm.value, monthly_archive: archive })
    const returnedScope = saved.backup_scope || 'database'
    if (returnedScope !== scheduleForm.value.backup_scope) throw new Error(t('admin.backup.scope.unsupported'))
    savedBackupScope.value = returnedScope
    savedArchive.value = cloneArchive(archive)
    appStore.showSuccess(t('admin.backup.schedule.saved'))
  } catch (error) {
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  } finally {
    savingSchedule.value = false
  }
}

async function loadBackups() {
  loadingBackups.value = true
  try {
    const result = await adminAPI.backup.listBackups()
    backups.value = result.items || []
  } catch (error) {
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  } finally {
    loadingBackups.value = false
  }
}

async function createBackup() {
  creatingBackup.value = true
  try {
    const record = await backupStepUp.run(() => adminAPI.backup.createBackup({ expire_days: manualExpireDays.value }))
    // 插入到列表顶部
    backups.value.unshift(record)
    startPolling(record.id)
  } catch (error: any) {
    if (isStepUpCancelled(error)) {
      creatingBackup.value = false
      return
    }
    if (reportStepUpBlocked(error)) {
      creatingBackup.value = false
      return
    }
    if (error?.response?.status === 409) {
      appStore.showWarning(t('admin.backup.operations.alreadyInProgress'))
    } else {
      appStore.showError(error?.message || t('errors.networkError'))
    }
    creatingBackup.value = false
  }
}

async function downloadBackup(id: string) {
  try {
    const result = await backupStepUp.run(() => adminAPI.backup.getDownloadURL(id))
    if (result.parts && result.parts.length > 0) {
      downloadParts.value = result.parts
      downloadPartsModalOpen.value = true
      return
    }
    if (!result.url) {
      throw new Error(t('admin.backup.actions.downloadFailed'))
    }
    // 预签名 URL 带 attachment disposition，同页 anchor 导航直接触发下载；
    // 不用 window.open：step-up 弹窗 await 会耗尽瞬态用户激活，新标签页会被浏览器拦截。
    const link = document.createElement('a')
    link.href = result.url
    link.rel = 'noopener'
    link.click()
  } catch (error) {
    if (isStepUpCancelled(error)) return
    if (reportStepUpBlocked(error)) return
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  }
}

function closeDownloadParts() {
  downloadPartsModalOpen.value = false
  downloadParts.value = []
}

async function restoreBackup(id: string) {
  const scope = backups.value.find(record => record.id === id)?.backup_scope
  if (!window.confirm(t(scope === 'public' ? 'admin.backup.scope.restorePublicConfirm' : 'admin.backup.actions.restoreConfirm'))) return
  const password = window.prompt(t('admin.backup.actions.restorePasswordPrompt'))
  if (!password) return
  restoringId.value = id
  try {
    const record = await backupStepUp.run(() => adminAPI.backup.restoreBackup(id, password))
    updateRecordInList(record)
    startRestorePolling(id)
  } catch (error: any) {
    restoringId.value = ''
    if (isStepUpCancelled(error)) return
    if (reportStepUpBlocked(error)) return
    // apiClient 拦截器把 HTTP 错误归一化为顶层 { status } 平面对象（无 response 字段）
    if (error?.status === 409 || error?.response?.status === 409) {
      appStore.showWarning(t('admin.backup.operations.restoreRunning'))
    } else {
      appStore.showError(error?.message || t('errors.networkError'))
    }
  }
}

async function removeBackup(id: string) {
  const archived = !!backups.value.find(record => record.id === id)?.monthly_archive
  if (!window.confirm(t(archived ? 'admin.backup.archive.deleteConfirm' : 'admin.backup.actions.deleteConfirm'))) return
  try {
    await adminAPI.backup.deleteBackup(id, archived)
    appStore.showSuccess(t('admin.backup.actions.deleted'))
    await loadBackups()
  } catch (error) {
    appStore.showError((error as { message?: string })?.message || t('errors.networkError'))
  }
}

function statusTone(status: string): StatusDotTone {
  switch (status) {
    case 'completed':
      return 'ok'
    case 'running':
      return 'info'
    case 'failed':
      return 'error'
    default:
      return 'off'
  }
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '-'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** A time over its date (round 18: the list's two-line time, so the record fits its column of the settings page). */
function whenParts(value?: string | null): { time: string; date: string } | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return {
    time: date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    date: date.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })
  }
}

onMounted(async () => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  await Promise.all([loadS3Config(), loadImageStorageConfig(), loadSchedule(), loadBackups()])

  // 如果有正在 running 的备份，恢复轮询
  const runningBackup = backups.value.find(r => r.status === 'running')
  if (runningBackup) {
    creatingBackup.value = true
    startPolling(runningBackup.id)
  }
  const restoringBackup = backups.value.find(r => r.restore_status === 'running')
  if (restoringBackup) {
    restoringId.value = restoringBackup.id
    startRestorePolling(restoringBackup.id)
  }
})

onBeforeUnmount(() => {
  disposed = true
  stopPolling()
  stopRestorePolling()
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})

// Hand-built modals are layers of the overlay stack (design spec 0.2): drawn in opening order, the page inert
// below, focus and Tab inside, Escape closes the top one, focus goes back when it closes.
</script>

<style scoped>
/* Round 18 (G2): the records' columns as wide as their content (one line each, at most two: a time over its date, a file
   name inside 170px after '-', '_' or '.', a scope before its bracket, archive dates after their '/'), the blank before
   the actions takes the rest; a failure's message opens from the icon after its state. */
.bk-tbl :is(th, td) {
  padding-right: 8px;
  padding-left: 8px;
  white-space: nowrap;
}
.bk-tbl :is(th, td):first-child {
  padding-left: 0;
}
.bk-tbl :is(th, td):last-child {
  padding-right: 6px; /* the icon buttons' hit area stays inside the box */
}
.bk-ops {
  gap: 2px;
}
.bk-del:hover {
  color: var(--err-ink);
}
.bk-tbl .bk-fill {
  width: 100%;
  padding: 0;
}
.bk-tbl .bk-act {
  text-align: right;
}
.bk-tbl .bk-act .set-inline-acts {
  justify-content: flex-end;
  flex-wrap: nowrap;
}
.bk-name {
  display: block;
  width: max-content;
  max-width: 170px;
  white-space: normal;
  overflow-wrap: normal;
}
.bk-state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.bk-err {
  all: unset;
  display: inline-flex;
  cursor: pointer;
  color: var(--err-ink);
}
.bk-wrap {
  display: block;
  width: max-content;
  white-space: normal;
  overflow-wrap: normal;
}
.bk-wrap--scope {
  max-width: 120px;
}
.bk-wrap--dates {
  max-width: 96px;
}
.bk-wrap--keep {
  max-width: 80px;
  word-break: keep-all;
}
.bk-when {
  display: flex;
  flex-direction: column;
  font-variant-numeric: tabular-nums;
}
.bk-when__d {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.bk-err:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: 2px;
}
.bk-err__msg {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.bk-scope,
.bk-archive {
  color: var(--ink-2);
}
.bk-dim {
  color: var(--ink-4);
}
/* A section not read yet, or whose read failed: its state and the retry on one line. */
.set-loadstate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  margin: 0;
}
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.2s ease;
}
.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}
</style>
