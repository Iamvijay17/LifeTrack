import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clampPageSize } from '@lifetrack/core/pagination'

// services/platform.js is the browser's side of audit history, API keys, webhooks, system health, DB performance and feature flags. The page tests mock
// the whole module, so this drives the real one against a recording stand-in for the Supabase client: what each call asks the database for, how it
// pages and filters, and what it does with an error or with no database at all.

const h = vi.hoisted(() => {
  const state = {
    sb: null,
    demo: false,
    log: [],
    result: { data: [], error: null, count: null },
    queue: [],
    rpcResult: { data: null, error: null },
    invokeResult: { data: null, error: null },
    listPage: () => ({ items: [], nextCursor: null }),
  }
  // A query builder: every method records itself and returns the builder; awaiting it gives the next queued result, or `result`.
  state.builder = () => {
    const b = new Proxy(function () {}, {
      get(_, prop) {
        if (prop === 'then') return (res, rej) => Promise.resolve(state.queue.length ? state.queue.shift() : state.result).then(res, rej)
        return (...args) => (state.log.push([String(prop), ...args]), b)
      },
    })
    return b
  }
  return state
})
vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return h.sb
  },
  isSupabaseConfigured: true,
  createVerifierClient: () => null,
}))
vi.mock('@/services/demo', () => ({ isDemo: () => h.demo }))
vi.mock('@lifetrack/data', async (orig) => ({ ...(await orig()), listPageSupabase: (...a) => h.listPage(...a) }))

const platform = await import('@/services/platform')
const { onFlagsInvalidated } = await import('@/services/flags')

const calls = (name) => h.log.filter((c) => c[0] === name).map((c) => c.slice(1))
const rpcs = () => calls('rpc')
const rows = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i }))

beforeEach(() => {
  h.demo = false
  h.log = []
  h.queue = []
  h.result = { data: [], error: null, count: null }
  h.rpcResult = { data: 'ok', error: null }
  h.invokeResult = { data: { sent: 1 }, error: null }
  h.listPage = () => ({ items: [], nextCursor: null })
  h.sb = {
    from: (table) => (h.log.push(['from', table]), h.builder()),
    rpc: async (name, args) => (h.log.push(['rpc', name, args]), h.rpcResult),
    functions: { invoke: async (name, opts) => (h.log.push(['invoke', name, opts]), h.invokeResult) },
  }
})

describe('when there is no database to talk to', () => {
  it('says so in demo mode and in the in-browser dev mode, and tells the pages which', async () => {
    h.demo = true
    expect(platform.platformAvailable()).toBe(false)
    const demo = await platform.listApiKeys().catch((e) => e)
    expect(demo).toBeInstanceOf(platform.PlatformUnavailable)
    expect(demo).toMatchObject({ name: 'PlatformUnavailable', reason: 'demo' })
    expect(demo.message).toMatch(/demo mode/)

    h.demo = false
    h.sb = null
    expect(platform.platformAvailable()).toBe(false)
    const local = await platform.systemOverview().catch((e) => e)
    expect(local).toMatchObject({ name: 'PlatformUnavailable', reason: 'local' })
    expect(local.message).toMatch(/Supabase project/)
  })
  it('is available with a database outside demo mode', () => {
    expect(platform.platformAvailable()).toBe(true)
  })
})

