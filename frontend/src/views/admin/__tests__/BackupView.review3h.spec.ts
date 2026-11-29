import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import BackupView from '../BackupView.vue'

const {
  updateS3Config,
  updateImageStorageConfig,
  getS3Config,
  getImageStorageConfig,
  getSchedule,
  updateSchedule,
  deleteBackup,
  listBackups,
  getDownloadURL,
} = vi.hoisted(() => ({
  updateS3Config: vi.fn(),
  updateImageStorageConfig: vi.fn(),
  getS3Config: vi.fn(),
  getImageStorageConfig: vi.fn(),
  getSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteBackup: vi.fn(),
  listBackups: vi.fn(),
  getDownloadURL: vi.fn(),
}))

vi.mock('@/api', () => ({
  adminAPI: {
    backup: {
      getS3Config,
      updateS3Config,
      testS3Connection: vi.fn(),
      getImageStorageConfig,
      updateImageStorageConfig,
      testImageStorageConnection: vi.fn(),
      getSchedule,
      updateSchedule,
      createBackup: vi.fn(),
      listBackups,
      getBackup: vi.fn(),
      deleteBackup,
      getDownloadURL,
      restoreBackup: vi.fn(),
    },
  },
}))

vi.mock('@/stores', () => ({
  useAppStore: () => ({
    showError: vi.fn(),
    showSuccess: vi.fn(),
    showWarning: vi.fn(),
  }),
}))

vi.mock('@/composables/useStepUp', () => ({
  useStepUp: () => ({ run: (fn: () => unknown) => fn() }),
  isStepUpBlocked: () => false,
  isStepUpCancelled: () => false,
  stepUpBlockReason: () => '',
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params?.index !== undefined ? `${key}:${params.index}` : params?.day !== undefined ? `${key}:${params.day}` : key,
  }),
}))

enableAutoUnmount(afterEach)

const schedule = () => ({ backup_scope: 'public', enabled: true, cron_expr: '0 3 * * *', retain_days: 30, retain_count: 5, monthly_archive: { enabled: true, days: [1], include_month_end: false, retain_count: 6 } })
const s3 = () => ({ endpoint: 'https://s3.example.test', region: 'auto', bucket: 'b', access_key_id: 'AK', prefix: 'backups/', force_path_style: false })
const image = () => ({ config: { enabled: true, reuse_backup_s3: true, bucket: '', prefix: 'images/', public_base_url: '', presign_expiry_hours: 24, max_download_bytes: 1, endpoint: '', region: 'auto', access_key_id: '', force_path_style: false }, secret_configured: false })
const mountView = () => mount(BackupView, { global: { stubs: { TotpStepUpDialog: true } } })
const saveButtons = (w: ReturnType<typeof mountView>) => w.findAll('button').filter((b) => b.text() === 'common.save')

describe('backup settings reads (3H review fixes)', () => {
  beforeEach(() => {
    for (const fn of [updateS3Config, updateImageStorageConfig, getS3Config, getImageStorageConfig, getSchedule, updateSchedule, listBackups]) fn.mockReset()
    getS3Config.mockResolvedValue(s3())
    getImageStorageConfig.mockResolvedValue(image())
    getSchedule.mockResolvedValue(schedule())
    listBackups.mockResolvedValue({ items: [] })
    updateSchedule.mockImplementation(async (payload: unknown) => payload)
    updateS3Config.mockResolvedValue({})
    updateImageStorageConfig.mockResolvedValue({})
  })

  it('3H-1 #5 a section whose read failed offers no save of its defaults, only the error and a retry', async () => {
    getSchedule.mockRejectedValueOnce(new Error('schedule down'))
    getS3Config.mockRejectedValueOnce(new Error('s3 down'))
    const w = mountView()
    await flushPromises()
    // Every save on the page is pressed: only the section that did read (image storage) may write.
    for (const button of saveButtons(w)) await button.trigger('click')
    await flushPromises()
    expect(updateSchedule).not.toHaveBeenCalled()
    expect(updateS3Config).not.toHaveBeenCalled()
    expect(updateImageStorageConfig).toHaveBeenCalledTimes(1)
    expect(w.get('[data-testid="backup-schedule-load"]').text()).toContain('schedule down')
    expect(w.get('[data-testid="backup-s3-load"]').text()).toContain('s3 down')
    expect(w.find('[data-testid="backup-schedule-save"]').exists()).toBe(false)
    expect(w.find('#backup-retain-days').exists()).toBe(false)
  })

  it('3H-1 #5 the retry reads the section again and then saves what was read', async () => {
    getSchedule.mockRejectedValueOnce(new Error('schedule down'))
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="backup-schedule-load-retry"]').trigger('click')
    await flushPromises()
    expect(getSchedule).toHaveBeenCalledTimes(2)
    await w.get('[data-testid="backup-schedule-save"]').trigger('click')
    await flushPromises()
    expect(updateSchedule).toHaveBeenCalledTimes(1)
    expect(updateSchedule.mock.calls[0][0]).toMatchObject({ backup_scope: 'public', enabled: true, retain_days: 30, retain_count: 5, monthly_archive: { enabled: true, retain_count: 6 } })
  })
})
