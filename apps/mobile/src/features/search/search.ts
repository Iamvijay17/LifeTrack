import { MAX_PAGE_SIZE, SEARCH_MODULES, SOURCE_BY_KIND, normalizeParams, resultFromRow } from '@lifetrack/core/globalSearch'
import { tableClosed } from '@lifetrack/core/moduleLocks'
import { fmtDay } from '@lifetrack/utils'
import { webLinkToScreen, withRecord } from '../../lib/deepLinks'

// Global search on the phone: the same database function (0022) and the same shared rules (@lifetrack/core/globalSearch) as the web app.
// The database ranks and filters; this file asks it, keeps its order, and turns a result into words and a screen to open. No React here.

export interface SearchResult {
  kind: string; id: string; module: string; title: string; snippet: string
  status: string | null; category: string | null; priority: string | null; day: string | null; rank: number; to: string
}
export interface SearchPage { q: string; terms: string[]; total: number; rows: SearchResult[] }
export interface ResultGroup { kind: string; title: string; data: SearchResult[] }
type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>

/** One request brings the most the function gives; past that the person is asked for a more exact word. */
export const LIMIT = MAX_PAGE_SIZE
/** A phone with a bad signal can leave a request hanging for minutes: past this it counts as failed, so there is something to press. */
export const TIMEOUT_MS = 15_000

/**
 * Leaves out the rows of locked modules. The database already refuses them to a locked session; this also covers rows that arrived just before
 * the lock closed.
 */
export function withoutLocked(page: SearchPage, closed: string[]): SearchPage {
  const rows = page.rows.filter((r) => !closed.includes(r.module) && !tableClosed(closed, SOURCE_BY_KIND[r.kind]?.table))
  return rows.length === page.rows.length ? page : { ...page, rows, total: page.total - (page.rows.length - rows.length) }
}

export async function runSearch(rpc: Rpc, q: string, closed: string[] = []): Promise<SearchPage> {
  const modules = closed.length ? SEARCH_MODULES.map((m) => m.key).filter((k) => !closed.includes(k)) : []
  const p = normalizeParams({ q, modules, limit: LIMIT })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The search took too long. Please try again.')), TIMEOUT_MS) })
  try {
    const r = (await Promise.race([
      rpc('global_search', {
        p_terms: p.terms, p_modules: p.modules, p_from: p.from, p_to: p.to, p_status: p.status, p_category: p.category, p_priority: p.priority,
        p_sort: p.sort, p_limit: p.limit, p_offset: p.offset,
      }),
      late,
    ])) as { rows?: object[]; total?: number } | null
    const rows = (r?.rows ?? []).map(resultFromRow).filter(Boolean) as SearchResult[]
    return withoutLocked({ q, terms: p.terms, total: Number(r?.total) || 0, rows }, closed)
  } finally {
    clearTimeout(timer)
  }
}

/** Results by type. The type holding the best match comes first, and each type keeps the ranking order. */
export function groupResults(rows: SearchResult[]): ResultGroup[] {
  const groups = new Map<string, ResultGroup>()
  for (const r of rows) {
    const g = groups.get(r.kind)
    if (g) g.data.push(r)
    else groups.set(r.kind, { kind: r.kind, title: SOURCE_BY_KIND[r.kind]?.plural ?? r.kind, data: [r] })
  }
  return [...groups.values()]
}

/** The phone screen a result opens: its module, with the record to open on it (see useOpenRecord). A journal entry is found by its day. */
export const routeOf = (r: SearchResult): string => withRecord(r.kind === 'journal' && r.day ? `/module/notes?date=${r.day}` : webLinkToScreen(r.to), r.kind, r.id)

/** "in_progress" → "In progress". */
const prettify = (v: string) => { const s = v.replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1) }

/** The small line under a result: its date, status, category and priority, whichever it has. */
export function detailsOf(r: SearchResult): string[] {
  const words = [r.status, r.category].filter((v): v is string => !!v).map(prettify)
  return [...new Set([r.day ? fmtDay(r.day, 'd MMM yyyy') : '', ...words, r.priority ? `${prettify(r.priority)} priority` : ''])].filter(Boolean)
}

/** What a screen reader says for a result. */
export const labelOf = (r: SearchResult): string => [`${SOURCE_BY_KIND[r.kind]?.label ?? r.kind}: ${r.title}`, ...detailsOf(r)].join(', ')
