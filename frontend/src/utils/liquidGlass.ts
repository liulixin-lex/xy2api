/**
 * The near layer's liquid optical glass (the prototype's visual/fx-liquid.js, research round 5 K3), for the bars, the
 * segmented controls, switches and popovers. Its CSS is theme/fx-liquid.css. Animations move transform and opacity only.
 *
 * 1. Springs: critically damped (ζ = 1, no overshoot) spring curves sampled into CSS linear(), written to <html> as
 *    --fx-ease-pop / -drawer / -press and their --fx-dur-*.
 * 2. Droplet: a segmented control's thumb and a switch's knob move on two springs, the leading edge quicker than the
 *    trailing one, so the drop stretches, thins and settles round.
 * 3. Press: pressing a segmented control squeezes its thumb a little; letting go springs it back (no overshoot).
 * 4. Lens: a displacement map and an optical mask drawn for the element's size. On Chromium the glass bends what is
 *    behind its rim (backdrop-filter: url(#…)); elsewhere it falls back to a blur with the same optical mask.
 * 5. The bars' optic layer: the rim highlight along the top arc fading to the right, the focused light inside the lower
 *    right, a soft light that follows the pointer, and a sheen when the bar turns into the bulk bar.
 * 6. Switch: while it travels the knob becomes a lens magnifying the track under it.
 *
 * With reduced motion or the static (screenshot) flag nothing animates; the lens and masks stay (they are still images).
 * With reduced transparency the CSS drops the lens and the glass is solid: the displacement map is not drawn then (nor
 * off Chromium, where nothing reads it); the optical mask is, once per size, and kept for when the glass comes back.
 */

type Spring = (t: number) => number

const root = () => document.documentElement

/** The liquid layer is on and motion is allowed. */
export function liquidMotionOK(): boolean {
  if (typeof document === 'undefined') return false
  const r = root()
  return r.dataset.motion === 'full' && !r.hasAttribute('data-static') && ` ${r.dataset.fx ?? ''} `.includes(' liquid ')
}

/* ------------------------------------------------------------------
   1. Springs (mass 1, from 0 to 1, no initial velocity): k = stiffness, z = damping ratio
   ------------------------------------------------------------------ */
export function springFn(k: number, z: number): Spring {
  const w = Math.sqrt(k)
  if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z)
    return (t) => 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t))
  }
  return (t) => 1 - Math.exp(-w * t) * (1 + w * t)
}

export function settleTime(f: Spring, eps: number): number {
  let last = 0
  for (let t = 0; t < 3; t += 1 / 240) if (Math.abs(1 - f(t)) > eps) last = t
  return last + 1 / 240
}

/** A spring sampled about every 12ms into a CSS linear() easing (Framer Motion's approach). */
export function linearOf(k: number, z: number, eps = 0.002): { css: string; ms: number } {
  const f = springFn(k, z)
  const d = settleTime(f, eps)
  const n = Math.max(2, Math.round((d * 1000) / 12))
  const pts: number[] = []
  for (let i = 0; i < n; i++) pts.push(Math.round(f((i / (n - 1)) * d) * 1e4) / 1e4)
  pts[n - 1] = 1
  return { css: `linear(${pts.join(', ')})`, ms: Math.round(d * 1000) }
}

const SPRINGS = {
  pop: [520, 1], // popovers, ⌘K: ~375ms, halfway in 74ms
  drawer: [300, 1], // drawers: Material 3's slow spatial stiffness, damping 1, ~490ms
  press: [420, 1] // the release after a press, ~420ms
} as const

export const EASE: Record<keyof typeof SPRINGS, { css: string; ms: number }> = {
  pop: linearOf(...SPRINGS.pop),
  drawer: linearOf(...SPRINGS.drawer),
  press: linearOf(...SPRINGS.press)
}

/* ------------------------------------------------------------------
   2. Droplet: each edge on its own spring
   leading k=700 ζ=.86 (≈ SwiftUI .snappy, 0.5% overshoot); trailing k=380 ζ=1 (Material 3 Expressive's spatial)
   ------------------------------------------------------------------ */
const LEAD = springFn(700, 0.86)
const TRAIL = springFn(380, 1)
export const DROP_T = Math.max(settleTime(LEAD, 0.003), settleTime(TRAIL, 0.003))

interface DropState {
  fromL: number
  fromR: number
  toL: number
  toR: number
  t0?: number
  anim?: Animation
  data?: Array<{ L: number; sx: number; sy: number; p: number }>
}

