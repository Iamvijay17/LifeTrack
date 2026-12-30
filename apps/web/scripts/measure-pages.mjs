// First visit to the four pages people open most, on a slow phone (lab: 150 ms latency, 200,000 bytes/s down, 4x CPU slowdown, empty cache, local-mode build).
//   VITE_LOCAL_MODE=true VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY= npx vite build --outDir dist-perf --emptyOutDir
//   node scripts/measure-pages.mjs dist-perf[,other-build...] [runs] [--detail] [--again]
// --again measures a later visit: the service worker has its copy of the app, as on a phone that opened it before.
// These are LAB numbers, and other work on the machine changes them a lot. Give the old and the new build together: they are visited in turns, so that both
// meet the same conditions.
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const again = process.argv.includes('--again')
const detail = process.argv.includes('--detail')
const dirs = (args[0] ?? 'dist-perf').split(',')
const runs = Number(args[1] ?? 5)
const PORT = Number(process.env.PERF_PORT ?? 4197)
const PAGES = (process.env.PERF_PAGES ?? '/,/planner,/finance,/insights').split(',')

let done = false
const builds = dirs.map((dir, i) => {
  const port = PORT + i
  const server = spawn('./node_modules/.bin/vite', ['preview', '--outDir', resolve(dir), '--port', String(port), '--strictPort'], {
    stdio: 'ignore',
  })
  server.on('exit', (code) => {
    if (code && !done) throw new Error(`Could not serve ${dir}: is port ${port} in use? Set PERF_PORT.`) // measuring what someone else serves there would be worse
  })
  process.on('exit', () => server.kill()) // also when something went wrong
  return { name: dir.split('/').at(-1), origin: `http://localhost:${port}`, server }
})
for (const { origin } of builds) {
  for (let i = 0; i < 100 && !(await fetch(origin).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 200))
}
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ['--no-sandbox'] })

// Signed out, every one of these addresses shows the sign-in page, so an account is made once and its storage is given to each visit.
async function signedIn(origin) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  await ctx.addInitScript(() => localStorage.setItem('lifetrack:onboarding:skip', '1'))
  const page = await ctx.newPage()
  await page.goto(`${origin}/register`)
  await page.getByLabel('Name').fill('Perf')
  await page.getByLabel('Email').fill('perf@example.com')
  await page.getByLabel('Password', { exact: true }).fill('Violet-Harbor-42')
  await page.getByLabel('Confirm password').fill('Violet-Harbor-42')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.locator('main h1').first().waitFor()
  await page.waitForTimeout(3000)
  const state = await ctx.storageState({ indexedDB: true })
  await ctx.close()
  return state
}

async function visit({ origin, storageState }, path) {
  // The service worker is a separate target that these limits do not reach, so on a first visit its copying would only add noise.
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    storageState,
    hasTouch: true,
    serviceWorkers: again ? 'allow' : 'block',
  })
  await ctx.addInitScript(() => {
    localStorage.setItem('lifetrack:onboarding:skip', '1')
    const m = (window.__m = { lcp: 0, fcp: 0, cls: 0, blocked: 0, what: '', shots: [], title: 0, longest: [] })
    const watch = (type, each) => new PerformanceObserver((l) => l.getEntries().forEach(each)).observe({ type, buffered: true })
    watch('largest-contentful-paint', (e) => {
      m.lcp = e.startTime
      m.what = `${e.element?.tagName} ${(e.element?.innerText ?? '').slice(0, 50)}`
      m.shots.push(`${Math.round(e.startTime)}:${m.what}`)
    })
    // LCP never counts text that fades in, which every page's content does, so the moment the page's own title is on screen is noted as well.
    const seen = () => {
      const h = document.querySelector('main h1')
      if (h?.checkVisibility({ opacityProperty: true })) requestAnimationFrame(() => (m.title = performance.now()))
      else requestAnimationFrame(seen)
    }
    requestAnimationFrame(seen)
    watch('paint', (e) => e.name === 'first-contentful-paint' && (m.fcp = e.startTime))
    watch('layout-shift', (e) => !e.hadRecentInput && (m.cls += e.value))
    watch('longtask', (e) => {
      m.blocked += Math.max(0, e.duration - 50)
      m.longest.push(`${Math.round(e.startTime)}+${Math.round(e.duration)}`)
    })
  })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  if (again) {
    await page.goto(`${origin}${path}`)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.waitForTimeout(1000)
  }
  let bytes = 0
  await cdp.send('Network.enable')
  cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength))
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 200_000,
    uploadThroughput: 90_000,
  })
  await page.goto(`${origin}${path}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__m.title, undefined, { timeout: 60_000 })
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(3000)
  const m = await page.evaluate(() => ({
    ...window.__m,
    files: performance
      .getEntriesByType('resource')
      .map(
        (e) =>
          `${Math.round(e.startTime)}-${Math.round(e.responseEnd)} ${Math.round(e.encodedBodySize / 1024)}KB ${e.name.replace(/.*\//, '')}`,
      ),
  }))
  await ctx.close()
  return { ...m, kb: bytes / 1024 }
}

try {
  for (const build of builds) build.storageState = await signedIn(build.origin)
  for (const path of PAGES) {
    for (const build of builds) build.seen = []
    for (let i = 0; i < runs; i++) for (const build of builds) build.seen.push(await visit(build, path))
    for (const { name, seen } of builds) {
      const median = (k) => seen.map((o) => o[k]).sort((a, b) => a - b)[Math.floor(runs / 2)]
      const s = (k) => (median(k) / 1000).toFixed(2)
      console.log(
        `${path.padEnd(10)} ${name.padEnd(10)} FCP ${s('fcp')} s  LCP ${s('lcp')} s  title ${s('title')} s  blocked ${s('blocked')} s  transferred ${median('kb').toFixed(0)} KB  CLS ${median('cls').toFixed(4)}  LCP is: ${seen[0].what.replace(/\s+/g, ' ')}   [median of ${runs}]`,
      )
      if (detail)
        console.log(
          [...seen[0].shots, 'long tasks: ' + seen[0].longest.join(' '), ...seen[0].files]
            .map((l) => '    ' + l.replace(/\n/g, ' '))
            .join('\n'),
        )
    }
  }
} finally {
  done = true
  await browser.close()
}
process.exit(0)
