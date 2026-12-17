import { useId } from 'react'
import { MCP_DEFAULT_TOOLS, MCP_MODULES, MCP_TOOLS } from '@lifetrack/core/mcpCatalog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/form'
import { Badge } from '@/components/ui/misc'

/** Choose tool by tool what a connection may do, grouped by module, with read and write switched separately. */
export function ToolPicker({ value, onChange, disabled }) {
  const chosen = new Set(value)
  const id = useId()
  const set = (names, on) => {
    const next = new Set(chosen)
    for (const name of names) on ? next.add(name) : next.delete(name)
    onChange(MCP_TOOLS.map((t) => t.name).filter((n) => next.has(n)))
  }
  const writes = MCP_TOOLS.filter((t) => t.access === 'write' && chosen.has(t.name)).length
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => onChange([...MCP_DEFAULT_TOOLS])}>
          Read only
        </Button>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => onChange([])}>
          Clear all
        </Button>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {chosen.size} of {MCP_TOOLS.length} tools
          {writes ? `, ${writes} can change your data` : ', none can change your data'}
        </p>
      </div>
      {MCP_MODULES.map((module) => {
        const tools = MCP_TOOLS.filter((t) => t.module === module.key)
        return (
          <fieldset key={module.key} disabled={disabled} className="rounded-lg border border-border p-3">
            <legend id={`${id}-${module.key}`} className="px-1 text-sm font-medium">
              {module.label}
            </legend>
            {module.note && <p className="mb-2 text-xs text-muted-foreground">{module.note}</p>}
            <div className="mb-2 flex flex-wrap gap-4">
              {['read', 'write'].map((access) => {
                const names = tools.filter((t) => t.access === access).map((t) => t.name)
                if (!names.length) return null
                return (
                  <Checkbox
                    key={access}
                    checked={names.every((n) => chosen.has(n))}
                    disabled={disabled}
                    label={
                      <span className="text-[13px] font-medium">
                        All {access}
                        <span className="sr-only"> access in {module.label}</span>
                      </span>
                    }
                    onChange={(on) => set(names, on)}
                  />
                )
              })}
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
              {tools.map((tool) => (
                <li key={tool.name}>
                  <Checkbox
                    checked={chosen.has(tool.name)}
                    disabled={disabled}
                    className="items-start"
                    label={
                      <span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {tool.title}
                          {tool.access === 'write' && <Badge tone="warning">Write</Badge>}
                        </span>
                        <span className="block text-xs text-muted-foreground">{tool.description}</span>
                      </span>
                    }
                    onChange={(on) => set([tool.name], on)}
                  />
                </li>
              ))}
            </ul>
          </fieldset>
        )
      })}
    </div>
  )
}

/** What a locked module means for connected apps; shown wherever permissions are chosen. */
export function LockNote() {
  return (
    <p className="text-xs text-muted-foreground">
      With app lock on, connected apps cannot read or change Finance, but can still use the other modules you tick. A module lock closes
      that module to them. A tool on a locked module answers that it is locked.
    </p>
  )
}
