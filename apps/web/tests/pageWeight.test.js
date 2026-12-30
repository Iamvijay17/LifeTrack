import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PAGE_FILES } from '../scripts/first-load.js'

// The chart library is about 100 KB, the form library with its checks about 40 KB and the grid of the dashboard about 20 KB. On a slow phone the first visit to
// a page waits for everything the page imports, so the pages fetch these on demand, with lazyFile(). See docs/PERFORMANCE.md.
const ALL_FORMS = ['/settings'] // nothing to show without them
const HEAVY = /^(recharts|react-grid-layout|zod|react-hook-form|@hookform\/.+|@lifetrack\/schemas)$/

const src = resolve(import.meta.dirname, '../src')
const fileOf = (path) => ['', '.js', '.jsx'].map((end) => path + end).find((f) => /\.jsx?$/.test(f) && existsSync(f))

/** What has to be here before `start` can run: its own files (each with the one that imports it) and the heavy libraries, with the way they get there. */
function neededBy(start) {
  const from = new Map([[resolve(src, start), null]])
  const heavy = []
  for (const file of from.keys())
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s(?:[^'";]*?\sfrom\s)?'([^']+)'/gm)) {
      if (HEAVY.test(name)) {
        const way = [name]
        for (let f = file; f; f = from.get(f)) way.unshift(f.slice(src.length + 1))
        heavy.push(way.join(' > '))
        continue
      }
      const next = name.startsWith('@/') ? resolve(src, name.slice(2)) : name.startsWith('.') ? resolve(dirname(file), name) : null
      const imported = next && fileOf(next)
      if (imported && !from.has(imported)) from.set(imported, file)
    }
  return { files: [...from.keys()].map((file) => file.slice(src.length + 1)), heavy }
}
const heavyImports = (page) => neededBy(`features/${page}.jsx`).heavy

describe('what a page waits for on its first visit', () => {
  it.each(Object.keys(PAGE_FILES).filter((path) => !ALL_FORMS.includes(path)))('%s does not wait for a heavy library', (path) => {
    expect(heavyImports(PAGE_FILES[path])).toEqual([])
  })

  // The frame around every page: what is only seen after a key press or a tap arrives a moment later, with AfterFirstPaint.
  const LATER = ['features/command/PaletteResults.jsx', 'components/sync/SyncCenter.jsx', 'features/tour/Tours.jsx']
  const NOT_IN_FRAME = [...LATER, 'features/command/model.js', 'lib/tours.js', 'services/platform.js', 'services/api.js']

  it('the frame does not wait for the palette list, the sync window, the tours or the pages for administrators', () => {
    const { files, heavy } = neededBy('components/layout/AppShell.jsx')
    expect(files).toContain('features/command/CommandCenter.jsx')
    expect(files.filter((file) => NOT_IN_FRAME.includes(file))).toEqual([])
    expect(heavy).toEqual([])
    expect(neededBy('components/layout/AfterFirstPaint.jsx').files).toEqual(expect.arrayContaining(LATER))
  })

  // The shared operations are on nearly every page: what one area alone needs has a file of its own.
  it.each([
    ['services/calendarApi.js', ['/calendar']],
    ['services/challengesApi.js', ['/challenges']],
    ['services/timeAuditApi.js', ['/time']],
    ['services/recoveryApi.js', ['/recovery']],
    ['services/automationApi.js', []],
  ])('%s is only on its own pages', (file, pages) => {
    const found = Object.keys(PAGE_FILES).filter((path) => neededBy(`features/${PAGE_FILES[path]}.jsx`).files.includes(file))
    expect(found).toEqual(pages)
    expect(neededBy('services/api.js').files).not.toContain(file)
  })

  it('the check itself finds them, also through other files', () => {
    expect(heavyImports('finance/FinanceDrawings')).toContain('features/finance/FinanceDrawings.jsx > recharts')
    expect(heavyImports('planner/TaskDialog').some((way) => way.endsWith('> react-hook-form'))).toBe(true)
  })
})