describe('audit history', () => {
  it('asks for one page, newest first, with every filter applied and the search made safe', async () => {
    h.result = { data: rows(2), error: null, count: 42 }
    const out = await platform.listAuditEvents({
      filters: {
        actions: ['update'],
        entities: ['tasks'],
        source: 'web',
        recordId: 'r1',
        from: '2026-11-01',
        to: '2026-12-01',
        search: ' 50%,(a) ',
      },
      page: 2,
      pageSize: 10,
    })
    expect(out).toEqual({ rows: rows(2), total: 42 })
    expect(calls('from')).toEqual([['audit_events']])
    expect(calls('in')).toEqual([
      ['action', ['update']],
      ['entity', ['tasks']],
    ])
    expect(calls('eq')).toEqual([
      ['source', 'web'],
      ['record_id', 'r1'],
    ])
    expect(calls('gte')).toEqual([['occurred_at', '2026-11-01']])
    expect(calls('lt')).toEqual([['occurred_at', '2026-12-01']])
    // % , ( ) and \ are what could break out of the filter string: they become spaces.
    const [or] = calls('or')[0]
    expect(or).toBe('summary.ilike.%50   a %,record_id.ilike.%50   a %,entity.ilike.%50   a %,request_id.ilike.%50   a %')
    expect(calls('order')).toEqual([
      ['occurred_at', { ascending: false }],
      ['seq', { ascending: false }],
    ])
    expect(calls('range')).toEqual([[20, 29]])
  })
  it('uses the defaults, never asks for more than the page cap, and counts the rows when the database gives no total', async () => {
    h.result = { data: rows(3), error: null, count: null }
    expect(await platform.listAuditEvents()).toEqual({ rows: rows(3), total: 3 })
    expect(calls('range')).toEqual([[0, 24]])
    expect(calls('or')).toEqual([]) // no search, no filter string

    h.log = []
    await platform.listAuditEvents({ pageSize: 100000 })
    expect(calls('range')[0]).toEqual([0, clampPageSize(100000) - 1])

    h.log = []
    await platform.listAuditEvents({ filters: { search: '   ' } })
    expect(calls('or')).toEqual([]) // only spaces is no search
  })
  it('turns a database error into a readable one', async () => {
    h.result = { data: null, error: { message: 'boom' }, count: null }
    await expect(platform.listAuditEvents()).rejects.toThrow('boom')
  })

  it('exports a searched history page by page until a short page, and stops at the limit', async () => {
    h.queue = [
      { data: rows(100), error: null, count: 130 },
      { data: rows(30, 100), error: null, count: 130 },
    ]
    const all = await platform.exportAuditEvents({ search: 'milk' })
    expect(all).toHaveLength(130)
    expect(calls('range')).toEqual([
      [0, 99],
      [100, 199],
    ])

    h.log = []
    h.queue = [
      { data: rows(100), error: null, count: 500 },
      { data: rows(100, 100), error: null, count: 500 },
      { data: rows(100, 200), error: null, count: 500 },
    ]
    expect(await platform.exportAuditEvents({ recordId: 'r1' }, 150)).toHaveLength(150)
    expect(calls('range')).toHaveLength(2) // the third page is never asked for
  })
  it('exports an unsearched history by cursor, so later pages cost the same as the first', async () => {
    const pages = [
      { items: [{ id: 1 }, { id: 2 }], nextCursor: 'c1' },
      { items: [{ id: 3 }], nextCursor: null },
    ]
    h.listPage = vi.fn(async () => pages.shift())
    const out = await platform.exportAuditEvents({ actions: ['delete'], entities: ['tasks'], source: 'web', from: 'F', to: 'T' })
    expect(out).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])
    expect(h.listPage).toHaveBeenCalledTimes(2)
    expect(h.listPage.mock.calls[0][1]).toBe('audit_events')
    expect(h.listPage.mock.calls[0][2]).toEqual({
      pageSize: 100,
      count: false,
      filters: { action: ['delete'], entity: ['tasks'], source: 'web' },
      from: 'F',
      to: 'T',
      cursor: null,
    })
    expect(h.listPage.mock.calls[1][2].cursor).toBe('c1')

    // the limit cuts the walk short
    h.listPage = vi.fn(async () => ({ items: rows(3), nextCursor: 'more' }))
    expect(await platform.exportAuditEvents({}, 5)).toHaveLength(5)
    expect(h.listPage).toHaveBeenCalledTimes(2)
  })

  it('restores, verifies and erases through the database functions', async () => {
    expect(await platform.previewRestore('e1')).toBe('ok')
    await platform.applyRestore('e1')
    await platform.verifyAuditChain()
    await platform.eraseAuditHistory()
    expect(rpcs()).toEqual([
      ['audit_restore', { p_event: 'e1', p_apply: false }],
      ['audit_restore', { p_event: 'e1', p_apply: true }],
      ['audit_verify_chain', { p_limit: 5000 }],
      ['erase_my_audit_history', undefined],
    ])
  })
  it('names a refused call in plain words', async () => {
    h.rpcResult = { data: null, error: { message: 'denied', code: '42501' } }
    await expect(platform.eraseAuditHistory()).rejects.toThrow(/permission/)
  })
})

