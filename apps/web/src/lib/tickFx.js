// The small moment when something is ticked off: sparks fly from the check button and its row settles. Drawn with the Web Animations API on
// throwaway elements, so it still plays when ticking moves the row to another list, and it never re-renders or blocks anything.
import { motionOff } from '@/components/motion/tokens'

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const SPARKS = 8
const recent = new Map()

/** True just after `id` was ticked here, so a row that was remounted by the tick can still draw its tick and strike-through. */
export const justTicked = (id) => id != null && Date.now() - (recent.get(id) ?? 0) < 900

export function tickBurst(button, { id, color } = {}) {
  if (id != null) recent.set(id, Date.now())
  if (motionOff() || !button?.animate) return
  button.closest('[data-tick-row], li, .lt-card')?.animate([{ scale: '1' }, { scale: '0.975', offset: 0.35 }, { scale: '1' }], {
    duration: 300,
    easing: EASE,
  })
  const box = button.getBoundingClientRect()
  const mod = getComputedStyle(button).getPropertyValue('--mod').trim()
  const tint = color ?? (mod ? `rgb(${mod})` : '#8B5CF6')
  const layer = document.createElement('span')
  layer.setAttribute('aria-hidden', 'true')
  layer.style.cssText = `position:fixed;left:${box.left + box.width / 2}px;top:${box.top + box.height / 2}px;pointer-events:none;z-index:70`
  for (let i = 0; i < SPARKS; i++) {
    const angle = (i / SPARKS) * Math.PI * 2 - Math.PI / 2
    const dot = document.createElement('span')
    dot.style.cssText = `position:absolute;left:-3px;top:-3px;width:6px;height:6px;border-radius:999px;background:${tint}`
    const at = (r, scale) => `translate(${Math.cos(angle) * r}px, ${Math.sin(angle) * r}px) scale(${scale})`
    dot.animate(
      [
        { transform: at(8, 1), opacity: 1 },
        { transform: at(i % 2 ? 20 : 27, 0.2), opacity: 0 },
      ],
      { duration: 480, easing: EASE, fill: 'forwards' },
    )
    layer.appendChild(dot)
  }
  document.body.appendChild(layer)
  setTimeout(() => layer.remove(), 520)
}
