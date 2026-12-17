import { SettingsSection } from '@/components/shared/SettingsSection'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/features/developers/shared'
import { endpointOf } from '@/services/mcp'

function Snippet({ text, label }) {
  return (
    <div className="space-y-1.5">
      <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs">{text}</pre>
      <CopyButton text={text} label={label} />
    </div>
  )
}
const Steps = ({ children }) => <ol className="list-decimal space-y-1.5 pl-5 text-sm">{children}</ol>

export function GuideTab({ data, goTo }) {
  const endpoint = endpointOf(data.status) ?? 'https://your-mcp-server.example.com/mcp'
  const local = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(endpoint)
  return (
    <div className="space-y-4">
      {!data.status && (
        <p role="note" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-[13px] text-warning">
          No server has checked in yet, so the address below is a placeholder. Deploy the server first (docs/MCP.md).
        </p>
      )}
      {!data.enabled && (
        <p role="note" className="rounded-lg border border-border bg-surface-2/60 p-3 text-[13px]">
          MCP access is off.{' '}
          <button type="button" className="font-medium text-mod-text underline underline-offset-2" onClick={() => goTo('overview')}>
            Turn it on
          </button>{' '}
          before connecting an app.
        </p>
      )}
      <SettingsSection headingAs="h2" title="ChatGPT">
        <p role="note" className="rounded-lg border border-border bg-surface-2/60 p-3 text-[13px] text-muted-foreground">
          Whether you can add your own MCP server depends on your ChatGPT plan and workspace settings. OpenAI documents it for Business,
          Enterprise and Edu workspaces on the web. Do not expect it on every Free, Plus or Pro account.
        </p>
        {local && (
          <p className="text-[13px] text-warning">
            This server is on your own computer. ChatGPT needs a public https address and cannot reach it.
          </p>
        )}
        <Steps>
          <li>In ChatGPT on the web, open chatgpt.com/plugins and use the plus button to add a custom MCP server.</li>
          <li>Give it a name, and paste the server URL below as the connection.</li>
          <li>Choose OAuth for authentication, read the warning ChatGPT shows, and create it.</li>
          <li>Sign in to LifeTrack when asked, choose what ChatGPT may do, and approve.</li>
          <li>Back in ChatGPT, install it and mention it with @ in a chat. It asks before running a tool that changes data.</li>
        </Steps>
        <Snippet text={endpoint} label="Copy URL" />
      </SettingsSection>
      <SettingsSection headingAs="h2" title="Other apps that sign in with OAuth">
        <p className="text-sm">
          Any MCP client that supports Streamable HTTP and OAuth can use the same URL. Add it as a remote or custom connector, then sign in
          and approve it here.
        </p>
      </SettingsSection>
      <SettingsSection headingAs="h2" title="Apps that take a token">
        <p className="text-sm">
          Create an access token, then give the app the URL and the header{' '}
          <code className="font-mono text-xs">Authorization: Bearer …</code>.
        </p>
        <Button variant="outline" size="sm" onClick={() => goTo('connections')}>
          Create a token
        </Button>
        <h3 className="text-sm font-medium">Claude Code</h3>
        <Snippet
          text={`claude mcp add --transport http lifetrack ${endpoint} --header "Authorization: Bearer YOUR_TOKEN"`}
          label="Copy command"
        />
        <h3 className="text-sm font-medium">MCP Inspector</h3>
        <Snippet text="npx @modelcontextprotocol/inspector" label="Copy command" />
        <p className="text-xs text-muted-foreground">
          In the Inspector choose Streamable HTTP, enter {endpoint}, and add the Authorization header.
        </p>
      </SettingsSection>
    </div>
  )
}
