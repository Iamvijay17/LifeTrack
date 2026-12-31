import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import * as D from '@radix-ui/react-dialog'
import { toast } from 'sonner'
import { Search } from 'lucide-react'
import { ButtonLoader } from '@/components/loaders/ButtonLoader'
import { AnimatePresence, duration, ease, m } from '@/components/motion/primitives'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import * as store from '@/hooks/store'
import { useAction } from '@/hooks/useAction'
import { useOpenSound } from '@/hooks/useInteraction'
import { useToday } from '@/hooks/useToday'
import { lazyFile } from '@/lib/lazyFile'
import { useQuick } from '@/features/quick/QuickActions'
import { Key } from './Key'
import { CREATE_TARGETS } from './keys'
import { useRecents, useUsage } from './useRecents'
import { useShortcuts } from './useShortcuts'

// The palette opens at once, with its field ready to type in. What it lists (and the search behind it) is a file of its own, which is normally here long
// before the first Ctrl+K: AfterFirstPaint brings it along.
const results = lazyFile(() => import('./PaletteResults'))
const arriving = (
  <div id="search-results" role="status" className="grid h-[min(58dvh,28rem)] place-items-center text-muted-foreground">
    <span className="sr-only">Loading…</span>
    <span className="lt-delayed">
      <ButtonLoader size={20} />
    </span>
  </div>
)
const Results = results.part('Results', arriving)
const Shortcuts = results.part('Shortcuts', arriving)

const Ctx = createContext({ open: () => {}, close: () => {}, toggle: () => {}, help: () => {} })
/** `open()` shows the palette from anywhere (the header button uses it). */
export const useCommandCenter = () => useContext(Ctx)

/** Runs a quick-add `quick` kind or opens a `to`. Shared by the shortcuts, the palette's actions and the context actions. */
function useDo() {
  const nav = useNavigate()
  const quick = useQuick()
  return useCallback(
    (target) => {
      if (target.quick) quick.open(target.quick)
      else if (target.to) nav(target.to)
    },
    [nav, quick],
  )
}

export function CommandCenterProvider({ children }) {
  const [state, setState] = useState({ open: false, view: 'main' })
  const nav = useNavigate()
  const today = useToday()
  const run = useDo()
  const { recents, remember, clear } = useRecents()
  const { usage, count } = useUsage()

  const api = useMemo(
    () => ({
      open: () => setState({ open: true, view: 'main' }),
      close: () => setState((s) => ({ ...s, open: false })),
      toggle: () => setState((s) => ({ open: !s.open, view: 'main' })),
      help: () => setState({ open: true, view: 'shortcuts' }),
    }),
    [],
  )

  // A capture saves through the same code the forms use (createTask / the store), so nothing here re-implements business rules.
  const [capture] = useAction(async (kind, text) => {
    const c = (await import('./model')).captureRow(kind, text, today)
    if (!c) return
    if (kind === 'task')
      await (await import('@/services/api')).createTask(c.row) // on use: the frame of the app does not wait for it
    else await store.insert(c.table, c.row)
    toast.success({ task: 'Task added', note: 'Note saved', reminder: 'Reminder set' }[kind], { description: c.label })
  })

  const create = useCallback((kind) => CREATE_TARGETS[kind] && run(CREATE_TARGETS[kind]), [run])
  const { menu: openQuick } = useQuick()
  useShortcuts({ toggle: api.toggle, open: api.open, help: api.help, go: nav, create, quick: openQuick, paletteOpen: state.open })

  const execute = useCallback(
    (item) => {
      setState((s) => ({ ...s, open: false }))
      if (!item.kind && !item.capture && item.id) count(String(item.usageId ?? item.id))
      if (item.kind && item.to)
        remember({ id: String(item.id), kind: item.kind, label: item.label, sub: item.sub, to: item.to, module: item.module })
      if (item.capture) capture(item.capture.kind, item.capture.text)
      else if (item.run) item.run()
      else run(item)
    },
    [capture, count, remember, run],
  )

  return (
    <Ctx.Provider value={api}>
      {children}
      <Palette
        open={state.open}
        view={state.view}
        setView={(view) => setState((s) => ({ ...s, view }))}
        onOpenChange={(open) => setState((s) => ({ ...s, open, view: 'main' }))}
        recents={recents}
        usage={usage}
        clearRecents={clear}
        execute={execute}
        today={today}
      />
    </Ctx.Provider>
  )
}

