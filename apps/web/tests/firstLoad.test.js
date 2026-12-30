import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_FILES, preloadTable, routePreload } from '../scripts/first-load.js'
import { arrived } from '../src/lib/arrived.js'
import { isChunkError } from '../src/lib/chunkReload.js'
import { whenSettled } from '../src/lib/whenSettled.js'

const root = resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')

vi.mock('@/lib/errorReporting', () => ({ reportError: vi.fn() }))
const { reportError } = await import('@/lib/errorReporting')
const { useAfterFirstPaint } = await import('@/components/layout/useAfterFirstPaint')

describe('the list of pages to ask for early', () => {
  it('names the page that App.jsx shows at that address', () => {
    const app = read('src/App.jsx')
    const fileOf = Object.fromEntries(
      [...app.matchAll(/const (\w+) = page\(\(\) => import\('@\/features\/([^']+)'\)\)/g)].map((m) => [m[1], m[2]]),
    )
    const shown = (path) => {
      const route = path === '/' ? '<Route index' : `path="${path.slice(1)}"`
      const element = app
        .slice(app.indexOf(route))
        .split(/<Route (?:path|index)/, 2)
        .join('')
        .slice(0, 400)
      return [...element.matchAll(/<(\w+) \/>/g)].map((m) => fileOf[m[1]]).find(Boolean)
    }
    for (const [path, file] of Object.entries(PAGE_FILES)) expect([path, shown(path)]).toEqual([path, file])
    // App.jsx starts the same pages early.
    const early = [...app.match(/const OPENED_ON = \{([^}]+)\}/)[1].matchAll(/'([^']+)': (\w+)/g)].map((m) => [m[1], fileOf[m[2]]])
    expect(Object.fromEntries(early)).toEqual(PAGE_FILES)
  })
})

const chunk = (fileName, source, imports = [], css = []) => ({
  type: 'chunk',
  fileName,
  isEntry: source === 'index.html',
  facadeModuleId: source && `/repo/apps/web/${source}`,
  imports,
  viteMetadata: { importedCss: new Set(css) },
})
const fakeBuild = () => {
  const chunks = [
    chunk('index.js', 'index.html', ['runtime.js'], ['index.css']),
    chunk('runtime.js', null),
    chunk('shell.js', 'src/components/layout/AppShell.jsx', ['index.js', 'icons.js']),
    chunk('icons.js', null, ['runtime.js']),
    chunk('motion.js', 'src/components/motion/features.js', ['index.js']),
    chunk('api.js', null, ['index.js']),
    chunk('later.js', 'src/components/layout/AfterFirstPaint.jsx', ['icons.js', 'api.js', 'rules.js']),
    chunk('rules.js', null, ['index.js']),
    chunk('banner.js', 'src/features/smart/GlobalBanner.jsx', ['index.js', 'motion.js']),
    ...Object.values(PAGE_FILES).map((f) =>
      chunk(`${f}.js`, `src/features/${f}.jsx`, ['index.js', 'icons.js', 'api.js'], f.startsWith('overview') ? ['o.css'] : []),
    ),
  ]
  return Object.fromEntries(chunks.map((c) => [c.fileName, c]))
}

describe('the preload table', () => {
  it('lists each file once: nothing the page asks for itself, nothing of the frame again for a page', () => {
    const t = preloadTable(fakeBuild())
    const names = (list) => list.map((i) => t.files[i])
    expect(t.files[t.entry]).toBe('index.js')
    expect(names(t.frame)).toEqual(['shell.js', 'icons.js'])
    expect(names(t.motion)).toEqual(['motion.js'])
    expect(names(t.pages['/planner'])).toEqual(['planner/PlannerPage.js', 'api.js'])
    expect(names(t.pages['/']).sort()).toEqual(['api.js', 'o.css', 'overview/OverviewPage.js'])
    expect(names(t.later.background)).toEqual(['later.js', 'api.js', 'rules.js'])
    expect(names(t.later.banner)).toEqual(['banner.js'])
  })

  it('comes with the connection to the database, before the first script is waited for', () => {
    const page = (server) =>
      routePreload(server).transformIndexHtml.handler('<head><script src="/theme-init.js"></script></head>', { bundle: fakeBuild() })
    expect(page('https://abc.supabase.co/')).toMatch(
      /^<head><link rel="preconnect" href="https:\/\/abc\.supabase\.co" crossorigin \/>\s+<script type="application\/json" id="lt-preload">.+<\/script>\s+<script src="\/theme-init\.js">/s,
    )
    expect(page(null)).not.toContain('preconnect') // the build that keeps its data in the browser
  })

  it('stops the build when a page has moved', () => {
    const build = fakeBuild()
    delete build['planner/PlannerPage.js']
    expect(() => preloadTable(build)).toThrow(/PlannerPage/)
  })
})

describe('theme-init.js asks for the files', () => {
  const run = (path, table = preloadTable(fakeBuild())) => {
    window.history.replaceState(null, '', path)
    document.head.innerHTML = `<script type="application/json" id="lt-preload">${table && JSON.stringify(table)}</script>`
    window.eval(read('public/theme-init.js'))
    return () => [...document.head.querySelectorAll('link')].map((l) => `${l.rel} ${l.getAttribute('href')}`)
  }
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    localStorage.clear()
    document.head.innerHTML = ''
    window.history.replaceState(null, '', '/')
  })

  it('the frame at once, and the page when the entry is here', () => {
    localStorage.setItem('sb-abc-auth-token', '{}')
    const links = run('/planner/')
    expect(links()).toEqual(['modulepreload /index.js', 'modulepreload /shell.js', 'modulepreload /icons.js'])
    document.head.querySelector('link').onload()
    expect(links().slice(3)).toEqual(['modulepreload /motion.js', 'modulepreload /planner/PlannerPage.js', 'modulepreload /api.js'])
  })

  it('styles as styles', () => {
    localStorage.setItem('lifetrack-dev:session', '{}')
    const links = run('/')
    document.head.querySelector('link').onload()
    expect(links()).toContain('preload /o.css')
  })

  it('nothing for someone who is signed out, and no error without a table', () => {
    expect(run('/planner')()).toEqual([])
    localStorage.setItem('sb-abc-auth-token', '{}')
    expect(run('/planner', null)()).toEqual([])
  })
})

