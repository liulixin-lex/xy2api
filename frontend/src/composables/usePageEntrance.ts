import { onMounted, type Ref } from 'vue'
import { motionAllowed, springEasing, supportsLinearEasing } from '@/utils/interactionSpring'

const MAX_SECTIONS = 4
const STAGGER_MS = 30
const FADE_MS = 200
const RISE_PX = 6
const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'
// 起始透明度不设为 0：内容从第一帧起就看得清，只是略淡并在下方 6px；
// 从 0 淡入时，Chromium 要等动画结束才记录 LCP，实测仪表盘晚了约 500ms。
const START_OPACITY = 0.4

/**
 * 页面区块入场（第十一轮第二波 M 缩短）：对容器下第二层的前 4 个区块做一次短入场——由 0.4 淡到 1（200ms，ease-out），
 * 同时上移 6px（柔档弹簧，utils/interactionSpring.ts），错峰 30ms，最后一块在约 90ms 起步。原先是 6 块各 420ms、
 * 错峰 45ms，最后一块到 645ms 才停。
 *
 * 挂载时播放一次；常驻的外壳（ShellFrame）在路由换页后再调用 play()。只处理那一刻已存在的区块；之后因数据加载、轮询
 * 插入的内容不会再播放，表格行也不会动。用 Web Animations API 而不是切换 class：不触发整棵子树的样式重算，且
 * transform/opacity 动画走合成线程。减少动效或截图模式时不播放。
 */
export function usePageEntrance(containerRef: Ref<HTMLElement | null>) {
  let running: Animation[] = []

  function play() {
    const container = containerRef.value
    if (!container || !motionAllowed() || typeof Element === 'undefined' || !('animate' in Element.prototype)) return
    running.forEach((animation) => animation.cancel())
    running = []
    const sections: HTMLElement[] = []
    for (const root of Array.from(container.children)) {
      for (const child of Array.from(root.children)) {
        if (sections.length >= MAX_SECTIONS) break
        if (child instanceof HTMLElement && child.tagName !== 'DIALOG') sections.push(child)
      }
    }
    const rise = supportsLinearEasing() ? springEasing('soft') : { css: EASE_OUT, ms: 260 }
    sections.forEach((section, index) => {
      const delay = index * STAGGER_MS
      running.push(
        section.animate([{ opacity: START_OPACITY }, { opacity: 1 }], { duration: FADE_MS, delay, easing: EASE_OUT, fill: 'backwards' }),
        section.animate([{ transform: `translate3d(0, ${RISE_PX}px, 0)` }, { transform: 'none' }], {
          duration: rise.ms,
          delay,
          easing: rise.css,
          fill: 'backwards'
        })
      )
    })
  }

  onMounted(play)
  return { play }
}
