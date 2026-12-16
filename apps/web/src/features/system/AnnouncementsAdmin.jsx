import { useState } from 'react'
import { Megaphone, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/shared/Confirm'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { FormDialog } from '@/components/shared/FormDialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox, Field, Input, Select, Switch, Textarea } from '@/components/ui/form'
import { Badge, Skeleton } from '@/components/ui/misc'
import { BannerCard } from '@/features/smart/GlobalBanner'
import { BLANK_FORM, KIND_OPTIONS, formToRow, previewBanner, rowToForm } from '@/features/smart/announcementForm'
import { deleteAnnouncement, listAllAnnouncements, saveAnnouncement, setAnnouncementEnabled } from '@/features/smart/announcements'
import { useAction } from '@/hooks/useAction'
import { useLoad } from '@/hooks/useLoad'
import { fmtDay } from '@/lib/dates'

const window_ = (r, now) => {
  const s = r.starts_at ? Date.parse(r.starts_at) : null
  const e = r.ends_at ? Date.parse(r.ends_at) : null
  if (!r.enabled) return { tone: 'neutral', text: 'Off' }
  if (e != null && e <= now) return { tone: 'neutral', text: 'Ended' }
  if (s != null && s > now) return { tone: 'primary', text: `Starts ${fmtDay(new Date(s).toLocaleDateString('en-CA'), 'd MMM')}` }
  return { tone: 'success', text: 'Live' }
}