type DropEl = HTMLElement & { _fxDrop?: DropState; _fxSq?: Animation }

function edgesAt(st: DropState, t: number) {
  const a = LEAD(t)
  const b = TRAIL(t)
  const right = st.toL + st.toR > st.fromL + st.fromR
  return {
    L: st.fromL + (st.toL - st.fromL) * (right ? b : a),
    R: st.fromR + (st.toR - st.fromR) * (right ? a : b),
    p: (a + b) / 2
  }
}

/** The droplet's keyframes for an element at rest at translateX(toL) with width toR − toL (origin at its left edge). */
export function dropletFrames(st: DropState, o: { minSy?: number; squash?: number; thin?: boolean } = {}) {
  const n = Math.round(DROP_T * 60) + 1
  const frames: Keyframe[] = []
  const data: NonNullable<DropState['data']> = []
  const baseW = st.toR - st.toL
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * DROP_T
    const e = edgesAt(st, t)
    const w = Math.max(e.R - e.L, 1)
    const restW = st.fromR - st.fromL + (baseW - (st.fromR - st.fromL)) * Math.min(1, e.p)
    const stretch = w / Math.max(restW, 1)
    const sy = stretch > 1 ? Math.max(o.minSy ?? 0.86, 1 / Math.pow(stretch, o.squash ?? 0.42)) : 1
    // A stretched drop is thinner, so more see-through: the labels it passes stay legible, then it sets again.
    const op = o.thin === false ? 1 : Math.max(0.72, 1 - 0.3 * Math.max(0, stretch - 1))
    frames.push({ transform: `translateX(${e.L.toFixed(2)}px) scaleX(${(w / baseW).toFixed(4)}) scaleY(${sy.toFixed(4)})`, opacity: op.toFixed(3) })
    data.push({ L: e.L, sx: w / baseW, sy, p: e.p })
  }
  frames[n - 1] = { transform: `translateX(${st.toL}px) scaleX(1) scaleY(1)`, opacity: 1 }
  data[n - 1] = { L: st.toL, sx: 1, sy: 1, p: 1 }
  return { frames, data }
}

function droplet(el: DropEl, st: DropState, o?: { minSy?: number; squash?: number; thin?: boolean }) {
  const { frames, data } = dropletFrames(st, o)
  st.data = data
  const a = el.animate(frames, { duration: DROP_T * 1000, easing: 'linear' })
  st.t0 = performance.now()
  st.anim = a
  el._fxDrop = st
  return a
}

/** Where a drop still in flight is now (its animation is cancelled), else the given edges. */
function currentEdges(el: DropEl, fallbackL: number, fallbackR: number) {
  const st = el._fxDrop
  if (st?.anim && st.anim.playState === 'running' && st.t0 != null) {
    const e = edgesAt(st, (performance.now() - st.t0) / 1000)
    st.anim.cancel()
    return { L: e.L, R: e.R }
  }
  return { L: fallbackL, R: fallbackR }
}

/**
 * A segmented control's thumb moving from (fromX, fromW) to (toX, toW): the droplet in place of the plain slide.
 * Returns false when the liquid motion is off (the caller keeps its own slide).
 */
export function moveSegThumb(seg: HTMLElement, thumb: HTMLElement, fromX: number, fromW: number, toX: number, toW: number): boolean {
  if (!liquidMotionOK() || typeof thumb.animate !== 'function') return false
  const el = thumb as DropEl
  const cur = currentEdges(el, fromX, fromX + fromW)
  const a = droplet(el, { fromL: cur.L, fromR: cur.R, toL: toX, toR: toX + toW })
  restackSqueeze(el)
  seg.classList.add('fx-moving')
  const done = () => seg.classList.remove('fx-moving')
  setTimeout(done, DROP_T * 1000 * 0.7)
  a.addEventListener('finish', done)
  return true
}

/* ------------------------------------------------------------------
   3. Press: squeeze the thumb (x .95, y .88 around its centre), release on a no-overshoot spring.
   composite:'add' stacks on the thumb's own translateX, so it never fights the droplet.
   ------------------------------------------------------------------ */
const SQ_X = 0.95
const SQ_Y = 0.88
const squeezeT = (w: number, sx: number, sy: number) => `translateX(${((w * (1 - sx)) / 2).toFixed(2)}px) scale(${sx}, ${sy})`
let pressed: { thumb: DropEl; w: number } | null = null

