import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { MCP_DEFAULT_TOOLS, MCP_TOOLS } from '@lifetrack/core/mcpCatalog'
import { freshBackend, renderApp, signedInUser } from './components/helpers'
import { pickOption } from './pickers'

// The MCP screens: Settings -> Integrations -> MCP Server, and the consent page an AI app's sign-in lands on. The service's own behaviour is
// covered by mcpService.test.js; here the calls that would reach the database are stood in for, and the pure ones (server and connection state,
// the endpoint) are the real ones.

const svc = vi.hoisted(() => ({
  platformAvailable: vi.fn(() => true),
  getMcpOverview: vi.fn(),
  listMcpActivity: vi.fn(),
  setMcpEnabled: vi.fn(),
  setConnectionTools: vi.fn(),
  revokeConnection: vi.fn(),
  revokeAllConnections: vi.fn(),
  createMcpToken: vi.fn(),
  rotateMcpToken: vi.fn(),
  clearMcpActivity: vi.fn(),
  getAuthRequest: vi.fn(),
  approveAuthRequest: vi.fn(),
  denyAuthRequest: vi.fn(),
}))
vi.mock('sonner', async (orig) => ({
  ...(await orig()),
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), dismiss: vi.fn() }),
}))
vi.mock('@/services/mcp', async (orig) => ({ ...(await orig()), ...svc }))

const { default: McpPage } = await import('@/features/mcp/McpPage')
const { default: ConsentPage, leave } = await import('@/features/mcp/ConsentPage')
const { ConfirmProvider } = await import('@/components/shared/Confirm')
const { toast } = await import('sonner')
const { pageTitle } = await import('@/lib/nav')

const ID = '0b8f6b1e-2c3d-4e5f-8a9b-0c1d2e3f4a5b'
const TOKEN = 'lt_mcp_pt_' + 'Q'.repeat(43)
const WRITES = MCP_TOOLS.filter((t) => t.access === 'write').map((t) => t.name)

let location
const Where = () => {
  location = useLocation()
  return null
}
const open = (url = '/integrations/mcp', Page = McpPage) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <ConfirmProvider>
        <Page />
        <Where />
      </ConfirmProvider>
    </MemoryRouter>,
  )
const openConsent = (query = `?request=${ID}`) => open(`/mcp/authorize${query}`, ConsentPage)

const overview = (o) => ({ enabled: true, status: null, connections: [], lastConnection: null, lastActivity: null, ...o })
const server = (o) => ({
  public_url: 'https://mcp.example.com/',
  version: '1.4.0',
  transport: 'streamable-http',
  last_seen_at: new Date().toISOString(),
  ...o,
})
const connection = (o) => ({
  id: 'c1',
  kind: 'token',
  name: 'Inspector',
  redirect_host: '',
  tools: ['get_goals', 'get_habits', 'create_task'],
  created_at: '2026-12-01T00:00:00Z',
  expires_at: '2099-01-01T00:00:00Z',
  revoked_at: null,
  authorized_at: null,
  last_used_at: null,
  request_count: 0,
  ...o,
})
const oauth = (o) =>
  connection({
    id: 'c2',
    kind: 'oauth',
    name: 'ChatGPT',
    redirect_host: 'chatgpt.com',
    expires_at: null,
    authorized_at: '2026-12-02T00:00:00Z',
    ...o,
  })
const entry = (o) => ({
  id: 1,
  client_name: 'ChatGPT',
  name: 'get_goals',
  kind: 'tool',
  operation: 'read',
  status: 'ok',
  error_code: null,
  detail: '',
  duration_ms: 4,
  created_at: '2026-12-17T09:00:00Z',
  ...o,
})
const request = (o) => ({
  id: ID,
  client_name: 'ChatGPT',
  redirect_uri: 'https://chatgpt.com/connector/oauth/abc',
  expires_at: '2099-01-01T00:00:00Z',
  enabled: true,
  ...o,
})

const show = (data) => svc.getMcpOverview.mockResolvedValue(overview(data))
const fact = (label) => screen.getByText(label, { selector: 'dt' }).nextElementSibling
const dialog = () => screen.findByRole('dialog')
const noDialog = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const box = (scope, name) => scope.getByRole('checkbox', { name })
const theSwitch = () => screen.findByRole('switch', { name: 'Allow AI apps to connect to my account' })

beforeEach(() => {
  vi.restoreAllMocks()
  Object.values(svc).forEach((f) => f.mockReset())
  for (const f of [toast, toast.error, toast.success]) f.mockClear()
  svc.platformAvailable.mockReturnValue(true)
  show()
  svc.listMcpActivity.mockResolvedValue({ rows: [], total: 0 })
  svc.getAuthRequest.mockResolvedValue(request())
})

