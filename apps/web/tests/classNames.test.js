import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import config from '../tailwind.config.js'

// Tailwind leaves out a class name it does not know and says nothing: `text-destructive` was an overdue date that was never red, and without
// `from-indigo-500` the white icon of an event's notification stood on a white card. So every colour, border and ring in src has to exist.
const src = resolve(import.meta.dirname, '../src')
const files = readdirSync(src, { recursive: true }).filter((file) => /\.jsx?$/.test(file))
const lines = files.flatMap((file) =>
  readFileSync(resolve(src, file), 'utf8')
    .split('\n')
    .map((text, i) => ({ text, at: `${file}:${i + 1}` })),
)

const KIND = 'bg|text|border|ring|ring-offset|fill|stroke|from|via|to|divide|outline|decoration|accent|caret|placeholder|shadow'
const LOOKS_LIKE_ONE = new RegExp(`^!?-?(?:${KIND})-[a-z0-9]`)
const NOT_A_CLASS = ['stroke-dashoffset', 'accent-adjusted'] // words that only look like one: a CSS property in a transition, a test id
const withoutVariants = (name) => name.replace(/^(?:\[[^\]]+\]:|[^\s:[\]]+(?:\[[^\]]*\])?(?:\/\w+)?:)+/, '')

const namesIn = (text) =>
  text
    .split(/[\s"'`]+|\$\{|\}/)
    .filter((word) => LOOKS_LIKE_ONE.test(withoutVariants(word)))
    .filter((word) => !NOT_A_CLASS.includes(word.replace(/[;,)]+$/, '')))

/** The names for which Tailwind, with this app's theme and its own classes in index.css, makes no rule. */
async function unknown(names) {
  const css = readFileSync(resolve(src, 'index.css'), 'utf8')
  const content = [{ raw: names.join('\n'), extension: 'html' }]
  const { root } = await postcss([tailwindcss({ ...config, content })]).process(css, { from: undefined })
  const made = new Set()
  root.walkRules(({ selector }) => {
    for (const [, name] of selector.matchAll(/\.((?:\\[0-9a-f]{1,6} ?|\\.|[\w-])+)/g))
      made.add(name.replace(/\\(?:([0-9a-f]{1,6}) ?|(.))/g, (_, code, char) => char ?? String.fromCodePoint(parseInt(code, 16))))
  })
  return names.filter((name) => !made.has(name))
}

describe('class names for colours, borders and rings', () => {
  it('all exist in the theme (a new one: see tailwind.config.js for the names there are)', async () => {
    const places = new Map()
    for (const { text, at } of lines) for (const name of namesIn(text)) places.set(name, [...(places.get(name) ?? []), at])
    expect(places.size).toBeGreaterThan(200) // the search itself still works
    expect((await unknown([...places.keys()])).map((name) => `${name} in ${places.get(name).join(', ')}`)).toEqual([])
  })

  it('are written out in full, because Tailwind reads the files and does not run them', () => {
    const inPieces = new RegExp(`\\b(?:${KIND})-\\$\\{|replace\\(\\s*['"/](?:${KIND})-`)
    expect(lines.filter(({ text }) => inPieces.test(text)).map(({ at }) => at)).toEqual([])
  })

  it('are told apart from names that do not exist', async () => {
    const names = namesIn(
      `<p className="flex text-destructive hover:bg-primary/10 focus-visible:ring-ring md:data-[state=on]:border-mod/40 2xl:to-indigo-400">`,
    )
    expect(names).toHaveLength(5)
    expect(await unknown(names)).toEqual(['text-destructive', 'focus-visible:ring-ring'])
  })
})