function onPointerDown(e: PointerEvent) {
  if (!liquidMotionOK() || e.button > 0) return
  const seg = (e.target as Element | null)?.closest?.('.seg')
  if (seg?.hasAttribute('data-spring-thumb')) return
  const thumb = seg?.querySelector<HTMLElement>('.seg__thumb') as DropEl | null
  if (!thumb || typeof thumb.animate !== 'function' || !thumb.offsetWidth) return
  const w = thumb.offsetWidth
  thumb._fxSq?.cancel()
  thumb._fxSq = thumb.animate([{ transform: squeezeT(w, 1, 1) }, { transform: squeezeT(w, SQ_X, SQ_Y) }], {
    duration: 120,
    easing: 'cubic-bezier(.2,.8,.2,1)',
    fill: 'forwards',
    composite: 'add'
  })
  pressed = { thumb, w }
}

function release() {
  if (!pressed) return
  const { thumb, w } = pressed
  pressed = null
  const held = thumb._fxSq
  thumb._fxSq = thumb.animate([{ transform: squeezeT(w, SQ_X, SQ_Y) }, { transform: squeezeT(w, 1, 1) }], {
    duration: EASE.press.ms,
    easing: EASE.press.css,
    composite: 'add'
  })
  held?.cancel()
}

/** A droplet (replace) created after a press (add) would cover it: rebuild the press on top at its progress. */
function restackSqueeze(th: DropEl) {
  const a = th._fxSq
  if (!a || a.playState === 'idle' || !a.effect) return
  const t = a.effect.getTiming()
  const b = th.animate((a.effect as KeyframeEffect).getKeyframes(), {
    duration: t.duration as number,
    easing: t.easing,
    fill: t.fill,
    composite: 'add'
  })
  b.currentTime = a.currentTime
  a.cancel()
  th._fxSq = b
}

/* ------------------------------------------------------------------
   4. Lens (research 5 · K3, after kube.io): the rim's refraction as a displacement map for backdrop-filter: url(#…).
   One map carries R/G = displacement (a convex squircle profile: largest at the rim, easing to zero inward; 128 = none)
   and B = the rim's weight (the rim keeps a clear refraction, the middle is frosted). A second image, alpha only, is the
   optical mask: the rim highlight along the top arc fading to the right, and the focused light inside the lower right.
   ------------------------------------------------------------------ */
export const LENS_OK = (() => {
  if (typeof navigator === 'undefined') return false
  const brands = (navigator as Navigator & { userAgentData?: { brands?: Array<{ brand: string }> } }).userAgentData?.brands
  return !!brands?.some((b) => /Chromium/.test(b.brand))
})()

export type LensKind = 'bar' | 'pop'
/**
 * Round nine ("too three-dimensional, too hard; softer, more liquid"): half the displacement over a wider rim, so the
 * edge reads as flowing water rather than a bevelled crystal; the rim is softened (rim) and partly frosted (clear).
 */
export const LENS: Record<LensKind, { bezel: number; disp: number; rim: number; frost: number; clear: number }> = {
  bar: { bezel: 24, disp: 6, rim: 1.2, frost: 10, clear: 0.6 }, // the 48px capsule bars: a 24px rim, up to 6px of displacement
  pop: { bezel: 16, disp: 4, rim: 1.2, frost: 14, clear: 0.6 } // popovers and ⌘K: small-radius glass, a narrower rim
}

/** The optical mask's three lights (round nine: the arc's highlight .95 → .5 and twice as wide, the focus .55 → .32). */
export const SPEC = { streak: 0.5, streakAt: 0.3, streakWidth: 0.32, glow: 0.24, focus: 0.32 }

const SVGNS = 'http://www.w3.org/2000/svg'
let defs: SVGDefsElement | null = null
let lensN = 0

