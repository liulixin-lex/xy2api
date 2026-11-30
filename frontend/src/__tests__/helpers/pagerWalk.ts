/**
 * Review 11, G3 #1: lists whose API caps the page size below the site's largest size. A helper to drive the real pager
 * and its real select as a person would: take the largest size offered, then "next" until it stops, reading the rows
 * each page shows.
 */
import { flushPromises } from '@vue/test-utils'

type AppWindow = Window & { __APP_CONFIG__?: Record<string, unknown> }

/** The site's page sizes: the largest (1000, the most a site can set) beyond every list's own cap. */
export const SITE_PAGE_SIZES = [20, 100, 1000]

export function offerSitePageSizes(options: number[] = SITE_PAGE_SIZES): void {
  ;(window as AppWindow).__APP_CONFIG__ = { table_page_size_options: options, table_default_page_size: options[0] }
}

export function clearSitePageSizes(): void {
  delete (window as AppWindow).__APP_CONFIG__
  try {
    window.localStorage.removeItem('table-page-size')
  } catch {
    // The memory storage of the test setup always works.
  }
}

/**
 * An API that serves at most `cap` a page out of `all`. `echo`: it answers with the size asked for (the payment
 * orders), not the size it served.
 */
export function servePages<T>(all: T[], cap: number, options: { echo?: boolean } = {}) {
  return (page: number, asked: number) => {
    const size = Math.min(asked, cap)
    const start = (page - 1) * size
    const pageSize = options.echo ? asked : size
    return { items: all.slice(start, start + size), total: all.length, page, page_size: pageSize, pages: Math.ceil(all.length / pageSize) }
  }
}

/** The pager the list shows (the wide row's controls), from a root that holds one. */
const pagerIn = (root: ParentNode) => {
  const pager = root.querySelector<HTMLElement>('.pager-bar')
  if (!pager) throw new Error('no pager')
  return pager
}

/** Opens the pager's per-page select and takes its largest choice; returns that size. */
export async function pickLargestPageSize(root: ParentNode): Promise<number> {
  const trigger = pagerIn(root).querySelector<HTMLElement>('.pager-wide .page-size-select .select-trigger')
  if (!trigger) throw new Error('no page-size select')
  trigger.click()
  await flushPromises()
  const options = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')]
  if (!options.length) throw new Error('the page-size select shows no options')
  const largest = options.reduce((a, b) => (Number(b.textContent?.trim()) > Number(a.textContent?.trim()) ? b : a))
  largest.click()
  await flushPromises()
  return Number(largest.textContent?.trim())
}

/**
 * Clicks the pager's "next" until it is disabled, reading the rows on each page (read() returns their keys).
 * Returns the keys seen, the page count walked and the rows of the last page.
 */
export async function walkToLastPage(root: () => ParentNode, read: () => string[], guard = 30) {
  const seen = new Set<string>()
  let pages = 0
  let last: string[] = []
  for (let i = 0; i < guard; i++) {
    last = read()
    last.forEach((key) => seen.add(key))
    pages++
    const buttons = pagerIn(root()).querySelectorAll<HTMLButtonElement>('.pager-wide .pager-nav button')
    const next = buttons[buttons.length - 1]
    if (!next || next.disabled) break
    next.click()
    await flushPromises()
  }
  return { seen, pages, last }
}

/** Every "tok-<n>" in a text, once each: the keys the fixtures write into a row. */
export const tokensIn = (text: string | null | undefined): string[] => [...new Set([...(text ?? '').matchAll(/tok-(\d+)/g)].map((m) => m[1]))]
