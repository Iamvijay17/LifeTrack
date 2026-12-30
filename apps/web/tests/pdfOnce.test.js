import { describe, expect, it, vi } from 'vitest'
import { renderPdfDocument } from '@/services/pdf/engine'
import { testFontBytes } from './pdfFonts'

// Every time the font library is asked which glyphs a text needs, by font.
const asked = vi.hoisted(() => [])
vi.mock('@pdf-lib/fontkit', async (original) => {
  const { default: fontkit } = await original()
  const create = (bytes) => {
    const font = fontkit.create(bytes)
    const layout = font.layout.bind(font)
    const mine = []
    asked.push(mine)
    font.layout = (text, ...rest) => (mine.push(text), layout(text, ...rest))
    return font
  }
  return { default: { create } }
})

describe('PDF engine: the work for a text', () => {
  it('is done once, however often the text is measured and printed', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => [`${(i % 7) + 1} Nov`, 'Read ₹ 20 pages', '1 h 20 min'])
    await renderPdfDocument(
      {
        title: 'Once',
        blocks: [
          { type: 'text', text: 'A line that is broken over the width of the page, then drawn. '.repeat(6) },
          { type: 'table', columns: [{ label: 'Day' }, { label: 'What' }, { label: 'Time' }], rows },
        ],
      },
      testFontBytes(),
    )
    expect(asked).toHaveLength(4) // each font file is read once, too
    expect(asked[0].length).toBeGreaterThan(10)
    for (const texts of asked) expect(texts).toHaveLength(new Set(texts).size)
  }, 60_000)
})