function ensureDefs() {
  if (defs?.isConnected) return defs
  const svg = document.createElementNS(SVGNS, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none'
  defs = document.createElementNS(SVGNS, 'defs')
  svg.appendChild(defs)
  document.body.appendChild(svg)
  return defs
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Signed distance to a rounded rectangle (negative inside) and the outward normal. */
export function sdf(px: number, py: number, w: number, h: number, r: number) {
  const hx = w / 2 - r
  const hy = h / 2 - r
  const ax = px - w / 2
  const ay = py - h / 2
  const qx = Math.abs(ax) - hx
  const qy = Math.abs(ay) - hy
  const sx = ax < 0 ? -1 : 1
  const sy = ay < 0 ? -1 : 1
  if (qx > 0 && qy > 0) {
    const l = Math.hypot(qx, qy)
    return { d: l - r, nx: (sx * qx) / l, ny: (sy * qy) / l }
  }
  if (qx > qy) return { d: qx - r, nx: sx, ny: 0 }
  return { d: qy - r, nx: 0, ny: sy }
}

/** Displacement profile: x = depth / rim width (0 at the rim, 1 on the flat). Steepest at the rim, flat by x = 1. */
export function dispProfile(x: number) {
  if (x >= 1) return 0
  const u = 1 - x
  return Math.pow(u, 1.7) * (1 - 0.25 * smooth(0, 0.18, 0.18 - x))
}

/** The rim's width for an element's size and radius. */
function bezelOf(w: number, h: number, r: number, P: (typeof LENS)[LensKind]) {
  return Math.min(P.bezel, r > 0 ? Math.max(r, P.bezel * 0.6) : P.bezel, h / 2 - 1, w / 2 - 1)
}

/** The displacement map (R/G displacement, B the rim's weight), for the backdrop lens. */
function buildDisp(w: number, h: number, r: number, P: (typeof LENS)[LensKind]) {
  const W = Math.max(1, Math.round(w))
  const H = Math.max(1, Math.round(h))
  const cm = document.createElement('canvas')
  cm.width = W
  cm.height = H
  const cmx = cm.getContext('2d')
  if (!cmx) return null
  const dm = cmx.createImageData(W, H)
  const D = dm.data
  const b = bezelOf(w, h, r, P)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const g = sdf(x + 0.5, y + 0.5, W, H, r)
      const depth = -g.d
      const t = depth / b
      const i = (y * W + x) * 4
      const m = depth > 0 ? dispProfile(t) : 0
      // Convex: refraction pulls the content inside out to the rim (sampling inward), so the rim magnifies and parts
      // from the background outside: the glass's edge shows by itself.
      D[i] = 128 - g.nx * m * 127
      D[i + 1] = 128 - g.ny * m * 127
      D[i + 2] = depth > 0 ? Math.round(255 * P.clear * (1 - smooth(0.2, 1.1, t))) : 0
      D[i + 3] = 255
    }
  }
  cmx.putImageData(dm, 0, 0)
  return { W, H, disp: cm.toDataURL() }
}

/**
 * The optical mask (alpha only): the rim highlight along the top arc and the focused light inside the lower right.
 * Round nine: a wide, faint sheen rather than a bright band (SPEC), so no line reads along the edge.
 */
function buildSpec(w: number, h: number, r: number, P: (typeof LENS)[LensKind]) {
  const W = Math.max(1, Math.round(w))
  const H = Math.max(1, Math.round(h))
  const k = Math.min(2, window.devicePixelRatio || 1)
  const SW = Math.round(W * k)
  const SH = Math.round(H * k)
  const cs = document.createElement('canvas')
  cs.width = SW
  cs.height = SH
  const csx = cs.getContext('2d')
  if (!csx) return null
  const sm2 = csx.createImageData(SW, SH)
  const S = sm2.data
  const b = bezelOf(w, h, r, P)
  for (let y = 0; y < SH; y++) {
    for (let x = 0; x < SW; x++) {
      const g = sdf((x + 0.5) / k, (y + 0.5) / k, W, H, r)
      const depth = -g.d
      const t = depth / b
      const i = (y * SW + x) * 4
      let a = 0
      if (depth > 0) {
        // Light from the upper left (l = (−.42, −.91)). Top: a highlight along the arc, a soft band 3–4px in from the
        // rim, lit from the left end and fading to the right, like a reflection on water.
        const u = (x + 0.5) / SW
        const face = Math.max(0, g.nx * -0.42 + g.ny * -0.91)
        const streak = Math.exp(-Math.pow((t - SPEC.streakAt) / SPEC.streakWidth, 2))
        const along = 1 - smooth(0.16, 0.8, u)
        a += Math.pow(face, 1.8) * streak * along * SPEC.streak
        // A wider, fainter glow round it on the upper half, gone toward the lower right.
        a += Math.pow(face, 2.6) * Math.pow(Math.max(0, 1 - t / 1.25), 1.6) * (1 - smooth(0.05, 0.65, u)) * SPEC.glow
        // Inside the lower edge: the light focused through the drop on its far side, peaking just inside the rim.
        const back = Math.max(0, g.nx * 0.42 + g.ny * 0.91)
        const focus = Math.exp(-Math.pow((t - 0.5) / 0.24, 2))
        a += Math.pow(back, 2.2) * focus * smooth(0.22, 0.86, u) * SPEC.focus
        // The outermost pixel fades out: the edge shows through refraction and shading, never as a bright line.
        a *= smooth(0, 1.2, depth)
      }
      S[i] = S[i + 1] = S[i + 2] = 255
      S[i + 3] = Math.round(255 * Math.min(1, a))
    }
  }
  csx.putImageData(sm2, 0, 0)
  return cs.toDataURL()
}

