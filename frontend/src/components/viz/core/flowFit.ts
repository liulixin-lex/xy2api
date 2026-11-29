/**
 * Fold steps of a flow row's small line (FlowList): the whole line first, then whole segments dropped from the end —
 * " · " separated figures, or the names of an "其他 N 个" row at "、" (keeping " 等") — down to nothing. Text is never
 * cut inside a segment.
 */
export interface FoldSource {
  meta?: string | null
  metaAlts?: readonly string[] | null
}

export function metaAlternatives(r: FoldSource): string[] {
  const m = r.meta == null ? '' : String(r.meta)
  let a: string[] = [m]
  if (r.metaAlts && r.metaAlts.length) a = r.metaAlts.slice()
  else if (m.includes(' · ')) {
    const p = m.split(' · ')
    for (let k = p.length - 1; k > 0; k--) a.push(p.slice(0, k).join(' · '))
  } else if (m.includes('、')) {
    const p = m.replace(/ 等$/, '').split('、')
    for (let k = p.length - 1; k > 0; k--) a.push(`${p.slice(0, k).join('、')} 等`)
  }
  if (a[a.length - 1] !== '') a.push('')
  return a
}
