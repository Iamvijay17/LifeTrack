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

/** The heavy libraries that `page` imports, itself or through its own files, each with the way it gets there. */
function heavyImports(page) {
  const start = resolve(src, 'features', `${page}.jsx`)
  const from = new Map([[start, null]])
  const found = []
  for (const file of from.keys())
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s(?:[^'";]*?\sfrom\s)?'([^']+)'/gm)) {
      if (HEAVY.test(name)) {
        const way = [name]
        for (let f = file; f; f = from.get(f)) way.unshift(f.slice(src.length + 1))
        found.push(way.join(' > '))
        continue
      }
      const next = name.startsWith('@/') ? resolve(src, name.slice(2)) : name.startsWith('.') ? resolve(dirname(file), name) : null
      const imported = next && fileOf(next)
      if (imported && !from.has(imported)) from.set(imported, file)
    }
  return found
}

describe('what a page waits for on its first visit', () => {
  it.each(Object.keys(PAGE_FILES).filter((path) => !ALL_FORMS.includes(path)))('%s does not wait for a heavy library', (path) => {
    expect(heavyImports(PAGE_FILES[path])).toEqual([])
  })

  it('the check itself finds them, also through other files', () => {
    expect(heavyImports('finance/FinanceDrawings')).toContain('features/finance/FinanceDrawings.jsx > recharts')
    expect(heavyImports('planner/TaskDialog').some((way) => way.endsWith('> react-hook-form'))).toBe(true)
  })
})