describe('useAfterFirstPaint', () => {
  const Part = () => null
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestIdleCallback', undefined) // as in Safari
    reportError.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const tick = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))

  it('loads a moment after the page is there', async () => {
    const load = vi.fn().mockResolvedValue(Part)
    const { result } = renderHook(() => useAfterFirstPaint(load))
    expect(result.current).toBeNull()
    expect(load).not.toHaveBeenCalled()
    await tick(300)
    expect(result.current).toBe(Part)
  })

  it('tries again after a failed download, and at once when the connection is back', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('dropped')).mockRejectedValueOnce(new Error('dropped')).mockResolvedValue(Part)
    const { result } = renderHook(() => useAfterFirstPaint(load))
    await tick(300)
    expect(result.current).toBeNull()
    expect(reportError).toHaveBeenCalledWith('frontend', expect.any(Error))
    await tick(30_000)
    expect(load).toHaveBeenCalledTimes(2)
    await act(async () => void window.dispatchEvent(new Event('online')))
    expect(result.current).toBe(Part)
    await tick(60_000)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('does nothing after the person has left', async () => {
    const load = vi.fn().mockResolvedValue(Part)
    renderHook(() => useAfterFirstPaint(load)).unmount()
    await tick(60_000)
    window.dispatchEvent(new Event('online'))
    expect(load).not.toHaveBeenCalled()
  })
})

describe('arrived', () => {
  const part = (json) => (document.head.innerHTML = `<script type="application/json" id="lt-preload">${json}</script>`)
  afterEach(() => {
    vi.unstubAllGlobals()
    document.head.innerHTML = ''
  })

  it('waits for every file of the part, and can be asked again after a failure', async () => {
    part(JSON.stringify({ files: ['a.js', 'b.js', 'c.js'], later: { banner: [0, 2] } }))
    const fetch = vi
      .fn(async () => new Response('x'))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response('x'))
    vi.stubGlobal('fetch', fetch)
    await expect(arrived('banner')).rejects.toSatisfy(isChunkError)
    await arrived('banner')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/a.js', '/c.js', '/a.js', '/c.js'])
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch')) // offline
    await expect(arrived('banner')).rejects.toSatisfy(isChunkError)
  })

  it('has nothing to wait for without a list (development)', async () => {
    await arrived('banner')
    part('{"files":[]}')
    await arrived('banner')
  })
})

describe('whenSettled', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('waits for the page to load, and a little longer', () => {
    const fn = vi.fn()
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive')
    whenSettled(fn)
    vi.advanceTimersByTime(60_000)
    expect(fn).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('load'))
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(4000)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('counts from now when the page has loaded already', () => {
    const fn = vi.fn()
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
    whenSettled(fn)
    vi.advanceTimersByTime(4000)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
