/** Per-channel displacement and velocity, in CSS units and units per second. */
export const springs = {
  fast: { stiffness: 1800, ratio: 0.78, duration: 180 },
  standard: { stiffness: 1000, ratio: 0.75, duration: 240 },
  soft: { stiffness: 600, ratio: 0.8, duration: 310 }
} as const

type Profile = keyof typeof springs

export function springSample(from: number, velocity: number, to: number, time: number, profile: Profile) {
  const { stiffness, ratio } = springs[profile]
  const decay = ratio * Math.sqrt(stiffness)
  const frequency = Math.sqrt(stiffness - decay * decay)
  const a = from - to
  const b = (velocity + decay * a) / frequency
  const cos = Math.cos(frequency * time)
  const sin = Math.sin(frequency * time)
  const envelope = Math.exp(-decay * time)
  const displacement = envelope * (a * cos + b * sin)
  return { value: to + displacement, velocity: envelope * frequency * (b * cos - a * sin) - decay * displacement }
}

interface Point {
  ms: number
  values: number[]
}

/** Interpolate the same line segments as WAAPI to resume the position and its incoming derivative. */
function atTime(points: Point[], ms: number) {
  const end = points[points.length - 1]
  if (ms >= end.ms) return end.values.map(value => ({ value, velocity: 0 }))
  const i = Math.max(1, points.findIndex(point => point.ms >= ms))
  const a = points[i - 1]
  const b = points[i]
  return a.values.map((value, j) => {
    const rate = (b.values[j] - value) / (b.ms - a.ms)
    return { value: value + rate * (ms - a.ms), velocity: rate * 1000 }
  })
}

/** Generate keyframes only when the target changes. The browser clocks the animation. */
export function createSpring() {
  let running: { animation: Animation; points: Point[] } | undefined
  function cancel() {
    running?.animation.cancel()
    running = undefined
  }
  function move(el: HTMLElement, from: number[], to: number[], profile: Profile,
    transform: (values: number[]) => string, finish?: () => void) {
    const start = running ? atTime(running.points, Number(running.animation.currentTime ?? 0))
      : from.map(value => ({ value, velocity: 0 }))
    cancel()
    const duration = springs[profile].duration
    const count = Math.ceil(duration / 8)
    // A one-millisecond lead segment continues the old tangent before the new force bends it.
    const points: Point[] = [
      { ms: 0, values: start.map(s => s.value) },
      { ms: 1, values: start.map(s => s.value + s.velocity / 1000) }
    ]
    for (let i = 1; i < count; i++) {
      const ms = duration * i / count
      const values = to.map((target, j) => springSample(start[j].value, start[j].velocity, target, ms / 1000, profile).value)
      points.push({ ms, values })
    }
    points.push({ ms: duration, values: to })
    const frames = points.map(p => ({ transform: transform(p.values), offset: p.ms / duration }))
    const animation = el.animate(frames, { duration, easing: 'linear' })
    running = { animation, points }
    animation.onfinish = () => {
      if (running?.animation !== animation) return
      running = undefined
      finish?.()
    }
  }
  return { move, cancel }
}
