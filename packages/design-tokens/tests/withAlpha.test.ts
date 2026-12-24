import { describe, expect, it } from 'vitest'
import { moduleAccents, theme, withAlpha } from '../src'

describe('withAlpha', () => {
  it('takes a hex colour and a theme colour', () => {
    expect(withAlpha('#F87171', 0.13)).toBe('rgba(248, 113, 113, 0.13)')
    expect(withAlpha('rgb(248, 113, 113)', 0.13)).toBe('rgba(248, 113, 113, 0.13)')
  })
  it('understands every colour the tokens hold', () => {
    const all = [...Object.values(theme('light')), ...Object.values(theme('dark')), ...Object.values(moduleAccents).flatMap((a) => [a.from, a.to, a.text.light, a.text.dark])]
    for (const c of all) expect(withAlpha(c, 0.2), c).toMatch(/^rgba\(\d+, \d+, \d+, 0\.2\)$/)
  })
  it('leaves anything else alone', () => expect(withAlpha('transparent', 0.2)).toBe('transparent'))
})