interface LensState {
  id: string
  f: SVGFilterElement
  img: SVGFEImageElement
  dm: SVGFEDisplacementMapElement
  sig: string
}
type LensEl = HTMLElement & {
  _fxLens?: LensState
  _fxKind?: LensKind
  _fxLT?: ReturnType<typeof setTimeout>
  /** The size the optical mask was drawn for. */
  _fxSpecSig?: string
}

function filterFor(el: LensEl, P: (typeof LENS)[LensKind]): LensState {
  if (el._fxLens?.f.isConnected) return el._fxLens
  const id = `fx-lens-${++lensN}`
  const f = document.createElementNS(SVGNS, 'filter') as SVGFilterElement
  f.id = id
  f.setAttribute('x', '0')
  f.setAttribute('y', '0')
  f.setAttribute('filterUnits', 'userSpaceOnUse')
  f.setAttribute('primitiveUnits', 'userSpaceOnUse')
  f.setAttribute('color-interpolation-filters', 'sRGB')
  // Soften → displace (the rim pulls the content in and magnifies it) → large blur (frosted middle) → the rim (B as
  // alpha) laid over the frost; the rim is full where the large blur pulls in transparent pixels from outside.
  f.innerHTML =
    '<feImage x="0" y="0" preserveAspectRatio="none" result="map"/>' +
    `<feGaussianBlur in="SourceGraphic" stdDeviation="${P.rim}" result="soft"/>` +
    '<feDisplacementMap in="soft" in2="map" xChannelSelector="R" yChannelSelector="G" result="bent"/>' +
    `<feGaussianBlur in="bent" stdDeviation="${P.frost}" result="frost"/>` +
    '<feColorMatrix in="map" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 0" result="rimA"/>' +
    '<feComposite in="bent" in2="rimA" operator="in" result="rimBent"/>' +
    '<feMerge><feMergeNode in="frost"/><feMergeNode in="rimBent"/></feMerge>'
  ensureDefs().appendChild(f)
  const state: LensState = {
    id,
    f,
    img: f.querySelector('feImage') as SVGFEImageElement,
    dm: f.querySelector('feDisplacementMap') as SVGFEDisplacementMapElement,
    sig: ''
  }
  el._fxLens = state
  return state
}

/**
 * The displacement map is drawn only where something reads it: Chromium's backdrop lens, and not with reduced
 * transparency (the CSS makes the glass solid and drops the lens there). The optical mask shows in every look.
 */
function lensUsed(): boolean {
  return LENS_OK && root().dataset.transparency !== 'reduce'
}

function lensify(el: LensEl, kind: LensKind) {
  const P = LENS[kind]
  const w = el.offsetWidth
  const h = el.offsetHeight
  if (!w || !h) return
  const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2, w / 2)
  const sig = `${w}x${h}r${r.toFixed(1)}@${window.devicePixelRatio || 1}`
  // The optical mask: once per size, kept when the look changes (going back to full glass draws the map alone).
  if (el._fxSpecSig !== sig) {
    const spec = buildSpec(w, h, r, P)
    if (!spec) return
    el._fxSpecSig = sig
    el.style.setProperty('--fx-spec', `url("${spec}")`)
  }
  if (!lensUsed()) return
  const L = filterFor(el, P)
  if (L.sig === sig) return
  const M = buildDisp(w, h, r, P)
  if (!M) return
  L.sig = sig
  for (const n of [L.f, L.img]) {
    n.setAttribute('width', String(M.W))
    n.setAttribute('height', String(M.H))
  }
  L.img.setAttribute('href', M.disp)
  L.dm.setAttribute('scale', String(2 * P.disp))
  el.style.setProperty('--fx-lens', `url(#${L.id})`)
  el.classList.add('fx-lensed')
}

