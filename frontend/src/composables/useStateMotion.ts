import { onMounted, onUnmounted, type Ref } from 'vue'
import { gsap } from 'gsap'
import { isMotionReduced as isReducedMotion } from './useAppearance'

/**
 * 状态切换的小动效（数值刷新、区块展开）。是否播放只看外观偏好（<html data-motion>，useAppearance）：跟随系统时就是
 * prefers-reduced-motion，「始终开启动效与玻璃」时照常播放，「减少动态效果」时不播放。动画都挂在 scope 的上下文里，
 * 组件卸载时统一还原。
 */
export function useStateMotion(scope: Ref<HTMLElement | undefined>) {
  const mm = gsap.matchMedia()
  let motion: gsap.Context | undefined

  onMounted(() => {
    mm.add(
      'all',
      (context) => {
        motion = context
        return () => {
          motion = undefined
        }
      },
      scope.value
    )
  })
  onUnmounted(() => mm.revert())

  return (animate: () => void) => {
    if (motion && !isReducedMotion()) motion.add(animate)
  }
}
