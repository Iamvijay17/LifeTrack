// Confetti and haptics for real achievements. Self-contained canvas, no dependency: created for the burst and removed afterwards, so it costs nothing the rest of the time.
import { motionOff } from '@/components/motion/tokens'
import { haptic } from '@/lib/interaction/haptics'
import { sound } from '@/lib/interaction/SoundManager'

const COLORS = ['#8B5CF6', '#6366F1', '#22C55E', '#F59E0B', '#EC4899', '#38BDF8', '#FAFAFA']
const GRAVITY = 0.16
const DRAG = 0.985

/** A short tap on the device, where the browser supports it. */
export function tick(ms = 12) {
  haptic('tick', ms) // honours the person's haptics switch and reduced-motion setting
}

/**
 * @param origin { x, y } in viewport pixels; defaults to the upper middle of the screen. Pass an element to burst from it.
 * @param count particles. Small wins use a small burst (`celebrate({ count: 28 })`); big ones the default, which also fires from both corners.
 * @param badge a short line that pops up in the middle for a moment ("🔥 30d streak").
 */
export function celebrate({ origin, count = 90, badge } = {}) {
  sound.play('complete') // the sound has its own switch; the confetti below is skipped for reduced motion
  if (motionOff() || typeof document === 'undefined') return
  if (badge) popBadge(badge)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext?.('2d')
  if (!ctx) return
  const scale = Math.min(window.devicePixelRatio || 1, 2)
  const width = window.innerWidth
  const height = window.innerHeight
  canvas.width = width * scale
  canvas.height = height * scale
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:70'
  document.body.appendChild(canvas)
  ctx.scale(scale, scale)

  let from = origin
  if (origin instanceof Element) {
    const box = origin.getBoundingClientRect()
    from = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }
  const x0 = from?.x ?? width / 2
  const y0 = from?.y ?? height * 0.3
  const major = count >= 90
  const particles = Array.from({ length: major ? count * 2 : count }, (_, i) => {
    // The second half of a big one are two cannons in the bottom corners, aimed up and inward.
    const corner = i < count ? 0 : i % 2 ? 1 : -1
    const angle = corner ? -Math.PI / 2 - corner * (0.2 + Math.random() * 0.6) : Math.random() * Math.PI * 2
    const speed = corner ? 9 + Math.random() * 9 : 3 + Math.random() * 7
    return {
      x: corner ? (corner > 0 ? width : 0) : x0,
      y: corner ? height : y0,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (corner ? 0 : 3.5),
      size: 4 + Math.random() * 5,
      turn: Math.random() * 6,
      spin: (Math.random() - 0.5) * 0.3,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
    }
  })

  const started = performance.now()
  const LIFE = 1500
  const frame = (now) => {
    const age = now - started
    ctx.clearRect(0, 0, width, height)
    ctx.globalAlpha = Math.max(0, 1 - age / LIFE)
    for (const p of particles) {
      p.vx *= DRAG
      p.vy = p.vy * DRAG + GRAVITY
      p.x += p.vx
      p.y += p.vy
      p.turn += p.spin
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(p.turn)
      ctx.fillStyle = p.color
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
      ctx.restore()
    }
    if (age < LIFE) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}

function popBadge(text) {
  const el = document.createElement('div')
  if (!el.animate) return
  el.setAttribute('aria-hidden', 'true') // the toast that comes with it is what gets read out
  el.textContent = text
  el.className = 'lt-badge-pop'
  document.body.appendChild(el)
  el.animate(
    [
      { opacity: 0, transform: 'translate(-50%, -50%) scale(0.5)' },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1.08)', offset: 0.18 },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.28 },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.82 },
      { opacity: 0, transform: 'translate(-50%, -70%) scale(0.96)' },
    ],
    { duration: 1700, easing: 'ease-out', fill: 'forwards' },
  )
  setTimeout(() => el.remove(), 1750)
}