describe('API keys', () => {
  it('lists, creates with defaults or with everything given, updates, revokes and reads usage', async () => {
    h.result = { data: rows(2), error: null }
    expect(await platform.listApiKeys()).toEqual(rows(2))
    expect(calls('from')).toEqual([['api_keys']])
    expect(calls('order')).toEqual([['created_at', { ascending: false }]])

    await platform.createApiKey({ name: 'CI', scopes: ['read'] })
    await platform.createApiKey({ name: 'Bot', description: 'nightly', scopes: ['read', 'write'], expiresDays: 30, rateLimit: 120 })
    await platform.updateApiKey('k1', { name: 'CI 2', rateLimit: 90 })
    await platform.updateApiKey('k1', { name: 'CI 3', description: 'd', rateLimit: 10 })
    await platform.revokeApiKey('k1')
    await platform.apiUsage()
    await platform.apiUsage(30)
    expect(rpcs()).toEqual([
      ['create_api_key', { p_name: 'CI', p_description: '', p_scopes: ['read'], p_expires_days: null, p_rate_limit: 60 }],
      ['create_api_key', { p_name: 'Bot', p_description: 'nightly', p_scopes: ['read', 'write'], p_expires_days: 30, p_rate_limit: 120 }],
      ['update_api_key', { p_id: 'k1', p_name: 'CI 2', p_description: '', p_rate_limit: 90 }],
      ['update_api_key', { p_id: 'k1', p_name: 'CI 3', p_description: 'd', p_rate_limit: 10 }],
      ['revoke_api_key', { p_id: 'k1' }],
      ['api_usage_summary', { p_days: 14 }],
      ['api_usage_summary', { p_days: 30 }],
    ])
  })
  it('pages the request log, optionally for one key and only the failures', async () => {
    h.result = { data: rows(4), error: null, count: 9 }
    expect(await platform.listApiRequests({ keyId: 'k1', onlyErrors: true, page: 1, pageSize: 5 })).toEqual({ rows: rows(4), total: 9 })
    expect(calls('eq')).toEqual([['key_id', 'k1']])
    expect(calls('gte')).toEqual([['status', 400]])
    expect(calls('range')).toEqual([[5, 9]])

    h.log = []
    h.result = { data: rows(4), error: null, count: null }
    expect(await platform.listApiRequests()).toEqual({ rows: rows(4), total: 4 })
    expect(calls('eq')).toEqual([])
    expect(calls('range')).toEqual([[0, 24]])
  })
  it('turns a database error into a readable one', async () => {
    h.result = { data: null, error: { message: 'no such table' } }
    await expect(platform.listApiRequests()).rejects.toThrow('no such table')
    await expect(platform.listApiKeys()).rejects.toThrow('no such table')
  })
})

describe('webhooks', () => {
  it('lists and manages endpoints with sensible defaults', async () => {
    h.result = { data: rows(1), error: null }
    expect(await platform.listWebhooks()).toEqual(rows(1))
    expect(calls('from')).toEqual([['webhook_endpoints']])

    await platform.createWebhook({ url: 'https://x.test/h', events: ['task.created'] })
    await platform.createWebhook({ url: 'https://x.test/h', description: 'd', events: ['*'], timeoutMs: 8000, maxAttempts: 3 })
    await platform.updateWebhook('w1', { url: 'https://y.test', events: ['a'], enabled: false, timeoutMs: 4000, maxAttempts: 2 })
    await platform.updateWebhook('w1', { url: 'https://y.test', description: 'x', events: ['a'], enabled: true })
    await platform.deleteWebhook('w1')
    await platform.rotateWebhookSecret('w1')
    await platform.retryDelivery('d1')
    expect(rpcs()).toEqual([
      [
        'create_webhook_endpoint',
        { p_url: 'https://x.test/h', p_description: '', p_events: ['task.created'], p_timeout_ms: 5000, p_max_attempts: 6 },
      ],
      [
        'create_webhook_endpoint',
        { p_url: 'https://x.test/h', p_description: 'd', p_events: ['*'], p_timeout_ms: 8000, p_max_attempts: 3 },
      ],
      [
        'update_webhook_endpoint',
        {
          p_id: 'w1',
          p_url: 'https://y.test',
          p_description: '',
          p_events: ['a'],
          p_enabled: false,
          p_timeout_ms: 4000,
          p_max_attempts: 2,
        },
      ],
      [
        'update_webhook_endpoint',
        {
          p_id: 'w1',
          p_url: 'https://y.test',
          p_description: 'x',
          p_events: ['a'],
          p_enabled: true,
          p_timeout_ms: undefined,
          p_max_attempts: undefined,
        },
      ],
      ['delete_webhook_endpoint', { p_id: 'w1' }],
      ['rotate_webhook_secret', { p_id: 'w1' }],
      ['retry_webhook_delivery', { p_id: 'd1' }],
    ])
  })
  it("pages deliveries, optionally for one endpoint and one status, and reads one delivery's attempts", async () => {
    h.result = { data: rows(2), error: null, count: 12 }
    expect(await platform.listDeliveries({ endpointId: 'w1', status: 'failed', page: 2, pageSize: 5 })).toEqual({
      rows: rows(2),
      total: 12,
    })
    expect(calls('eq')).toEqual([
      ['endpoint_id', 'w1'],
      ['status', 'failed'],
    ])
    expect(calls('range')).toEqual([[10, 14]])

    h.log = []
    h.result = { data: rows(2), error: null, count: null }
    expect(await platform.listDeliveries()).toEqual({ rows: rows(2), total: 2 })
    expect(calls('eq')).toEqual([])
    expect(calls('range')).toEqual([[0, 19]])

    h.log = []
    h.result = { data: rows(3), error: null }
    expect(await platform.listAttempts('d1')).toEqual(rows(3))
    expect(calls('from')).toEqual([['webhook_attempts']])
    expect(calls('eq')).toEqual([['delivery_id', 'd1']])
    expect(calls('order')).toEqual([['attempt']])

    h.result = { data: null, error: { message: 'gone' } }
    await expect(platform.listDeliveries()).rejects.toThrow('gone')
    await expect(platform.listAttempts('d1')).rejects.toThrow('gone')
    await expect(platform.listWebhooks()).rejects.toThrow('gone')
  })
  it('asks the sender to flush now, and says so when it is not deployed', async () => {
    expect(await platform.deliverNow()).toEqual({ sent: 1 })
    expect(calls('invoke')).toEqual([['webhook-dispatch', { body: { action: 'flush' } }]])

    h.invokeResult = { data: null, error: { message: 'FunctionsFetchError' } }
    const err = await platform.deliverNow().catch((e) => e)
    expect(err.code).toBe('unreachable')
    expect(err.message).toMatch(/not reachable/)
  })
  it('queues a test delivery and then flushes', async () => {
    expect(await platform.sendTest('w1')).toEqual({ sent: 1 })
    expect(h.log.map((c) => c[0])).toEqual(['rpc', 'invoke'])
    expect(rpcs()).toEqual([['queue_webhook_test', { p_id: 'w1' }]])
  })
})