describe('the page', () => {
  it('opens on the overview, moves between its sections and keeps the section in the address', async () => {
    const user = userEvent.setup()
    open()
    expect(screen.getByRole('heading', { name: 'MCP Server' })).toBeInTheDocument()
    await theSwitch()
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('tab', { name: 'Connections' }))
    expect(await screen.findByText('Nothing is connected')).toBeInTheDocument()
    expect(location.search).toBe('?tab=connections')
    await user.click(screen.getByRole('tab', { name: 'Activity' }))
    expect(await screen.findByText('No activity yet')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Overview' }))
    expect(location.search).toBe('')
  })

  it('treats an unknown section as the overview', async () => {
    open('/integrations/mcp?tab=nonsense')
    await theSwitch()
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
  })

  it('says when it needs a server, and asks the database nothing', () => {
    svc.platformAvailable.mockReturnValue(false)
    open()
    expect(screen.getByText('Needs a Supabase project')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(svc.getMcpOverview).not.toHaveBeenCalled()
  })

  it('shows why it could not load (a missing migration) and tries again', async () => {
    const user = userEvent.setup()
    svc.getMcpOverview.mockRejectedValueOnce(new Error('Run supabase/migrations/0040_mcp_server.sql once, then reload.'))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('0040_mcp_server.sql')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await theSwitch()).toBeInTheDocument()
    expect(svc.getMcpOverview).toHaveBeenCalledTimes(2)
  })
})

describe('the access switch', () => {
  it('turns on at once and reloads', async () => {
    const user = userEvent.setup()
    show({ enabled: false })
    open()
    const toggle = await theSwitch()
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('Off. No app can read or change anything.')).toBeInTheDocument()
    show({ enabled: true })
    await user.click(toggle)
    expect(await screen.findByText('On. Only apps you approve can get in.')).toBeInTheDocument()
    expect(svc.setMcpEnabled).toHaveBeenCalledExactlyOnceWith(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toggle).toHaveAttribute('aria-checked', 'true')
  })

  it('asks before turning off, and does nothing when the person backs out', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await theSwitch())
    let confirm = await dialog()
    expect(confirm).toHaveTextContent('Turn off MCP access?')
    expect(confirm).toHaveTextContent('Every connected app and token stops working')
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await noDialog()
    expect(svc.setMcpEnabled).not.toHaveBeenCalled()

    show({ enabled: false })
    await user.click(await theSwitch())
    confirm = await dialog()
    await user.click(within(confirm).getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(svc.setMcpEnabled).toHaveBeenCalledExactlyOnceWith(false))
    expect(await screen.findByText('Off. No app can read or change anything.')).toBeInTheDocument()
  })

  it('reports a refusal and stays as it was', async () => {
    const user = userEvent.setup()
    show({ enabled: false })
    svc.setMcpEnabled.mockRejectedValue(new Error('Unlock LifeTrack first.'))
    open()
    await user.click(await theSwitch())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Unlock LifeTrack first.'))
    expect(await theSwitch()).toHaveAttribute('aria-checked', 'false')
  })
})

describe('server state', () => {
  it('invents nothing when no server has ever checked in', async () => {
    open()
    const state = await screen.findByTestId('server-state')
    expect(state).toHaveTextContent('Not detected')
    expect(state).toHaveTextContent('No MCP server has checked in yet')
    expect(screen.getByText('Shown once the server has checked in.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy URL' })).toBeNull()
    expect(fact('Transport')).toHaveTextContent(/^—$/)
    expect(fact('Server version')).toHaveTextContent(/^—$/)
    expect(fact('Last heartbeat')).toHaveTextContent(/^—$/)
    expect(fact('Authorised connections')).toHaveTextContent(/^0$/)
    expect(fact('Last successful connection')).toHaveTextContent('None yet')
    expect(fact('Last activity')).toHaveTextContent('None yet')
  })

  it('shows a running server with its address, version and latest use', async () => {
    const user = userEvent.setup()
    const { stamp } = await import('@/features/developers/shared')
    const status = server()
    show({
      status,
      connections: [connection(), oauth(), oauth({ id: 'c3', authorized_at: null }), connection({ id: 'c4', expires_at: '2020-01-01' })],
      lastConnection: { name: 'ChatGPT', last_used_at: new Date(Date.now() - 5 * 60_000).toISOString() },
      lastActivity: { name: 'get_goals', status: 'ok', client_name: 'ChatGPT', created_at: new Date().toISOString() },
    })
    open()
    expect(await screen.findByTestId('server-state')).toHaveTextContent('Running')
    expect(screen.getByText('https://mcp.example.com/mcp')).toBeInTheDocument()
    expect(fact('Transport')).toHaveTextContent('Streamable HTTP')
    expect(fact('Server version')).toHaveTextContent('1.4.0')
    expect(fact('Last heartbeat')).toHaveTextContent(stamp(status.last_seen_at))
    expect(fact('Authorised connections')).toHaveTextContent(/^2$/) // the unfinished and the expired one do not count
    expect(fact('Last successful connection')).toHaveTextContent('ChatGPT, 5 min ago')
    expect(fact('Last activity')).toHaveTextContent('get_goals by ChatGPT, just now')
    await user.click(screen.getByRole('button', { name: 'Copy URL' }))
    expect(await navigator.clipboard.readText()).toBe('https://mcp.example.com/mcp')
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })

  it('says a silent server is not responding, and names an app that gave no name "an app"', async () => {
    show({
      status: server({ last_seen_at: '2026-01-01T00:00:00Z', version: '' }),
      lastActivity: { name: 'get_goals', status: 'ok', client_name: '', created_at: new Date().toISOString() },
    })
    open()
    const state = await screen.findByTestId('server-state')
    expect(state).toHaveTextContent('Not responding')
    expect(state).not.toHaveTextContent('Running')
    expect(screen.getByText('https://mcp.example.com/mcp')).toBeInTheDocument()
    expect(fact('Server version')).toHaveTextContent(/^—$/)
    expect(fact('Last activity')).toHaveTextContent('get_goals by an app')
  })

  it('checks again on Refresh and leads to the guide', async () => {
    const user = userEvent.setup()
    open()
    expect(await screen.findByTestId('server-state')).toHaveTextContent('Not detected')
    show({ status: server() })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.getByTestId('server-state')).toHaveTextContent('Running'))
    await user.click(screen.getByRole('button', { name: 'How to connect' }))
    expect(location.search).toBe('?tab=guide')
  })
})

