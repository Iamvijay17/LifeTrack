import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { downloadPdf, renderPdf } from '@/services/pdf'
import { loadFontBytes } from '@/services/pdf/fonts'
import { testFontBytes } from './pdfFonts'

// The other PDF tests hand the engine its font bytes. This is the path the app takes: the bundled Inter files are fetched through the bundler's
// URLs (served here from disk), and the finished bytes are handed to the browser as a download.

const order = ['latin-400', 'latin-ext-400', 'latin-600', 'latin-ext-600'] // the order loadFontBytes returns them in
const files = testFontBytes()
const bodyOf = (i) => files[i].buffer.slice(files[i].byteOffset, files[i].byteOffset + files[i].byteLength)
const serveFonts = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const i = order.findIndex((n) => String(url).includes(`inter-${n}-normal`))
      return { ok: i >= 0, status: i >= 0 ? 200 : 404, arrayBuffer: async () => bodyOf(i) }
    }),
  )

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the bundled report fonts', () => {
  it('are fetched as four files, regular then bold, each a latin file and a latin-ext file', async () => {
    serveFonts()
    const bytes = await loadFontBytes()
    expect(bytes).toHaveLength(4)
    bytes.forEach((b, i) => {
      expect(b).toBeInstanceOf(Uint8Array)
      expect(b.length).toBe(files[i].length)
    })
    expect(fetch).toHaveBeenCalledTimes(4)
  })
  it('say which status the font request failed with', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 503 })),
    )
    await expect(loadFontBytes()).rejects.toThrow('The report font could not be loaded (503).')
  })
})

describe('renderPdf', () => {
  it('loads the bundled fonts itself when the caller gives none', async () => {
    serveFonts()
    const bytes = await renderPdf({ title: 'Fonts from the bundle', blocks: [{ type: 'text', text: '₹ 1,200 · café' }] })
    expect(fetch).toHaveBeenCalledTimes(4)
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(1)
    expect(doc.getTitle()).toBe('Fonts from the bundle')
  })
  it('does not fetch anything when the caller brings its own fonts', async () => {
    serveFonts()
    const bytes = await renderPdf({ title: 'Own fonts', blocks: [{ type: 'text', text: 'hello' }] }, { fontBytes: files })
    expect(fetch).not.toHaveBeenCalled()
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Own fonts')
  })
})

describe('downloadPdf', () => {
  let link
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:report')
    URL.revokeObjectURL = vi.fn()
    link = null
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      link = { href: this.href, download: this.download, attached: document.body.contains(this) }
    })
  })
  it('clicks a temporary link with the file name, removes it, and frees the object URL a minute later', () => {
    vi.useFakeTimers()
    downloadPdf('report.pdf', new Uint8Array([1, 2, 3]))
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
    expect(link).toEqual({ href: 'blob:report', download: 'report.pdf', attached: true })
    expect(document.querySelector('a[download]')).toBeNull() // gone again straight away
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60000)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:report')
  })
})