describe('administrator pages', () => {
  it('knows who is an administrator, and treats any failure as "not one"', async () => {
    h.rpcResult = { data: true, error: null }
    expect(await platform.isPlatformAdmin()).toBe(true)
    h.rpcResult = { data: false, error: null }
    expect(await platform.isPlatformAdmin()).toBe(false)
    h.rpcResult = { data: null, error: { message: 'x' } }
    expect(await platform.isPlatformAdmin()).toBe(false)

    h.log = []
    h.demo = true
    expect(await platform.isPlatformAdmin()).toBe(false)
    expect(rpcs()).toEqual([]) // no question is even asked
  })
  it('reads system health', async () => {
    await platform.systemOverview()
    await platform.systemMetrics()
    await platform.systemMetrics(6)
    await platform.systemErrors()
    await platform.systemErrors({ category: 'api', page: 2, pageSize: 5 })
    expect(rpcs()).toEqual([
      ['admin_system_overview', undefined],
      ['admin_system_metrics', { p_hours: 24 }],
      ['admin_system_metrics', { p_hours: 6 }],
      ['admin_system_errors', { p_limit: 20, p_offset: 0, p_category: null }],
      ['admin_system_errors', { p_limit: 5, p_offset: 10, p_category: 'api' }],
    ])
  })
  it('reads database performance, and shares one expensive answer between everyone who asks within its freshness', async () => {
    await platform.dbOverview()
    await platform.dbQueryReport(6)
    expect(rpcs()).toEqual([
      ['admin_db_overview', { p_hours: 24 }],
      ['admin_db_query_report', { p_hours: 6 }],
    ])

    h.log = []
    await platform.dbOverviewCached(101)
    await platform.dbOverviewCached(101)
    await platform.dbQueryReportCached(101)
    await platform.dbQueryReportCached(101)
    expect(rpcs().map((r) => r[0])).toEqual(['admin_db_overview', 'admin_db_query_report'])
    await platform.dbOverviewCached(101, { force: true })
    await platform.dbQueryReportCached(101, { force: true })
    expect(rpcs()).toHaveLength(4)
    expect(platform.dbCacheStats()).toMatchObject({ hits: expect.any(Number), misses: expect.any(Number) })
  })
})