/* The watched elements, so a change of look (reduced transparency off) draws the maps they now need. */
const lensed = new Set<LensEl>()
let lookMO: MutationObserver | null = null
function watchLook() {
  if (lookMO || typeof MutationObserver === 'undefined') return
  lookMO = new MutationObserver(() => lensed.forEach((el) => el._fxKind && lensify(el, el._fxKind)))
  lookMO.observe(root(), { attributes: true, attributeFilter: ['data-transparency'] })
}

let lensRO: ResizeObserver | null = null

/**
 * Gives `el` the lens and the optical mask for its size, redrawn after it stops resizing. Returns the cleanup.
 * Without ResizeObserver (tests) it does nothing.
 */
export function watchLens(el: HTMLElement, kind: LensKind): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  const lel = el as LensEl
  lel._fxKind = kind
  lensify(lel, kind)
  lensed.add(lel)
  watchLook()
  lensRO ??= new ResizeObserver((entries) => {
    for (const e of entries) {
      const t = e.target as LensEl
      clearTimeout(t._fxLT)
      // While it keeps resizing the old map stays; the new one is drawn once it stops.
      t._fxLT = setTimeout(() => t._fxKind && lensify(t, t._fxKind), 90)
    }
  })
  lensRO.observe(el)
  return () => {
    lensRO?.unobserve(el)
    clearTimeout(lel._fxLT)
    lel._fxLens?.f.remove()
    lel._fxLens = undefined
    lel._fxKind = undefined
    lel._fxSpecSig = undefined
    lensed.delete(lel)
    if (!lensed.size) {
      lookMO?.disconnect()
      lookMO = null
    }
  }
}

/* ------------------------------------------------------------------
   5. The bars' optic layer: the soft light that follows the pointer, and the bulk bar's sheen
   ------------------------------------------------------------------ */
/** Binds the pointer-following light to a bar holding an `.fx-optic > .fx-optic__glint`. Returns the cleanup. */
export function bindGlint(bar: HTMLElement): () => void {
  let frame = 0
  let x = 0
  const move = (e: PointerEvent) => {
    if (!liquidMotionOK() || e.pointerType === 'touch') return
    x = e.clientX
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const g = bar.querySelector<HTMLElement>(':scope > .fx-optic > .fx-optic__glint')
      if (!g) return
      const r = bar.getBoundingClientRect()
      g.style.transform = `translateX(${Math.round(x - r.left - g.offsetWidth / 2)}px)`
      bar.classList.add('fx-lit')
    })
  }
  const leave = () => bar.classList.remove('fx-lit')
  bar.addEventListener('pointermove', move)
  bar.addEventListener('pointerleave', leave)
  return () => {
    bar.removeEventListener('pointermove', move)
    bar.removeEventListener('pointerleave', leave)
    if (frame) cancelAnimationFrame(frame)
  }
}

/** The sheen across the bar when it turns into the bulk bar. */
export function sheen(bar: HTMLElement) {
  const band = bar.querySelector<HTMLElement>(':scope > .fx-optic .fx-sheen__band')
  if (!band || !liquidMotionOK() || typeof band.animate !== 'function') return
  band.animate(
    [
      { transform: 'translateX(-60%)', opacity: 0 },
      { transform: 'translateX(60%)', opacity: 1, offset: 0.4 },
      { transform: 'translateX(300%)', opacity: 0 }
    ],
    { duration: 900, easing: 'cubic-bezier(.3,.6,.3,1)' }
  )
}

/* ------------------------------------------------------------------
   6. Switch: the knob travels as a droplet and, on the way, is a lens magnifying (1.6×) the track under it, where the
   "on" colour sweeps in behind the knob's centre. All precomputed transform and opacity keyframes on the droplet's clock.
   ------------------------------------------------------------------ */
const KLENS_M = 1.6

interface KnobLens {
  track: HTMLElement
  knob: HTMLElement
  fill: HTMLElement
  lens: HTMLElement
  rep: HTMLElement
  rfill: HTMLElement
  anims: Animation[]
}
type SwitchEl = HTMLElement & { _fxK?: KnobLens }