function AnnouncementDialog({ open, onOpenChange, editing, onSaved }) {
  const [form, setForm] = useState(() => (editing ? rowToForm(editing) : { ...BLANK_FORM }))
  const [errors, setErrors] = useState({})
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const { row } = formToRow(form)
  const preview = previewBanner(row)
  const [save, saving] = useAction(async () => {
    const r = formToRow(form)
    setErrors(r.errors)
    if (!r.valid) return
    const { enabled: _keep, ...payload } = r.row
    await saveAnnouncement(editing ? payload : { ...payload, enabled: true }, editing?.id)
    toast.success(editing ? 'Announcement updated' : 'Announcement published')
    onSaved()
    onOpenChange(false)
  })
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'Edit announcement' : 'New announcement'}
      description="Shown in the banner slot of the web and phone apps, to the audience you choose."
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      pending={saving}
      submitLabel={editing ? 'Save changes' : 'Publish'}
      className="md:max-w-2xl"
    >
      <Field
        label="Key"
        error={errors.key}
        hint="A short name people’s dismissals are remembered by. Fixed once published: edit the text, not the key."
      >
        <Input value={form.key} disabled={!!editing} onChange={(e) => set({ key: e.target.value })} placeholder="e.g. new-year-offer" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Kind" error={errors.kind}>
          <Select value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
            {KIND_OPTIONS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority (0–100)" error={errors.priority} hint="Higher shows first.">
          <Input inputMode="numeric" value={form.priority} onChange={(e) => set({ priority: e.target.value })} />
        </Field>
      </div>
      <Field label="Title" error={errors.title}>
        <Input value={form.title} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field label="Message" error={errors.body}>
        <Textarea rows={2} value={form.body} onChange={(e) => set({ body: e.target.value })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Button text" error={errors.cta_label}>
          <Input value={form.cta_label} onChange={(e) => set({ cta_label: e.target.value })} placeholder="e.g. See what’s new" />
        </Field>
        <Field label="Button goes to" error={errors.link} hint="An app path (/finance) or an https:// link.">
          <Input value={form.link} onChange={(e) => set({ link: e.target.value })} placeholder="/goals" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Starts (optional)">
          <Input type="date" value={form.starts} onChange={(e) => set({ starts: e.target.value })} />
        </Field>
        <Field label="Ends (optional)" error={errors.ends} hint="It disappears by itself at the end of this day.">
          <Input type="date" value={form.ends} onChange={(e) => set({ ends: e.target.value })} />
        </Field>
      </div>
      <fieldset className="space-y-3 rounded-lg border border-border p-3">
        <legend className="px-1 text-[13px] font-medium">Audience</legend>
        <div className="flex flex-wrap gap-4">
          <Checkbox checked={form.web} onChange={(v) => set({ web: v })} label="Web app" />
          <Checkbox checked={form.mobile} onChange={(v) => set({ mobile: v })} label="Phone app" />
        </div>
        {errors.web && (
          <p role="alert" className="text-xs text-danger">
            {errors.web}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Accounts at least this many days old" error={errors.min_age}>
            <Input inputMode="numeric" value={form.min_age} onChange={(e) => set({ min_age: e.target.value })} placeholder="any" />
          </Field>
          <Field label="Show to this % of people" error={errors.rollout} hint="Stable per person; raising it never removes anyone.">
            <Input inputMode="numeric" value={form.rollout} onChange={(e) => set({ rollout: e.target.value })} placeholder="everyone" />
          </Field>
        </div>
      </fieldset>
      <Switch checked={form.dismissible} onChange={(v) => set({ dismissible: v })} label="People can dismiss it" />
      <div aria-label="Preview">
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">Preview</p>
        {preview ? (
          <div className="overflow-hidden rounded-lg border border-border">
            <BannerCard banner={preview} onAction={() => {}} onDismiss={() => {}} />
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
            Add a key and a title to see it.
          </p>
        )}
      </div>
    </FormDialog>
  )
}

/** Writing the announcements the apps show. Only administrators reach this page; the database enforces it too (row-level security). */
export function AnnouncementsAdmin() {
  const { data, loading, error, reload } = useLoad(() => listAllAnnouncements(), [])
  const confirm = useConfirm()
  const [dialog, setDialog] = useState(null) // { editing } | null
  const [toggle] = useAction((r) => setAnnouncementEnabled(r.id, !r.enabled).then(reload))
  const remove = async (r) => {
    if (
      !(await confirm({
        title: `Delete “${r.title}”?`,
        description: 'It disappears from every device. People who dismissed it keep that record, which is harmless.',
        confirmLabel: 'Delete',
      }))
    )
      return
    try {
      await deleteAnnouncement(r.id)
      toast.success('Announcement deleted')
      reload()
    } catch (e) {
      toast.error(e.message)
    }
  }
  const now = Date.now()
  return (
    <Card>
      <CardHeader className="flex-wrap gap-2">
        <CardTitle as="h3">Announcements</CardTitle>
        <Button size="sm" onClick={() => setDialog({ editing: null })}>
          <Plus className="h-4 w-4" aria-hidden /> New announcement
        </Button>
      </CardHeader>
      <CardContent>
        {loading && !data ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={`${error.message} (Run migration 0037_smart_banners.sql if you have not yet.)`} onRetry={reload} />
        ) : !data?.length ? (
          <EmptyState
            icon={Megaphone}
            title="No announcements yet"
            description="Product news, offers and maintenance notices you add here appear in the banner at the top of the app."
          />
        ) : (
          <ul className="divide-y divide-border" aria-label="Announcements">
            {data.map((r) => {
              const w = window_(r, now)
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{r.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {r.key} · {KIND_OPTIONS.find((k) => k.value === r.kind)?.label ?? r.kind} · priority {r.priority}
                    </p>
                  </div>
                  <Badge tone={w.tone}>{w.text}</Badge>
                  <Switch checked={r.enabled} onChange={() => toggle(r)} label={`${r.enabled ? 'Turn off' : 'Turn on'} ${r.title}`} />
                  <Button size="icon-sm" variant="ghost" aria-label={`Edit ${r.title}`} onClick={() => setDialog({ editing: r })}>
                    <Pencil className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete ${r.title}`} onClick={() => remove(r)}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
      {dialog && (
        <AnnouncementDialog
          key={dialog.editing?.id ?? 'new'}
          open
          editing={dialog.editing}
          onOpenChange={(o) => !o && setDialog(null)}
          onSaved={reload}
        />
      )}
    </Card>
  )
}
