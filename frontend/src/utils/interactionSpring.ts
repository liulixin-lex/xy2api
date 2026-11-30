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

/** Sample once per retarget. WAAPI owns playback; currentTime follows the compositor's timeline. */
export function createSpring() {
  type Sample = ReturnType<typeof springSample>
  let running: { animation: Animation; sample: (time: number) => Sample[] } | undefined
  function cancel() {
    running?.animation.cancel()
    running = undefined
  }
  function move(el: HTMLElement, from: number[], to: number[], profile: Profile,
    transform: (values: number[]) => string, finish?: () => void) {
    const previous = running?.sample(Number(running.animation.currentTime ?? 0) / 1000)
    cancel()
    const duration = springs[profile].duration
    const sample = (time: number) => to.map((target, i) => springSample(previous?.[i].value ?? from[i], previous?.[i].velocity ?? 0, target, time, profile))
    const count = Math.ceil(duration / 8)
    const frames = Array.from({ length: count + 1 }, (_, i) => ({
      transform: transform(i === count ? to : sample(duration * i / count / 1000).map(s => s.value))
    }))
    const animation = el.animate(frames, { duration, easing: 'linear' })
    running = { animation, sample }
    animation.onfinish = () => {
      if (running?.animation !== animation) return
      running = undefined
      finish?.()
    }
  }
  return { move, cancel }
}