function ensureKnobLens(b: SwitchEl): KnobLens | null {
  if (b._fxK) return b._fxK
  const track = b.querySelector<HTMLElement>('.tgl__track')
  const knob = b.querySelector<HTMLElement>('.tgl__knob')
  if (!track || !knob) return null
  const fill = document.createElement('i')
  fill.className = 'fx-tfill'
  fill.setAttribute('aria-hidden', 'true')
  track.insertBefore(fill, track.firstChild)
  const lens = document.createElement('i')
  lens.className = 'fx-klens'
  lens.setAttribute('aria-hidden', 'true')
  lens.innerHTML = '<i class="fx-ktrack"><i class="fx-tfill"></i></i>'
  knob.appendChild(lens)
  b.classList.add('fx-tgl')
  const rep = lens.firstElementChild as HTMLElement
  b._fxK = { track, knob, fill, lens, rep, rfill: rep.firstElementChild as HTMLElement, anims: [] }
  return b._fxK
}

/** A switch's knob moving to `on`: the droplet and the lens. Called by the switch after its state changed. */
export function moveSwitchKnob(b: HTMLElement, on: boolean) {
  if (!liquidMotionOK()) return
  const knob = b.querySelector<HTMLElement>('.tgl__knob') as DropEl | null
  if (!knob || typeof knob.animate !== 'function') return
  const track = knob.parentElement as HTMLElement
  const w = knob.offsetWidth
  const travel = Math.max(0, track.clientWidth - w - 2 * knob.offsetLeft)
  if (!travel) return
  const toL = on ? travel : 0
  const fromL = on ? 0 : travel
  const cur = currentEdges(knob, fromL, fromL + w)
  const st: DropState = { fromL: cur.L, fromR: cur.R, toL, toR: toL + w }
  const main = droplet(knob, st, { minSy: 0.82, squash: 0.55, thin: false })
  const K = ensureKnobLens(b as SwitchEl)
  if (!K || !st.data) return
  K.anims.forEach((a) => a.cancel())
  const kl = K.knob.offsetLeft
  const kt = K.knob.offsetTop
  const kw = K.knob.offsetWidth
  const kh = K.knob.offsetHeight
  const cx0 = kl + kw / 2
  const lensF: Keyframe[] = []
  const repF: Keyframe[] = []
  const fillF: Keyframe[] = []
  const N = st.data.length
  K.rep.style.width = `${K.track.clientWidth}px`
  K.rep.style.height = `${K.track.clientHeight}px`
  K.rep.style.left = `${-kl}px`
  K.rep.style.top = `${-kt}px`
  st.data.forEach((f, i) => {
    const cx = kl + f.L + (f.sx * kw) / 2
    const cy = kt + kh / 2
    const ax = KLENS_M / f.sx
    const ay = KLENS_M / f.sy
    const tx = (cx * (1 - KLENS_M) - kl - f.L) / f.sx + kl
    const ty = (cy * (1 - KLENS_M) - kt - kh / 2) / f.sy + kt + kh / 2
    repF.push({ transform: `translate(${tx.toFixed(3)}px,${ty.toFixed(3)}px) scale(${ax.toFixed(4)},${ay.toFixed(4)})` })
    const u = Math.min(1, Math.max(0, (cx - cx0) / travel))
    fillF.push({ transform: `scaleX(${u.toFixed(4)})` })
    // A lens while it moves, a plain knob at both ends: a bell over the progress.
    const p = i / (N - 1)
    const o = Math.min(1, 1.9 * Math.sin(Math.PI * Math.min(1, p * 1.08)))
    lensF.push({ opacity: (i === N - 1 ? 0 : Math.max(0, o)).toFixed(3) })
  })
  const T: KeyframeAnimationOptions = { duration: Number(main.effect?.getTiming().duration ?? DROP_T * 1000), easing: 'linear' }
  K.anims = [K.lens.animate(lensF, T), K.rep.animate(repF, T), K.fill.animate(fillF, T), K.rfill.animate(fillF, T)]
}

/* ------------------------------------------------------------------
   Start-up: the spring easings on <html> and the press listeners, once.
   ------------------------------------------------------------------ */
let started = false
export function initLiquidGlass() {
  if (started || typeof document === 'undefined') return
  started = true
  for (const [k, v] of Object.entries(EASE)) {
    root().style.setProperty(`--fx-ease-${k}`, v.css)
    root().style.setProperty(`--fx-dur-${k}`, `${v.ms}ms`)
  }
  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('pointerup', release, true)
  document.addEventListener('pointercancel', release, true)
}