describe('feature flags and experiments', () => {
  it('sends each change with its defaults, and makes this browser ask for its flags again afterwards', async () => {
    const seen = vi.fn()
    const off = onFlagsInvalidated(seen)
    await platform.createFlag({ key: 'k', name: 'N' })
    await platform.createFlag({ key: 'k2', name: 'N2', description: 'd', kind: 'ops', module: 'finance', defaultValue: 1 })
    await platform.updateFlag('k', { name: 'N3' })
    await platform.updateFlag('k', { name: 'N4', description: 'd', module: 'health' })
    await platform.setFlagEnv('k', 'production', { enabled: true })
    await platform.setFlagEnv('k', 'staging', { enabled: false }, 'why')
    await platform.archiveFlag('k', true)
    await platform.archiveFlag('k', false, 'back')
    await platform.rollbackFlag('h1')
    await platform.rollbackFlag('h2', 'oops')
    await platform.setControls({ killed: true }, 'incident')
    await platform.setExperimentStatus('x', 'running')
    await platform.setExperimentStatus('x', 'stopped', 'done')
    expect(seen).toHaveBeenCalledTimes(13)
    off()
    expect(rpcs()).toEqual([
      ['admin_flag_create', { p_key: 'k', p_name: 'N', p_description: '', p_kind: 'release', p_module: null, p_default: false }],
      ['admin_flag_create', { p_key: 'k2', p_name: 'N2', p_description: 'd', p_kind: 'ops', p_module: 'finance', p_default: true }],
      ['admin_flag_update', { p_key: 'k', p_name: 'N3', p_description: '', p_module: null }],
      ['admin_flag_update', { p_key: 'k', p_name: 'N4', p_description: 'd', p_module: 'health' }],
      ['admin_flag_env_set', { p_key: 'k', p_env: 'production', p_patch: { enabled: true }, p_reason: '' }],
      ['admin_flag_env_set', { p_key: 'k', p_env: 'staging', p_patch: { enabled: false }, p_reason: 'why' }],
      ['admin_flag_archive', { p_key: 'k', p_archived: true, p_reason: '' }],
      ['admin_flag_archive', { p_key: 'k', p_archived: false, p_reason: 'back' }],
      ['admin_flag_rollback', { p_history_id: 'h1', p_reason: '' }],
      ['admin_flag_rollback', { p_history_id: 'h2', p_reason: 'oops' }],
      ['admin_controls_set', { p_patch: { killed: true }, p_reason: 'incident' }],
      ['admin_experiment_set_status', { p_key: 'x', p_status: 'running', p_reason: '' }],
      ['admin_experiment_set_status', { p_key: 'x', p_status: 'stopped', p_reason: 'done' }],
    ])
  })
  it('does not drop the flags when the change itself failed', async () => {
    const seen = vi.fn()
    const off = onFlagsInvalidated(seen)
    h.rpcResult = { data: null, error: { message: 'not allowed' } }
    await expect(platform.createFlag({ key: 'k', name: 'N' })).rejects.toThrow('not allowed')
    expect(seen).not.toHaveBeenCalled()
    off()
  })
  it('reads flags, history and experiments, and saves an experiment', async () => {
    await platform.adminFlags()
    await platform.flagHistory()
    await platform.flagHistory({ key: 'k', page: 2, pageSize: 5 })
    await platform.adminExperiments()
    await platform.experimentResults('x')
    await platform.saveExperiment({ key: 'x', flagKey: 'k', name: 'X', traffic: 50, variants: [{ key: 'a' }] })
    await platform.saveExperiment({ key: 'y', flagKey: 'k', name: 'Y', hypothesis: 'h', traffic: 10, variants: [], primaryEvent: 'signup' })
    expect(rpcs()).toEqual([
      ['admin_flags', undefined],
      ['admin_flag_history', { p_key: null, p_limit: 20, p_offset: 0 }],
      ['admin_flag_history', { p_key: 'k', p_limit: 5, p_offset: 10 }],
      ['admin_experiments', undefined],
      ['admin_experiment_results', { p_key: 'x' }],
      [
        'admin_experiment_save',
        {
          p_key: 'x',
          p_flag_key: 'k',
          p_name: 'X',
          p_hypothesis: '',
          p_traffic: 50,
          p_variants: [{ key: 'a' }],
          p_primary_event: 'conversion',
        },
      ],
      [
        'admin_experiment_save',
        { p_key: 'y', p_flag_key: 'k', p_name: 'Y', p_hypothesis: 'h', p_traffic: 10, p_variants: [], p_primary_event: 'signup' },
      ],
    ])
  })
})
