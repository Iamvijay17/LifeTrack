import '@testing-library/jest-dom/vitest'
import { describe, it, expect } from 'vitest'
import { parseBlocks } from '@/lib/markdown'
import { searchData } from '@/features/command/model'
import { parseTags } from '@/domain/notes'
import { plural, pluralWord } from '@/lib/format'
import { fromWeekStart, weekdayPlural } from '@/features/insights/format'
import { lowerFirst, midSentence } from '@/features/notifications/notificationFormat'
import { count } from '@/components/context-menu/helpers'

const D = '2026-11-02' // a Monday

describe('markdown', () => {
  it('parses blocks and checklists', () => {
    const b = parseBlocks('# Title\n\nhello **world**\n\n- a\n- [x] done\n- [ ] todo\n\n> quote\n\n```\ncode\n```')
    expect(b.map((x) => x.type)).toEqual(['h', 'p', 'ul', 'quote', 'code'])
    expect(b[2].items).toEqual([{ text: 'a' }, { text: 'done', checked: true }, { text: 'todo', checked: false }])
  })
})

describe('search & tags', () => {
  it('finds across modules and pages, case-insensitively', () => {
    const data = {
      tasks: [{ id: 't', title: 'Read React docs', due_date: D }],
      notes: [{ id: 'n', title: 'Ideas', body: 'react hooks', category: 'Learning', tags: [] }],
      goals: [{ id: 'g', title: 'Ship', notes: '' }],
      job_applications: [],
      habits: [],
      transactions: [],
    }
    const groups = searchData('REACT', data)
    expect(groups.map((g) => g.title)).toEqual(['Tasks', 'Notes'])
    expect(searchData('focus', data)[0].items[0].to).toBe('/focus')
    expect(searchData('   ', data)).toEqual([])
  })
  it('normalises tags', () => {
    expect(parseTags('#React, react , Interview,,')).toEqual(['react', 'interview'])
  })
})

describe('plural', () => {
  it('handles nouns ending in a consonant + y ("entries", not "entrys") and leaves the rest alone', () => {
    expect([plural(1, 'entry'), plural(2, 'entry'), plural(0, 'category')]).toEqual(['1 entry', '2 entries', '0 categories'])
    expect([plural(3, 'day'), plural(2, 'key'), plural(2, 'task'), plural(1, 'task')]).toEqual(['3 days', '2 keys', '2 tasks', '1 task'])
    expect(pluralWord('check-in')).toBe('check-ins')
    expect(count(2, 'entry')).toBe('2 entries') // the context menus' bulk wording
  })
})

describe('days, inside a chart and inside a sentence', () => {
  it("a week's rows start on the day the person's week starts", () => {
    const rows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    expect(fromWeekStart(rows, 1)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    expect(fromWeekStart(rows, 0)).toEqual(rows)
    expect(weekdayPlural(6)).toBe('Saturdays')
  })
  it('keep the capitals that belong to a name', () => {
    expect(midSentence('Tomorrow, 8:00 AM')).toBe('tomorrow, 8:00 AM')
    expect(midSentence('Mon 21 Dec, 8:00 AM')).toBe('Mon 21 Dec, 8:00 AM')
    expect(lowerFirst('Weekdays (Mon to Fri)')).toBe('weekdays (Mon to Fri)')
  })
  it('the search window says days and statuses in words', () => {
    const groups = searchData('read', {
      tasks: [{ id: 't', title: 'Read', due_date: D }],
      goals: [{ id: 'g', title: 'Read more', status: 'active' }],
    })
    const sub = (title) => groups.find((g) => g.title === title).items[0].sub
    expect([sub('Tasks'), sub('Goals')]).toEqual(['2 Nov 2026', 'Active'])
  })
})
