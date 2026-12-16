import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ALL_TABLES } from '@lifetrack/constants/schema'
import { MOBILE_TABLES } from '../src/data/realtimeTables'

const root = join(__dirname, '..')
const sources = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(root, dir, e.name)] : []))
const code = [...sources('app'), ...sources('src')].filter((f) => !f.endsWith('realtimeTables.ts')).map((f) => readFileSync(f, 'utf8')).join('\n')

describe('tables realtime watches on the phone', () => {
  it('are real tables, each listed once', () => {
    for (const t of MOBILE_TABLES) expect(ALL_TABLES).toContain(t)
    expect(new Set(MOBILE_TABLES).size).toBe(MOBILE_TABLES.length)
  })

  it('cover every table a screen names: otherwise that screen would never hear about changes from the web', () => {
    const named = ALL_TABLES.filter((t: string) => new RegExp(`['"\`]${t}['"\`]`).test(code))
    expect(named.filter((t: string) => !(MOBILE_TABLES as readonly string[]).includes(t))).toEqual([])
  })
})
