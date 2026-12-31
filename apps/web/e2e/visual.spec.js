import { expect, test } from '@playwright/test'
import { register } from './helpers'

// What the pages look like, with the demo's data: on a laptop and a phone, dark and light. No pictures are kept in the repository. On a pull request CI takes them
// twice on one machine, first of main and then of the change, and lists the pages that differ (scripts/look.sh; docs/CI.md, "The look").
//
// What keeps them the same from one run to the next: the clock stands still, chance is not random, the demo's data is made from the date, animations and
// transitions are off, and the few live readouts and the build number are hidden. A picture is taken when the page has stopped loading and changing. The window
// is as tall as the longest page, so that every card is drawn.
const NOW = new Date('2026-11-24T10:00:00Z')
const LAPTOP = { viewport: { width: 1280, height: 3000 } }
const PHONE = { viewport: { width: 390, height: 4200 }, isMobile: true, hasTouch: true }

test.use({ reducedMotion: 'reduce', timezoneId: 'Asia/Kolkata', locale: 'en-IN' })
test.setTimeout(300_000)
test.describe.configure({ mode: 'parallel' })

const HIDE = `
  [data-testid="save-status"], [data-testid="sync-pill"], [data-sonner-toaster], .lt-ambient { display: none !important; }
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }
`
/** The same numbers and ids in every run. */
const noChance = () => {
  let s = 7
  Math.random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  let n = 0
  crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
}
const hide = (page) => page.addStyleTag({ content: HIDE })

/** Before the first page is opened: the clock, chance, and the list of what is still being loaded. */
const loading = new WeakMap()
async function prepare(page) {
  const open = new Set()
  loading.set(page, open)
  page.on('request', (r) => open.add(r))
  page.on('requestfinished', (r) => open.delete(r))
  page.on('requestfailed', (r) => open.delete(r))
  await page.addInitScript(noChance)
  await page.clock.setFixedTime(NOW)
}
/** Waits until nothing is being loaded, no placeholder is left and the page has not changed for a moment. */
async function settled(page) {
  await expect(async () => {
    await page.evaluate(
      () =>
        new Promise((done) => {
          let timer = setTimeout(end, 400)
          const watch = new MutationObserver(() => {
            clearTimeout(timer)
            timer = setTimeout(end, 400)
          })
          function end() {
            watch.disconnect()
            done()
          }
          watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
        }),
    )
    expect([...loading.get(page)].map((r) => r.url())).toEqual([])
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 1 })
    await page.evaluate(() => document.fonts.ready)
  }).toPass({ timeout: 20_000 })
}
async function picture(page, name) {
  await settled(page)
  // The sidebar's "build 261231.0930" is the minute the app was built.
  await page.getByText(/build \d{6}\.\d{4}/).evaluateAll((all) => all.forEach((el) => (el.style.visibility = 'hidden')))
  // DEBUG
  if (/settings|time/.test(name))
    console.log(
      'DEBUGTEXT',
      name,
      await page.evaluate(() =>
        [...document.querySelectorAll('main *')]
          .filter((e) => !e.children.length)
          .map((e) => [e, e.getBoundingClientRect()])
          .filter(([, r]) => r.width)
          .map(
            ([e, r]) =>
              `${Math.round(r.y)},${Math.round(r.x)},${Math.round(r.width)}:${e.tagName} ${(e.textContent || String(e.className?.baseVal ?? e.className)).slice(0, 40)}`,
          )
          .join(' | '),
      ),
    )
  // Soft: all pages that differ are listed, not only the first.
  await expect.soft(page).toHaveScreenshot(`${name}.png`, { threshold: 0.02, maxDiffPixels: 0, timeout: 20_000 })
}

async function start(page) {
  await register(page, { name: 'Sam Visual', email: 'sam@test.dev' })
}
/** Moves to a page inside the app: loading one again would end the demo. */
async function go(page, path) {
  await page.evaluate((to) => {
    history.pushState({}, '', to)
    dispatchEvent(new PopStateEvent('popstate', { state: {} }))
  }, path)
  await settled(page)
}
async function demo(page) {
  await go(page, '/settings')
  await page.getByRole('button', { name: 'Start demo' }).click()
  await expect(page.getByTestId('demo-banner')).toBeVisible()
  await hide(page)
}
async function tour(page, prefix, paths) {
  for (const path of paths) {
    await go(page, path)
    await picture(page, `${prefix}-${path === '/' ? 'dashboard' : path.slice(1).replaceAll('/', '-')}`)
  }
}

test.describe('laptop', () => {
  test.use(LAPTOP)
  const PAGES = [
    '/',
    '/today',
    '/planner',
    '/calendar',
    '/habits',
    '/health',
    '/nutrition',
    '/fitness',
    '/finance',
    '/focus',
    '/learning',
    '/jobs',
    '/goals',
    '/notes',
  ]
  const MORE = [
    '/time',
    '/challenges',
    '/recovery',
    '/analytics',
    '/insights',
    '/reports',
    '/map',
    '/then-now',
    '/automation',
    '/notifications',
    '/settings',
    '/export',
    '/integrations',
    '/shortcuts',
    '/security',
    '/help',
  ]

  test('the daily pages, dark', async ({ page }) => {
    await prepare(page)
    await start(page)
    await demo(page)
    await tour(page, 'laptop-dark', PAGES)
  })
  test('the other pages, dark', async ({ page }) => {
    await prepare(page)
    await start(page)
    await demo(page)
    await tour(page, 'laptop-dark', MORE)
  })
  test('light', async ({ page }) => {
    await prepare(page)
    await start(page)
    await demo(page)
    // In the demo, because the demo has settings of its own.
    await page.getByRole('button', { name: /Profile menu/ }).click()
    await page.getByRole('menuitem', { name: 'Light theme' }).click()
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await tour(page, 'laptop-light', ['/', '/calendar', '/finance', '/insights', '/settings'])
  })
  test('sign-in, an empty account, a form and the command palette', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await prepare(page)
    await page.goto('/login')
    await hide(page)
    await picture(page, 'laptop-sign-in')
    await start(page)
    await hide(page)
    await go(page, '/')
    await picture(page, 'laptop-empty-dashboard')
    await go(page, '/planner')
    await page.getByRole('button', { name: /New task/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await picture(page, 'laptop-task-form')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // The shortcut listener attaches a moment after the page paints, so press until the palette answers.
    await expect(async () => {
      await page.keyboard.press('Control+k')
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1500 })
    }).toPass({ timeout: 15_000 })
    await picture(page, 'laptop-command-palette')
  })
})

test.describe('phone', () => {
  test.use(PHONE)
  test('the daily pages, dark', async ({ page }) => {
    await prepare(page)
    await start(page)
    await demo(page)
    await tour(page, 'phone-dark', [
      '/',
      '/today',
      '/planner',
      '/calendar',
      '/habits',
      '/health',
      '/nutrition',
      '/fitness',
      '/finance',
      '/learning',
      '/jobs',
    ])
  })
  test('the other pages, dark', async ({ page }) => {
    await prepare(page)
    await start(page)
    await demo(page)
    await tour(page, 'phone-dark', [
      '/goals',
      '/notes',
      '/time',
      '/recovery',
      '/insights',
      '/reports',
      '/map',
      '/then-now',
      '/notifications',
      '/settings',
    ])
  })
})
