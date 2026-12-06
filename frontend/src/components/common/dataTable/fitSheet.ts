/*
 * A table's own style rules for what its fit works out (round 20, E1): the gap between columns, each wrapped column's
 * one-line room, a phone's identity column let go. Until round 19 these were custom properties on the table's wrapper,
 * which every element of the table inherited: each change restyled every row (at 6x CPU a refresh's fit was most of its
 * frame). A rule here matches only the elements that read the value (the cells, a wrap box, a `.dt-gap-reader` in a
 * cell), so a change restyles those alone. A row mounted later, a sizing row or a probe copy matches as it is inserted.
 *
 * The rules live in a constructed sheet adopted by the document where the browser has one (no <style> element: nothing
 * a content security policy could refuse), else in an empty <style> element whose sheet is written through the CSSOM.
 * A value is written only when it changes, so a fit that comes to the same answer restyles nothing.
 *
 * A change replaces the selector's whole rule (deleteRule, then insertRule of its text); a rule's declarations are never
 * edited in place (rule.style.setProperty). Chromium makes an edited rule's declarations mutable, and every element
 * that rule matches then costs more to style: 100 new rows took 396 ms of style at 4x CPU against 359 ms with the same
 * rules written as text (Dec 5, 1700 px, rowcost). Nothing may read a rule's `.style` either (that alone makes it mutable).
 */

type Doc = Document & { adoptedStyleSheets?: CSSStyleSheet[] }

export type FitSheet = {
  /** Sets `property` to `value` in the rule for `selector` (null removes it); false when it was already that. */
  set(selector: string, property: string, value: string | null): boolean
  /** The value last written for `selector` and `property` (null: none). */
  get(selector: string, property: string): string | null
  dispose(): void
}

function makeSheet(doc: Doc): { sheet: CSSStyleSheet; remove: () => void } | null {
  const view = doc.defaultView as (Window & typeof globalThis) | null
  const Ctor = view?.CSSStyleSheet
  if (Ctor && Array.isArray(doc.adoptedStyleSheets) && typeof Ctor.prototype.replaceSync === 'function') {
    try {
      const sheet = new Ctor()
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
      return {
        sheet,
        remove: () => {
          doc.adoptedStyleSheets = (doc.adoptedStyleSheets ?? []).filter((s) => s !== sheet)
        }
      }
    } catch {
      // A browser that lists adoptedStyleSheets but cannot construct one: the element below.
    }
  }
  const style = doc.createElement('style')
  style.setAttribute('data-dt-fit-sheet', '')
  doc.head.appendChild(style)
  const sheet = style.sheet as CSSStyleSheet | null
  if (!sheet) {
    style.remove()
    return null
  }
  return { sheet, remove: () => style.remove() }
}

export function createFitSheet(doc: Document): FitSheet {
  let made: ReturnType<typeof makeSheet> | undefined
  /** Each selector's declarations as written, in the sheet's order (a selector without any has no rule). */
  const rules = new Map<string, Map<string, string>>()

  /** Writes `selector`'s rule again from its declarations (none: the rule goes). */
  function rewrite(selector: string, declarations: Map<string, string>) {
    if (made === undefined) made = makeSheet(doc as Doc)
    if (!made) return false
    const { sheet } = made
    const selectors = [...rules.keys()]
    let index = selectors.indexOf(selector)
    if (index >= 0) sheet.deleteRule(index)
    else index = selectors.length
    if (declarations.size === 0) {
      rules.delete(selector)
      return true
    }
    const body = [...declarations].map(([property, value]) => `${property}: ${value};`).join(' ')
    sheet.insertRule(`${selector} { ${body} }`, index)
    rules.set(selector, declarations)
    return true
  }

  return {
    set(selector, property, value) {
      const current = rules.get(selector)
      if ((current?.get(property) ?? null) === value) return false
      const next = new Map(current)
      if (value === null) next.delete(property)
      else next.set(property, value)
      return rewrite(selector, next)
    },
    get(selector, property) {
      return rules.get(selector)?.get(property) ?? null
    },
    dispose() {
      made?.remove()
      made = undefined
      rules.clear()
    }
  }
}
