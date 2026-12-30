// The keys of the app-wide shortcuts and what they open. Apart from the palette's own logic (model.js), because these work from the first second and
// the palette's list comes later.

/** `g` then a key goes to a page; `c` then a key creates something. Both are listed in the palette's shortcut sheet. */
export const GO_KEYS = {
  d: '/',
  p: '/planner',
  c: '/calendar',
  f: '/focus',
  h: '/habits',
  n: '/notes',
  l: '/learning',
  j: '/jobs',
  o: '/goals',
  w: '/fitness',
  s: '/health',
  u: '/nutrition',
  m: '/finance',
  a: '/analytics',
  r: '/reports',
  i: '/notifications',
  ',': '/settings',
}
export const CREATE_KEYS = {
  t: 'task',
  w: 'workout',
  f: 'food',
  n: 'note',
  r: 'reminder',
  e: 'expense',
  s: 'focus',
  h: 'habit',
  v: 'event',
}

/** What each create shortcut and quick action opens: a quick-add dialog (`quick`) or a page that opens its own form (`to`). */
export const CREATE_TARGETS = {
  task: { quick: 'task' },
  workout: { quick: 'workout' },
  expense: { quick: 'expense' },
  food: { to: '/nutrition?add=1' },
  note: { to: '/notes?new=1' },
  reminder: { to: '/notifications?tab=reminders&new=1' },
  focus: { to: '/focus?start=1' },
  habit: { to: '/habits?new=1' },
  event: { to: '/calendar?new=1' },
}

/** Is the event aimed at something the person types into? Single-key shortcuts must stay out of the way of these. */
export function isTypingTarget(target) {
  if (!target || typeof target !== 'object' || !('tagName' in target)) return false
  const tag = String(target.tagName).toLowerCase()
  if (tag === 'textarea' || tag === 'select') return true
  if (tag === 'input')
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(
      String(target.type).toLowerCase(),
    )
  return !!target.isContentEditable || target.getAttribute?.('contenteditable') === 'true' || !!target.closest?.('[role="textbox"]')
}
