import { cleanup, render } from '@testing-library/react-native'

// "3 overdue tasks" must stop saying so on the phone once they are done, even with the web app closed.

const mockRead = jest.fn(async (..._a: unknown[]) => {})
const mockRefresh = jest.fn(async (..._a: unknown[]) => {})
let mockTables: Record<string, unknown[]> = {}
let mockFetchedAt = Date.now()

jest.mock('../src/data/client', () => ({
  api: { markNotificationRead: (n: unknown) => mockRead(n), refreshNotification: (n: unknown, p: unknown) => mockRefresh(n, p) },
  queryClient: { getQueryState: () => ({ status: 'success', dataUpdatedAt: mockFetchedAt }) },
}))
jest.mock('../src/data/useTable', () => ({ useTable: (t: string) => ({ rows: mockTables[t] ?? [] }) }))
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: { notification_prefs: {}, timezone: 'Asia/Kolkata' }, row: { user_id: 'u' } }) }))

import { useSettleSources } from '../src/features/notifications/useSettleSources'

function Probe() {
  useSettleSources()
  return null
}
const overdue = (id: string) => ({ id, dedupe_key: 'src:tasks-overdue:2000-01-01', title: '3 overdue tasks', body: '', read_at: null, dismissed_at: null, created_at: '2000-01-01T00:00:00Z' })

beforeEach(() => { mockRead.mockClear(); mockRefresh.mockClear(); mockFetchedAt = Date.now() })
afterEach(async () => { await cleanup() })

describe('useSettleSources', () => {
  it('marks an overdue notification read when no task is overdue', async () => {
    mockTables = { notifications: [overdue('a')], tasks: [{ id: 't', title: 'x', status: 'done', due_date: '2000-01-01' }] }
    await render(<Probe />)
    expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
  })

  it('does not judge a notification by rows read before it was raised', async () => {
    mockFetchedAt = Date.parse('1999-01-01T00:00:00Z')
    mockTables = { notifications: [overdue('b')], tasks: [] }
    await render(<Probe />)
    expect(mockRead).not.toHaveBeenCalled()
  })
})
