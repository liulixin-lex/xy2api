/**
 * A trailing "AI" in the site's name is set in the accent italic (as the sidebar's brand): "GGUU AI" → lead "GGUU ",
 * accent "AI". A name without it stays whole.
 */
export function splitBrandName(name: string): { lead: string; accent: string } {
  const m = /^(.*\S)(\s?AI)$/.exec(name || '')
  return m ? { lead: m[1] + (m[2].startsWith(' ') ? ' ' : ''), accent: 'AI' } : { lead: name, accent: '' }
}
