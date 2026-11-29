/**
 * Exact text widths for chips and tick give-way. A hidden SVG inside the chart host holds one text element per text
 * style (same classes as the real labels), so the measurement uses the same font, weight and tabular digits as what is
 * drawn — a canvas cannot apply font-feature-settings and comes out 3–4px short on digits. Results are cached and the
 * cache is dropped once web fonts finish loading. Without SVG layout (tests) a 0.62 em-per-character estimate is used.
 */
import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

export type ProbeKind = 'axis' | 'chip' | 'mark' | 'pill'

const NS = 'http://www.w3.org/2000/svg'

export function useTextProbe(host: Ref<HTMLElement | null>) {
  const version = ref(0)
  const cache = new Map<string, number>()
  let nodes: Partial<Record<ProbeKind, SVGTextElement>> = {}
  let svg: SVGSVGElement | null = null

  function build() {
    if (svg || !host.value || typeof document === 'undefined') return
    svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('class', 'xy-probe')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('width', '0')
    svg.setAttribute('height', '0')
    const text = (parent: Element, cls?: string) => {
      const t = document.createElementNS(NS, 'text')
      if (cls) t.setAttribute('class', cls)
      parent.appendChild(t)
      return t
    }
    const group = (cls: string) => {
      const g = document.createElementNS(NS, 'g')
      g.setAttribute('class', cls)
      svg!.appendChild(g)
      return g
    }
    nodes = {
      axis: text(svg, 'xy-axis-label'),
      chip: text(group('xy-ychip')),
      mark: text(svg, 'xy-pmark__label'),
      pill: text(group('xy-pill'))
    }
    host.value.appendChild(svg)
  }

  onMounted(() => {
    build()
    version.value++
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(
        () => {
          cache.clear()
          version.value++
        },
        () => {}
      )
    }
  })
  onBeforeUnmount(() => {
    svg?.remove()
    svg = null
  })

  /** Width in px of `text` in the given label style. Reactive: re-runs once fonts are ready. */
  function measure(text: string, kind: ProbeKind = 'axis'): number {
    void version.value
    const key = kind + '\u0000' + text
    const hit = cache.get(key)
    if (hit != null) return hit
    const node = nodes[kind]
    let w = 0
    if (node && typeof node.getComputedTextLength === 'function') {
      node.textContent = text
      w = node.getComputedTextLength()
    }
    if (!(w > 0)) w = text.length * 10.5 * 0.62
    else {
      if (cache.size > 1000) cache.clear()
      cache.set(key, w)
    }
    return w
  }

  return { measure, version }
}
