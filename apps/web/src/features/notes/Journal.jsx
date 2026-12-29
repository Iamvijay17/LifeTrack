import { z } from 'zod'
import { Smile, Meh, Frown, Laugh, Angry } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { m, spring } from '@/components/motion/primitives'
import { Button } from '@/components/ui/button'
import { Field, Textarea } from '@/components/ui/form'
import { DataGate, EmptyState } from '@/components/shared/states'
import { useTable } from '@/hooks/store'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { useRecordForm } from '@/hooks/useRecordForm'
import { useKeepDay } from '@/hooks/useFormDay'
import { saveJournal } from '@/services/api'
import { fmtDay } from '@/lib/dates'
import { cn } from '@/lib/utils'

const MOODS = [
  [1, Angry, 'Rough'],
  [2, Frown, 'Low'],
  [3, Meh, 'Okay'],
  [4, Smile, 'Good'],
  [5, Laugh, 'Great'],
]

const schema = z.object({
  mood: z.number().int().min(1).max(5).nullable(),
  content: z.string().max(20000, 'Keep the reflection under 20,000 characters'),
  wins: z.string().max(2000, 'Keep wins under 2,000 characters'),
})
const valuesOf = (e) => ({ mood: e?.mood ?? null, content: e?.content ?? '', wins: e?.wins ?? '' })

/** `keepDay`: from useFormDay, so that midnight does not take the text away. */
export function Journal({ date, keepDay }) {
  const { rows, loading, error, refetch } = useTable('journal_entries')
  const entry = rows.find((r) => r.entry_date === date)
  const {
    register,
    handleSubmit,
    whileSaving,
    watch,
    setValue,
    formState: { isDirty, errors },
  } = useRecordForm({ schema, recordKey: date, version: `${entry?.id}|${entry?.updated_at}`, valuesFor: () => valuesOf(entry) })
  useKeepDay(keepDay, isDirty)

  const mood = watch('mood')
  const [content, wins] = watch(['content', 'wins'])
  const [save, pending] = useAction(
    async (values) => {
      await whileSaving(values, () => saveJournal(date, valuesOf(entry), values))
    },
    { success: 'Journal saved' },
  )
  const removeEntry = useConfirmedDelete('journal_entries', 'Entry deleted')
  const clear = () =>
    removeEntry(entry.id, {
      title: 'Delete this journal entry?',
      description: `The entry for ${fmtDay(date, 'EEE, d MMM')} is removed for good.`,
    })
  const past = [...rows]
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
    .filter((r) => r.entry_date !== date)
    .slice(0, 8)

  // Nothing to write in before the entry is there: text typed into a form that only looks empty would replace it.
  if (loading || error) return <DataGate loading={loading} error={error} onRetry={refetch} cards={0} skeleton="list" />
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        <CardContent className="space-y-4">
          <div>
            <p className="mb-2 text-[13px] font-medium">How was {fmtDay(date, 'EEEE')}?</p>
            <div className="flex gap-2">
              {MOODS.map(([v, Icon, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={mood === v}
                  onClick={() => setValue('mood', mood === v ? null : v, { shouldDirty: true })}
                  className={cn(
                    'lt-press flex flex-1 flex-col items-center gap-1 rounded-lg border py-2.5 text-[11px] transition-colors duration-150',
                    mood === v
                      ? 'border-mod/50 bg-mod/15 font-medium text-mod-text'
                      : 'border-border text-muted-foreground hover:bg-muted/50',
                  )}
                >
                  <m.span animate={{ scale: mood === v ? 1.18 : 1 }} transition={spring.bouncy} className="block">
                    <Icon className="h-5 w-5" aria-hidden />
                  </m.span>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <Field label="Reflection" error={errors.content?.message}>
            <Textarea rows={6} placeholder="What happened? What did you learn?" {...register('content')} />
          </Field>
          <Field label="Wins" error={errors.wins?.message}>
            <Textarea rows={2} placeholder="Small or big — what went well?" {...register('wins')} />
          </Field>
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{isDirty ? 'Unsaved changes' : entry ? 'Saved' : ''}</span>
            <div className="flex gap-2">
              {entry && (
                <Button variant="ghost" onClick={clear}>
                  Delete
                </Button>
              )}
              <Button
                onClick={handleSubmit(save)}
                loading={pending}
                disabled={!isDirty || (!content.trim() && !wins.trim() && mood == null)}
              >
                Save entry
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
      <div className="space-y-2 lg:col-span-2">
        <h2 className="lt-eyebrow">Recent entries</h2>
        {past.length === 0 ? (
          <EmptyState title="No other entries yet" description="Short daily notes build a useful record over time." />
        ) : (
          past.map((e) => (
            <Card key={e.id}>
              <CardContent className="p-3">
                <p className="text-xs text-muted-foreground">{fmtDay(e.entry_date, 'EEE, d MMM')}</p>
                <p className="mt-1 line-clamp-3 text-sm">{e.content || e.wins || '—'}</p>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  )
}