function Palette({ open, view, setView, onOpenChange, recents, usage, clearRecents, execute, today }) {
  const [q, setQ] = useState('')
  const input = useRef(null)
  const list = useRef({})
  const [activeId, setActiveId] = useState()
  useOpenSound(open)
  useEffect(() => {
    if (open) return
    setQ('')
    list.current.enterEarly = false
  }, [open])
  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return // a word being composed (IME) is not a command yet
    if (view === 'shortcuts') return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      list.current.move?.(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'Tab' && !help) {
      e.preventDefault() // Tab hops between the result groups; Esc leaves
      list.current.section?.(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (list.current.enter) list.current.enter()
      else list.current.enterEarly = true
    }
  }
  const help = view === 'shortcuts'
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <D.Portal forceMount>
            <D.Overlay asChild forceMount>
              <m.div
                className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: duration.fast } }}
              />
            </D.Overlay>
            <D.Content
              asChild
              forceMount
              onOpenAutoFocus={(e) => {
                e.preventDefault()
                input.current?.focus()
              }}
              onEscapeKeyDown={(e) => {
                // Esc steps back before it closes: the shortcut sheet, then what was typed, then the palette.
                if (help) {
                  e.preventDefault()
                  setView('main')
                } else if (q) {
                  e.preventDefault()
                  setQ('')
                }
              }}
            >
              <m.div
                className="fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-card/95 shadow-overlay ring-1 ring-black/5 backdrop-blur-xl md:inset-x-4 md:top-[11dvh]"
                initial={{ opacity: 0, scale: 0.97, y: -10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, y: -4, transition: { duration: duration.fast, ease: ease.in } }}
                transition={{ duration: duration.base, ease: ease.out }}
              >
                <D.Title className="sr-only">Command Center</D.Title>
                <D.Description className="sr-only">
                  Search your data, jump to any page, run quick actions and capture tasks, notes and reminders.
                </D.Description>
                <div className="flex items-center gap-2.5 border-b border-border px-4">
                  <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <input
                    ref={input}
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value)
                      if (help) setView('main')
                    }}
                    onKeyDown={onKeyDown}
                    placeholder={help ? 'Keyboard shortcuts — type to search instead' : 'Search, jump to, or type task: / note: / remind:'}
                    aria-label="Search everything"
                    role="combobox"
                    aria-expanded="true"
                    aria-controls="search-results"
                    aria-autocomplete="list"
                    aria-activedescendant={help ? undefined : activeId}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0 md:text-[15px]"
                  />
                  <Key>Esc</Key>
                </div>
                <ErrorBoundary variant="section">
                  {help ? (
                    <Shortcuts />
                  ) : (
                    <Results
                      q={q}
                      handle={list}
                      onActive={setActiveId}
                      onHelp={() => setView('shortcuts')}
                      execute={execute}
                      recents={recents}
                      usage={usage}
                      clearRecents={clearRecents}
                      today={today}
                    />
                  )}
                </ErrorBoundary>
                <div className="hidden items-center gap-3 border-t border-border px-4 py-2 text-[11px] text-muted-foreground md:flex">
                  <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                    <Key>↑</Key>
                    <Key>↓</Key> move
                  </span>
                  <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                    <Key>Tab</Key> next group
                  </span>
                  <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                    <Key>↵</Key> select
                  </span>
                  <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                    <Key>?</Key> shortcuts
                  </span>
                  <span className="ml-auto truncate">Finds your data and pages</span>
                </div>
              </m.div>
            </D.Content>
          </D.Portal>
        )}
      </AnimatePresence>
    </D.Root>
  )
}
