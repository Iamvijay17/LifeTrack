import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Field, Select } from '@/components/ui/form'
import { useAction } from '@/hooks/useAction'
import { setConnectionTools } from '@/services/mcp'
import { LockNote, ToolPicker } from './ToolPicker'

const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x))

/** Mounted per connection (keyed), so switching connections never carries unsaved ticks across. */
function Editor({ connection, reload }) {
  const [tools, setTools] = useState(connection.tools)
  const dirty = !same(tools, connection.tools)
  const [save, saving] = useAction(async () => {
    await setConnectionTools(connection.id, tools)
    toast.success('Permissions saved')
    await reload()
  })
  return (
    <div className="space-y-3">
      <ToolPicker value={tools} onChange={setTools} disabled={saving} />
      <LockNote />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={save} loading={saving} disabled={!dirty}>
          Save permissions
        </Button>
        <Button variant="outline" disabled={!dirty || saving} onClick={() => setTools(connection.tools)}>
          Discard changes
        </Button>
        <p className="text-xs text-muted-foreground">Changes apply to the app’s next request.</p>
      </div>
    </div>
  )
}

export function PermissionsTab({ data, reload, goTo, selected }) {
  const { connections } = data
  const current = connections.find((c) => c.id === selected) ?? connections[0]
  if (!current)
    return (
      <EmptyState
        icon={ShieldCheck}
        title="No connections yet"
        description="Permissions are set for each app or token. New ones start with read access only."
        action={<Button onClick={() => goTo('connections')}>Go to Connections</Button>}
      />
    )
  return (
    <div className="space-y-4">
      <Field label="Connection">
        <Select value={current.id} onChange={(e) => goTo('permissions', { connection: e.target.value })}>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.kind === 'token' ? ' (token)' : ''}
            </option>
          ))}
        </Select>
      </Field>
      <Editor key={`${current.id}:${current.tools.join()}`} connection={current} reload={reload} />
    </div>
  )
}
