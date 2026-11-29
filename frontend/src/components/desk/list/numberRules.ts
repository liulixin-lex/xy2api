type Translate = (key: string, params?: Record<string, unknown>) => string

/** A number field's rules, the same ones its input declares (min, max, step). */
export interface NumberRules {
  min?: number
  max?: number
  /** Steps count from min (or 0), as the browser counts them; 1 means whole numbers, 0.01 cents */
  step?: number
  /** An empty field passes (it means "none"); otherwise it is asked for */
  optional?: boolean
}

const decimalsOf = (step: number) => {
  const text = String(step)
  return text.includes('.') ? text.split('.')[1].length : 0
}

/**
 * A number field against its input's declared rules, before the form is sent. The forms are `novalidate` (their checks
 * speak in place, useFormIssues), so this stands in for the browser's own constraint check: a value below min or above
 * max, or off the step grid (a fraction where whole numbers are meant, a third decimal on an amount), never reaches
 * the request. Steps are counted in whole units of the step, so cents are checked exactly. Returns the message, or ''.
 */
export function numberIssue(value: unknown, rules: NumberRules, t: Translate): string {
  if (value === '' || value === null || value === undefined) return rules.optional ? '' : t('admin.listDesk.number.required')
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return t('admin.listDesk.number.required')
  if (rules.min !== undefined && n < rules.min) return t('admin.listDesk.number.min', { min: rules.min })
  if (rules.max !== undefined && n > rules.max) return t('admin.listDesk.number.max', { max: rules.max })
  if (rules.step) {
    const units = (n - (rules.min ?? 0)) / rules.step
    if (Math.abs(units - Math.round(units)) > 1e-7) {
      if (rules.step === 1) return t('admin.listDesk.number.integer')
      const decimals = decimalsOf(rules.step)
      if (decimals > 0 && Number((10 ** -decimals).toFixed(decimals)) === rules.step) return t('admin.listDesk.number.decimals', { n: decimals })
      return t('admin.listDesk.number.step', { step: rules.step })
    }
  }
  return ''
}