describe('connections', () => {
  const at = '/integrations/mcp?tab=connections'
  const cards = () => screen.findAllByTestId('mcp-connection')

  it('has no token or "revoke all" while access is off', async () => {
    const user = userEvent.setup()
    show({ enabled: false })
    open(at)
    expect(await screen.findByText('Nothing is connected')).toBeInTheDocument()
    expect(screen.getByText('Turn on access above to connect an app or create a token.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New token' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Revoke all access' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'How to connect' }))
    expect(location.search).toBe('?tab=guide')
  })

  it('lists each connection with its state, rights and use', async () => {
    show({
      connections: [
        connection({ request_count: 1, last_used_at: new Date().toISOString() }),
        oauth({ request_count: 7 }),
        oauth({ id: 'c3', name: 'Claude', authorized_at: null, redirect_host: 'claude.ai' }),
        connection({ id: 'c4', name: 'Old', expires_at: '2020-01-01T00:00:00Z' }),
      ],
    })
    open(at)
    const [token, chat, pending, old] = await cards()
    expect(token).toHaveTextContent('Authorised')
    expect(token).toHaveTextContent('Access token · 2 read, 1 write')
    expect(token).toHaveTextContent('· expires ')
    expect(token).toHaveTextContent('last used just now · 1 request')
    expect(token).not.toHaveTextContent('1 requests')
    expect(chat).toHaveTextContent('Signs in with OAuth, returns to chatgpt.com')
    expect(chat).toHaveTextContent('last used never · 7 requests')
    expect(chat).not.toHaveTextContent('expires')
    expect(within(chat).queryByRole('button', { name: 'Regenerate' })).toBeNull() // an OAuth app signs in again instead
    expect(pending).toHaveTextContent('Waiting for the app to finish')
    expect(old).toHaveTextContent('Expired')
  })

  it('keeps existing tokens from being regenerated while access is off, but still lets them be revoked', async () => {
    show({ enabled: false, connections: [connection()] })
    open(at)
    const [card] = await cards()
    expect(within(card).getByRole('button', { name: 'Regenerate' })).toBeDisabled()
    expect(within(card).getByRole('button', { name: 'Revoke' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Revoke all access' })).toBeEnabled()
  })

  it('creates a token, read only by default, and shows it exactly once', async () => {
    const user = userEvent.setup()
    svc.createMcpToken.mockResolvedValue({ token: TOKEN, id: 'c1', expires_at: '2027-01-01T00:00:00Z' })
    open(at)
    await user.click(await screen.findByRole('button', { name: 'New token' }))
    const form = within(await dialog())
    expect(form.getByText(`${MCP_DEFAULT_TOOLS.length} of ${MCP_TOOLS.length} tools, none can change your data`)).toBeInTheDocument()
    expect(box(form, /^Add expense/)).not.toBeChecked()
    expect(box(form, /^Transactions/)).toBeChecked()
    await user.type(form.getByLabelText('Name'), '  Home laptop  ')
    await pickOption(user, form.getByLabelText('Expires'), '30')
    await user.click(box(form, /^Add expense/))
    show({ connections: [connection({ name: 'Home laptop' })] })
    await user.click(form.getByRole('button', { name: 'Create token' }))

    expect(await screen.findByTestId('secret-value')).toHaveTextContent(TOKEN)
    expect(svc.createMcpToken).toHaveBeenCalledExactlyOnceWith({
      name: 'Home laptop',
      tools: MCP_TOOLS.map((t) => t.name).filter((n) => n === 'add_expense' || MCP_DEFAULT_TOOLS.includes(n)),
      days: 30,
    })
    const shown = await dialog()
    expect(shown).toHaveTextContent('Copy the token for “Home laptop” now.')
    expect(shown).toHaveTextContent('cannot be shown again')
    await user.click(within(shown).getByRole('button', { name: 'Copy to clipboard' }))
    expect(await navigator.clipboard.readText()).toBe(TOKEN)
    // Escape does not throw the only copy away.
    await user.keyboard('{Escape}')
    expect(screen.getByTestId('secret-value')).toBeInTheDocument()
    await user.click(within(shown).getByRole('button', { name: 'I have saved it' }))
    await noDialog()
    expect(document.body.textContent).not.toContain(TOKEN)
    expect(await cards()).toHaveLength(1)

    // A second form starts clean, with read access only again.
    await user.click(screen.getByRole('button', { name: 'New token' }))
    const again = within(await dialog())
    expect(again.getByLabelText('Name')).toHaveValue('')
    expect(box(again, /^Add expense/)).not.toBeChecked()
    expect(again.getByLabelText('Expires')).toHavePickerValue('90')
  })

  it('wants a name and at least one permission before it creates anything', async () => {
    const user = userEvent.setup()
    open(at)
    await user.click(await screen.findByRole('button', { name: 'New token' }))
    const form = within(await dialog())
    await user.type(form.getByLabelText('Name'), '   ')
    await user.click(form.getByRole('button', { name: 'Clear all' }))
    await user.click(form.getByRole('button', { name: 'Create token' }))
    expect(await form.findByText('Give the token a name.')).toBeInTheDocument()
    expect(form.getByText('Choose at least one permission.')).toBeInTheDocument()
    expect(svc.createMcpToken).not.toHaveBeenCalled()
    await user.click(form.getByRole('button', { name: 'Cancel' }))
    await noDialog()
    await user.click(screen.getByRole('button', { name: 'New token' }))
    expect(within(await dialog()).queryByText('Give the token a name.')).toBeNull()
  })

  it('keeps the form open when the server refuses the token', async () => {
    const user = userEvent.setup()
    svc.createMcpToken.mockRejectedValue(new Error('You can have at most 10 active tokens. Revoke one first.'))
    open(at)
    await user.click(await screen.findByRole('button', { name: 'New token' }))
    const form = within(await dialog())
    await user.type(form.getByLabelText('Name'), 'One too many')
    await user.click(form.getByRole('button', { name: 'Create token' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You can have at most 10 active tokens. Revoke one first.'))
    expect(form.getByLabelText('Name')).toHaveValue('One too many')
    expect(screen.queryByTestId('secret-value')).toBeNull()
  })

  it('regenerates only after confirmation, and shows the new token once', async () => {
    const user = userEvent.setup()
    show({ connections: [connection()] })
    svc.rotateMcpToken.mockResolvedValue({ token: TOKEN, id: 'c1' })
    open(at)
    await user.click(await screen.findByRole('button', { name: 'Regenerate' }))
    let confirm = await dialog()
    expect(confirm).toHaveTextContent('The old token stops working immediately')
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await noDialog()
    expect(svc.rotateMcpToken).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Regenerate' }))
    confirm = await dialog()
    await user.click(within(confirm).getByRole('button', { name: 'Regenerate' }))
    expect(await screen.findByTestId('secret-value')).toHaveTextContent(TOKEN)
    expect(svc.rotateMcpToken).toHaveBeenCalledExactlyOnceWith('c1')
    expect(await dialog()).toHaveTextContent('“Inspector”')
    await user.click(screen.getByRole('button', { name: 'I have saved it' }))
    await noDialog()
    expect(document.body.textContent).not.toContain(TOKEN)
  })

  it('revokes one connection only after confirmation', async () => {
    const user = userEvent.setup()
    show({ connections: [connection(), oauth()] })
    open(at)
    const [, chat] = await cards()
    await user.click(within(chat).getByRole('button', { name: 'Revoke' }))
    let confirm = await dialog()
    expect(confirm).toHaveTextContent('Revoke “ChatGPT”?')
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await noDialog()
    expect(svc.revokeConnection).not.toHaveBeenCalled()

    show({ connections: [connection()] })
    await user.click(within(chat).getByRole('button', { name: 'Revoke' }))
    confirm = await dialog()
    await user.click(within(confirm).getByRole('button', { name: 'Revoke access' }))
    await waitFor(() => expect(svc.revokeConnection).toHaveBeenCalledExactlyOnceWith('c2'))
    await waitFor(() => expect(screen.getAllByTestId('mcp-connection')).toHaveLength(1))
    expect(toast.success).toHaveBeenCalledWith('Access revoked')
    expect(svc.revokeAllConnections).not.toHaveBeenCalled()
  })

  it('revokes everything only after confirmation', async () => {
    const user = userEvent.setup()
    show({ connections: [connection(), oauth()] })
    open(at)
    await user.click(await screen.findByRole('button', { name: 'Revoke all access' }))
    let confirm = await dialog()
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await noDialog()
    expect(svc.revokeAllConnections).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Revoke all access' }))
    confirm = await dialog()
    show()
    await user.click(within(confirm).getByRole('button', { name: 'Revoke all' }))
    expect(await screen.findByText('Nothing is connected')).toBeInTheDocument()
    expect(svc.revokeAllConnections).toHaveBeenCalledOnce()
    expect(toast.success).toHaveBeenCalledWith('All access revoked')
  })

  it('leaves the list alone when revoking fails', async () => {
    const user = userEvent.setup()
    show({ connections: [connection()] })
    svc.revokeConnection.mockRejectedValue(new Error('That connection was not found, or is already revoked.'))
    open(at)
    await user.click(await screen.findByRole('button', { name: 'Revoke' }))
    await user.click(within(await dialog()).getByRole('button', { name: 'Revoke access' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That connection was not found, or is already revoked.'))
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getAllByTestId('mcp-connection')).toHaveLength(1)
  })
})

describe('permissions', () => {
  const at = '/integrations/mcp?tab=permissions'
  const readOnly = () => connection({ tools: [...MCP_DEFAULT_TOOLS] })

  it('sends someone with no connection to make one', async () => {
    const user = userEvent.setup()
    open(at)
    expect(await screen.findByText('No connections yet')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Go to Connections' }))
    expect(location.search).toBe('?tab=connections')
  })

  it('shows a read-only connection as such, with nothing to save yet', async () => {
    show({ connections: [readOnly()] })
    open(at)
    expect(
      await screen.findByText(`${MCP_DEFAULT_TOOLS.length} of ${MCP_TOOLS.length} tools, none can change your data`),
    ).toBeInTheDocument()
    for (const name of [/^Add expense/, /^Create task/, /^Add sleep log/]) expect(box(screen, name)).not.toBeChecked()
    expect(box(screen, /^All read\s*access in Finance$/)).toBeChecked()
    expect(box(screen, /^All write\s*access in Finance$/)).not.toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /^All write\s*access in Dashboard$/ })).toBeNull() // no write tools there
    expect(screen.getByRole('button', { name: 'Save permissions' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeDisabled()
  })

  it('switches a module’s write access, saves exactly what is ticked and reloads', async () => {
    const user = userEvent.setup()
    show({ connections: [readOnly()] })
    open(at)
    await screen.findByRole('button', { name: 'Save permissions' })
    await user.click(box(screen, /^All write\s*access in Finance$/))
    expect(box(screen, /^Add expense/)).toBeChecked()
    expect(box(screen, /^Update transaction/)).toBeChecked()
    expect(box(screen, /^Create task/)).not.toBeChecked()
    expect(screen.getByText(/2 can change your data/)).toBeInTheDocument()
    const wanted = MCP_TOOLS.map((t) => t.name).filter(
      (n) => MCP_DEFAULT_TOOLS.includes(n) || n === 'add_expense' || n === 'update_transaction',
    )
    show({ connections: [connection({ tools: wanted })] })
    await user.click(screen.getByRole('button', { name: 'Save permissions' }))
    await waitFor(() => expect(svc.setConnectionTools).toHaveBeenCalledExactlyOnceWith('c1', wanted))
    await waitFor(() => expect(svc.getMcpOverview).toHaveBeenCalledTimes(2))
    expect(toast.success).toHaveBeenCalledWith('Permissions saved')
    expect(screen.getByRole('button', { name: 'Save permissions' })).toBeDisabled()
    expect(box(screen, /^Add expense/)).toBeChecked()
  })

  it('can discard, clear all, and go back to read only', async () => {
    const user = userEvent.setup()
    show({ connections: [readOnly()] })
    open(at)
    await screen.findByRole('button', { name: 'Save permissions' })
    await user.click(box(screen, /^Transactions/))
    expect(box(screen, /^All read\s*access in Finance$/)).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(box(screen, /^Transactions/)).toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(screen.getByText(`0 of ${MCP_TOOLS.length} tools, none can change your data`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save permissions' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Read only' }))
    expect(screen.getByRole('button', { name: 'Save permissions' })).toBeDisabled() // back to what is saved
    expect(svc.setConnectionTools).not.toHaveBeenCalled()
  })

  it('keeps the ticks when saving fails', async () => {
    const user = userEvent.setup()
    show({ connections: [readOnly()] })
    svc.setConnectionTools.mockRejectedValue(new Error('Unlock LifeTrack first.'))
    open(at)
    await screen.findByRole('button', { name: 'Save permissions' })
    await user.click(box(screen, /^Create goal/))
    await user.click(screen.getByRole('button', { name: 'Save permissions' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Unlock LifeTrack first.'))
    expect(box(screen, /^Create goal/)).toBeChecked()
    expect(screen.getByRole('button', { name: 'Save permissions' })).toBeEnabled()
  })

  it('opens the connection it was sent to, and never carries unsaved ticks to another', async () => {
    const user = userEvent.setup()
    show({ connections: [readOnly(), oauth({ tools: ['get_goals', ...WRITES] })] })
    open('/integrations/mcp?tab=connections')
    const [, chat] = await screen.findAllByTestId('mcp-connection')
    await user.click(within(chat).getByRole('button', { name: 'Permissions' }))
    expect(location.search).toBe('?tab=permissions&connection=c2')
    const which = await screen.findByLabelText('Connection')
    expect(which).toHaveTextContent('ChatGPT')
    expect(box(screen, /^Add expense/)).toBeChecked()
    await user.click(box(screen, /^Add expense/))
    await pickOption(user, which, 'c1')
    expect(location.search).toBe('?tab=permissions&connection=c1')
    expect(screen.getByLabelText('Connection')).toHaveTextContent('Inspector (token)')
    expect(box(screen, /^Add expense/)).not.toBeChecked()
    await pickOption(user, screen.getByLabelText('Connection'), 'c2')
    expect(box(screen, /^Add expense/)).toBeChecked() // the unsaved untick is gone
  })

  it('falls back to the first connection when the one asked for is gone', async () => {
    show({ connections: [readOnly()] })
    open(`${at}&connection=revoked-one`)
    expect(await screen.findByLabelText('Connection')).toHaveTextContent('Inspector (token)')
  })
})

describe('activity', () => {
  const at = '/integrations/mcp?tab=activity'
  const lastQuery = () => svc.listMcpActivity.mock.calls.at(-1)[0]

  it('shows what was called, by whom, and how it ended', async () => {
    svc.listMcpActivity.mockResolvedValue({
      rows: [
        entry(),
        entry({ id: 2, name: 'add_expense', operation: 'write', status: 'preview' }),
        entry({ id: 3, status: 'denied', error_code: 'module_locked' }),
        entry({ id: 4, status: 'error', error_code: 'x', detail: 'No such month' }),
        entry({ id: 5, name: 'lifetrack://goals', kind: 'resource', client_name: '' }),
      ],
      total: 5,
    })
    open(at)
    const [read, preview, denied, failed, resource] = await screen.findAllByTestId('mcp-activity')
    expect(read).toHaveTextContent('Goals')
    expect(read).toHaveTextContent('Succeeded')
    expect(read).toHaveTextContent('Read')
    expect(read).toHaveTextContent('ChatGPT')
    expect(preview).toHaveTextContent('Add expense')
    expect(preview).toHaveTextContent('Awaiting confirmation')
    expect(preview).toHaveTextContent('Write')
    expect(denied).toHaveTextContent('Refused')
    expect(denied).toHaveTextContent('module locked')
    expect(failed).toHaveTextContent('Failed')
    expect(failed).toHaveTextContent('No such month')
    expect(resource).toHaveTextContent('lifetrack://goals')
    expect(resource).toHaveTextContent('Unnamed app · resource')
    expect(screen.queryByRole('navigation', { name: 'Activity pages' })).toBeNull() // one page
  })

  it('filters by outcome and says when nothing matches', async () => {
    const user = userEvent.setup()
    open(at)
    expect(await screen.findByText('No activity yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear log' })).toBeDisabled()
    expect(lastQuery()).toEqual({ page: 0, status: '' })
    await pickOption(user, screen.getByLabelText('Show'), 'denied')
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument()
    expect(lastQuery()).toEqual({ page: 0, status: 'denied' })
  })

  it('pages through a long log and returns to the first page when the filter changes', async () => {
    const user = userEvent.setup()
    svc.listMcpActivity.mockImplementation(async ({ page }) => ({ rows: [entry({ id: page, client_name: `page ${page}` })], total: 60 }))
    open(at)
    const pages = await screen.findByRole('navigation', { name: 'Activity pages' })
    expect(pages).toHaveTextContent('Page 1 of 3')
    expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Older' }))
    await screen.findByText('page 1')
    await user.click(screen.getByRole('button', { name: 'Older' }))
    await screen.findByText('page 2')
    expect(screen.getByRole('button', { name: 'Older' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Newer' }))
    await screen.findByText('page 1')
    expect(lastQuery()).toEqual({ page: 1, status: '' })
    await pickOption(user, screen.getByLabelText('Show'), 'ok')
    await screen.findByText('page 0')
    expect(lastQuery()).toEqual({ page: 0, status: 'ok' })
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
  })

  it('clears the log only after confirmation, and goes back to the first page', async () => {
    const user = userEvent.setup()
    let total = 30
    svc.listMcpActivity.mockImplementation(async ({ page }) => ({
      rows: total ? [entry({ id: page, client_name: `page ${page}` })] : [],
      total,
    }))
    svc.clearMcpActivity.mockImplementation(async () => {
      total = 0
    })
    open(at)
    await user.click(await screen.findByRole('button', { name: 'Older' }))
    await screen.findByText('page 1')
    await user.click(screen.getByRole('button', { name: 'Clear log' }))
    let confirm = await dialog()
    expect(confirm).toHaveTextContent('Changes to your data stay in Audit History.')
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await noDialog()
    expect(svc.clearMcpActivity).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Clear log' }))
    confirm = await dialog()
    await user.click(within(confirm).getByRole('button', { name: 'Clear log' }))
    expect(await screen.findByText('No activity yet')).toBeInTheDocument()
    expect(svc.clearMcpActivity).toHaveBeenCalledOnce()
    expect(toast.success).toHaveBeenCalledWith('Activity log cleared')
    await waitFor(() => expect(lastQuery()).toEqual({ page: 0, status: '' }))
    expect(screen.queryByTestId('mcp-activity')).toBeNull()
  })

  it('shows a load failure, and Try again and Refresh ask again', async () => {
    const user = userEvent.setup()
    svc.listMcpActivity.mockRejectedValueOnce(new Error('boom'))
    open(at)
    expect(await screen.findByRole('alert')).toHaveTextContent('boom')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No activity yet')).toBeInTheDocument()
    svc.listMcpActivity.mockResolvedValue({ rows: [entry()], total: 1 })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByTestId('mcp-activity')).toBeInTheDocument()
  })
})

describe('connection guide', () => {
  const at = '/integrations/mcp?tab=guide'
  const code = () => [...document.querySelectorAll('pre')].map((p) => p.textContent)

  it('marks the address as a placeholder, and says access is off', async () => {
    const user = userEvent.setup()
    show({ enabled: false })
    open(at)
    expect(await screen.findByText(/the address below is a placeholder/)).toBeInTheDocument()
    expect(code()).toContain('https://your-mcp-server.example.com/mcp')
    expect(screen.queryByText(/This server is on your own computer/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Turn it on' }))
    expect(location.search).toBe('')
    expect(await theSwitch()).toBeInTheDocument()
  })

  it('uses the real address, and copies commands that never carry a real token', async () => {
    const user = userEvent.setup()
    show({ status: server() })
    open(at)
    expect(await screen.findByRole('heading', { name: 'ChatGPT' })).toBeInTheDocument()
    expect(screen.queryByText(/placeholder/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Turn it on' })).toBeNull()
    const command = 'claude mcp add --transport http lifetrack https://mcp.example.com/mcp --header "Authorization: Bearer YOUR_TOKEN"'
    expect(code()).toEqual(['https://mcp.example.com/mcp', command, 'npx @modelcontextprotocol/inspector'])
    await user.click(screen.getAllByRole('button', { name: 'Copy command' })[0])
    expect(await navigator.clipboard.readText()).toBe(command)
    await user.click(screen.getByRole('button', { name: 'Create a token' }))
    expect(location.search).toBe('?tab=connections')
  })

  it('warns that ChatGPT cannot reach a server on this computer', async () => {
    show({ status: server({ public_url: 'http://localhost:8787' }) })
    open(at)
    expect(await screen.findByText(/This server is on your own computer/)).toBeInTheDocument()
  })
})

describe('consent page', () => {
  const approveButton = () => screen.getByRole('button', { name: 'Approve' })
  const cancelButton = () => screen.getByRole('button', { name: 'Cancel' })
  const gone = () => screen.findByText('This request is no longer valid')
  let go
  beforeEach(() => {
    go = vi.spyOn(leave, 'to').mockImplementation(() => {})
  })

  it('names the app and where the person will be sent, and starts read only', async () => {
    openConsent()
    expect(await screen.findByRole('heading', { name: 'Connect “ChatGPT” to LifeTrack?' })).toBeInTheDocument()
    expect(svc.getAuthRequest).toHaveBeenCalledWith(ID)
    expect(screen.getByText('chatgpt.com', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByText(`${MCP_DEFAULT_TOOLS.length} of ${MCP_TOOLS.length} tools, none can change your data`)).toBeInTheDocument()
    expect(approveButton()).toBeEnabled()
    expect(svc.approveAuthRequest).not.toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
  })

  it('approves what is ticked, once, and sends the browser back to the app', async () => {
    const user = userEvent.setup()
    let answer
    svc.approveAuthRequest.mockReturnValue(new Promise((r) => (answer = r)))
    openConsent()
    await screen.findByRole('button', { name: 'Approve' })
    await user.click(box(screen, /^Create task/))
    await user.click(approveButton())
    expect(screen.getByRole('button', { name: /approve/i })).toBeDisabled()
    expect(cancelButton()).toBeDisabled()
    expect(box(screen, /^Create task/)).toBeDisabled()
    answer('https://chatgpt.com/connector/oauth/abc?code=1')
    expect(await screen.findByText(/You can close this page/)).toBeInTheDocument()
    expect(go).toHaveBeenCalledExactlyOnceWith('https://chatgpt.com/connector/oauth/abc?code=1')
    expect(svc.approveAuthRequest).toHaveBeenCalledExactlyOnceWith(
      ID,
      MCP_TOOLS.map((t) => t.name).filter((n) => n === 'create_task' || MCP_DEFAULT_TOOLS.includes(n)),
    )
    expect(screen.getByRole('button', { name: /approve/i })).toBeDisabled()
  })

  it('cannot approve nothing', async () => {
    const user = userEvent.setup()
    openConsent()
    await user.click(await screen.findByRole('button', { name: 'Clear all' }))
    expect(approveButton()).toBeDisabled()
    expect(cancelButton()).toBeEnabled()
  })

  it('cancels by telling the app it was refused', async () => {
    const user = userEvent.setup()
    svc.denyAuthRequest.mockResolvedValue('https://chatgpt.com/cb?error=access_denied')
    openConsent()
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(go).toHaveBeenCalledExactlyOnceWith('https://chatgpt.com/cb?error=access_denied'))
    expect(svc.denyAuthRequest).toHaveBeenCalledExactlyOnceWith(ID)
    expect(svc.approveAuthRequest).not.toHaveBeenCalled()
  })

  it('goes nowhere when a cancelled request was already gone', async () => {
    const user = userEvent.setup()
    svc.denyAuthRequest.mockResolvedValue(null)
    openConsent()
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText(/You can close this page/)).toBeInTheDocument()
    expect(go).not.toHaveBeenCalled()
    expect(approveButton()).toBeDisabled()
  })

  it('stays put and says why when approving fails', async () => {
    const user = userEvent.setup()
    svc.approveAuthRequest.mockRejectedValue(new Error('This request has expired. Start the connection again.'))
    openConsent()
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This request has expired. Start the connection again.'))
    expect(go).not.toHaveBeenCalled()
    expect(screen.queryByText(/You can close this page/)).toBeNull()
    expect(cancelButton()).toBeEnabled()
  })

  it('cannot approve while access is off until the person turns it on', async () => {
    const user = userEvent.setup()
    svc.getAuthRequest.mockResolvedValueOnce(request({ enabled: false }))
    openConsent()
    expect(await screen.findByText(/MCP access is turned off for your account/)).toBeInTheDocument()
    expect(approveButton()).toBeDisabled()
    expect(cancelButton()).toBeEnabled()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(svc.setMcpEnabled).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Turn on MCP access' }))
    await waitFor(() => expect(approveButton()).toBeEnabled())
    expect(svc.setMcpEnabled).toHaveBeenCalledExactlyOnceWith(true)
    expect(svc.approveAuthRequest).not.toHaveBeenCalled() // turning it on approves nothing
    expect(box(screen, /^Create task/)).not.toBeChecked()
  })

  it('says an expired or answered request is no longer valid, with a way to the settings', async () => {
    const user = userEvent.setup()
    svc.getAuthRequest.mockResolvedValue(null)
    openConsent()
    expect(await gone()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    await user.click(screen.getByRole('link', { name: 'Open MCP settings' }))
    expect(location.pathname).toBe('/integrations/mcp')
  })

  it('treats an address with no request as no longer valid', async () => {
    svc.getAuthRequest.mockResolvedValue(null)
    openConsent('')
    expect(await gone()).toBeInTheDocument()
    expect(svc.getAuthRequest).toHaveBeenCalledWith(null)
  })

  it('offers another try when the request could not be read', async () => {
    const user = userEvent.setup()
    svc.getAuthRequest.mockRejectedValueOnce(new Error('boom'))
    openConsent()
    expect(await screen.findByRole('alert')).toHaveTextContent('boom')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument()
  })

  it('says when it needs a server', () => {
    svc.platformAvailable.mockReturnValue(false)
    openConsent()
    expect(screen.getByText('Needs a Supabase project')).toBeInTheDocument()
    expect(svc.getAuthRequest).not.toHaveBeenCalled()
  })
})

// Through the real app: its router, its sign-in gate and the pages that link here.
describe('in the app', () => {
  const slow = { timeout: 40_000 }
  beforeEach(async () => {
    await freshBackend()
  })

  it('has a tab title for both addresses', () => {
    expect(pageTitle('/integrations/mcp')).toBe('MCP Server · LifeTrack')
    expect(pageTitle('/mcp/authorize')).toBe('Connect an app · LifeTrack')
  })

  it.each([
    ['/settings', 'Settings'],
    ['/integrations', 'Integrations'],
  ])(
    'leads from %s to the MCP Server page',
    async (path) => {
      const user = userEvent.setup()
      await signedInUser()
      renderApp(path)
      const link = await screen.findByRole('link', { name: 'Open MCP Server →' }, slow)
      expect(link).toHaveAttribute('href', '/integrations/mcp')
      await user.click(link)
      expect(await screen.findByRole('switch', { name: 'Allow AI apps to connect to my account' }, slow)).toBeInTheDocument()
    },
    60_000,
  )

  it('asks a signed-out visitor to sign in, then returns to the same consent request', async () => {
    const user = userEvent.setup()
    await signedInUser('ann@example.com')
    const { auth } = await import('@/services/auth')
    await auth.signOut()
    renderApp(`/mcp/authorize?request=${ID}`)
    await user.type(await screen.findByLabelText('Email', {}, slow), 'ann@example.com')
    expect(svc.getAuthRequest).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Password'), 'secret123')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Connect “ChatGPT” to LifeTrack?' }, slow)).toBeInTheDocument()
    expect(svc.getAuthRequest).toHaveBeenCalledWith(ID)
    expect(screen.queryByRole('navigation')).toBeNull() // a page of its own, without the app's sidebar
  }, 60_000)
})
