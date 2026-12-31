import { useRef, useState } from 'react'
import { FileJson, Upload } from 'lucide-react'
import { NOT_IN_BACKUP } from '@lifetrack/constants/schema'
import { SectionLoader } from '@/components/loaders/SectionLoader'
import { openSyncCenter } from '@/components/sync/syncCenterState'
import { SettingsSection } from '@/components/shared/SettingsSection'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/misc'
import { useAction } from '@/hooks/useAction'
import { useToday } from '@/hooks/useToday'
import { fmtDateTime } from '@/lib/dates'
import { deviceZone } from '@/lib/device'
import { AppError } from '@/services/errors'
import { logAudit } from '@/services/auditLog'
import { analyzeBackup, importBackup, makeBackup, MAX_BACKUP_BYTES, parseBackup, summarizeBackup, tableName } from '@/services/backup'
import { download } from '@/services/csv'
import { markRestore, unfinishedRestore } from '@/services/restoreMarker'

// When the backup was made, as the person reads it; a hand-edited or missing date says so instead of "Invalid Date".
const exportedAt = (v) => {
  const d = v ? new Date(v) : null
  return d && Number.isFinite(d.getTime()) ? `exported ${fmtDateTime(d, deviceZone(), 'd MMM yyyy')}` : 'export date unknown'
}

const sum = (plan, key) => plan.reduce((n, p) => n + p[key], 0)
const changesWait = (n) => (n === 1 ? '1 change made here is' : `${n} changes made here are`)
const SHOWN = 20 // refused records listed one by one

/** Full JSON backup, and restore (a merge by id: restoring never deletes anything that already exists). */
export function BackupCard() {
  const file = useRef(null)
  const [pending, setPending] = useState(null) // a parsed backup waiting for confirmation
  const [progress, setProgress] = useState(null)
  const [waiting, setWaiting] = useState(0) // changes that were not in the last backup made here
  const [refused, setRefused] = useState(null) // what the last restore could not bring back
  const [stopped, setStopped] = useState(unfinishedRestore)
  const today = useToday() // the file is named after the day in the person's time zone, not the UTC date

  const [exportAll, exporting] = useAction(
    async () => {
      const backup = await makeBackup()
      download(`lifetrack-backup-${today}.json`, backup.text, 'application/json')
      setWaiting(backup.waiting)
      void logAudit('export', 'backup', 'Full backup downloaded', { records: backup.records })
      return backup
    },
    { success: (b) => `Backup downloaded: ${b.records.toLocaleString()} records` },
  )
  const [pick] = useAction(async (f) => {
    // Checked before reading: a huge file would otherwise be read into memory whole (and freeze the tab) only to be refused.
    if (f.size > MAX_BACKUP_BYTES) throw new AppError('That backup file is too large.')
    const backup = parseBackup(await f.text())
    setRefused(null)
    setPending({ ...backup, name: f.name, plan: await analyzeBackup(backup) })
  })
  const [restore, restoring] = useAction(
    async () => {
      setProgress({ done: 0, total: 1 })
      try {
        const left = await importBackup(pending, (done, total) => setProgress({ done, total }))
        void logAudit('import', 'backup', 'Backup restored', {
          file_rows: Object.values(pending.tables ?? {}).reduce((n, r) => n + (r?.length ?? 0), 0),
        })
        setRefused(left)
        if (!left.length) setPending(null)
        return left
      } finally {
        setProgress(null)
        setStopped(unfinishedRestore())
      }
    },
    {
      success: (left) =>
        left.length ? `Backup restored, except ${left.length} ${left.length === 1 ? 'record' : 'records'}` : 'Backup restored',
    },
  )

  return (
    <SettingsSection
      icon={FileJson}
      title="Your data"
      desc="Export everything any time. Restoring merges into this account and never deletes existing data."
    >
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={exportAll} loading={exporting}>
          <FileJson className="h-4 w-4" />
          Export JSON backup
        </Button>
        <Button variant="outline" onClick={() => file.current?.click()}>
          <Upload className="h-4 w-4" />
          Restore from JSON…
        </Button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          data-testid="import-file"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) pick(f)
          }}
        />
      </div>
      {waiting > 0 && (
        <p role="alert" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          {changesWait(waiting)} not in that backup: the server does not have {waiting === 1 ? 'it' : 'them'} yet.{' '}
          <button type="button" className="font-semibold underline" onClick={() => openSyncCenter()}>
            See what is waiting
          </button>
          , then export again.
        </p>
      )}
      {stopped && !restoring && (
        <p role="alert" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          The last restore did not finish
          {stopped.done < stopped.total && `: ${stopped.done.toLocaleString()} of ${stopped.total.toLocaleString()} records are in`}. Choose{' '}
          {stopped.name ?? 'the same file'} again to continue. Nothing is added twice.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              markRestore(null)
              setStopped(null)
            }}
          >
            Dismiss
          </button>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Changes made on your phone without a connection are in a backup once the phone has been online.
      </p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer font-medium">What is not in a backup</summary>
        <ul className="mt-1.5 list-disc space-y-1 pl-4">
          {NOT_IN_BACKUP.map(({ what }) => (
            <li key={what}>{what}.</li>
          ))}
        </ul>
      </details>
      <Dialog
        open={!!pending}
        onOpenChange={(o) => !o && !restoring && setPending(null)}
        title={refused?.length ? 'Not everything came back' : 'Restore backup?'}
        description={pending && `${pending.name} · ${exportedAt(pending.exported_at)}`}
        footer={
          <>
            <Button variant="outline" disabled={restoring} onClick={() => setPending(null)}>
              {refused?.length ? 'Close' : 'Cancel'}
            </Button>
            <Button onClick={restore} loading={restoring}>
              {refused?.length ? 'Try again' : 'Restore'}
            </Button>
          </>
        }
      >
        {pending && refused?.length > 0 && !restoring && (
          <div className="space-y-2 text-sm" data-testid="restore-refused">
            <p>
              {refused.length === 1 ? 'This record' : `These ${refused.length} records`} could not be restored. Everything else is in your
              account.
            </p>
            <ul className="space-y-2">
              {refused.slice(0, SHOWN).map((r, i) => (
                <li key={i}>
                  <b>{r.name}</b> <span className="text-muted-foreground">· {r.table}</span>
                  <br />
                  <span className="text-[13px] text-muted-foreground">{r.reason}</span>
                </li>
              ))}
            </ul>
            {refused.length > SHOWN && <p className="text-muted-foreground">and {refused.length - SHOWN} more</p>}
          </div>
        )}
        {pending && (!refused?.length || restoring) && (
          <div className="space-y-3 text-sm">
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
              {summarizeBackup(pending).map((s) => (
                <li key={s.table} className="flex justify-between">
                  <span className="text-muted-foreground">{tableName(s.table)}</span>
                  <b>{s.count}</b>
                </li>
              ))}
            </ul>
            {pending.plan && (
              <p data-testid="restore-plan" className="rounded-lg border border-border bg-surface-2/50 p-2.5 text-[13px]">
                <b>{sum(pending.plan, 'fresh')}</b> new records will be added; <b>{sum(pending.plan, 'changed')}</b> are different here now
                and go back to the backup's values; <b>{sum(pending.plan, 'same')}</b> are already the same.
              </p>
            )}
            {pending.ignored?.length > 0 && (
              <p className="text-xs text-warning">LifeTrack does not know these fields and leaves them out: {pending.ignored.join(', ')}</p>
            )}
            {restoring && <SectionLoader message="Restoring your data..." minHeight={120} />}
            {progress && <Progress value={(progress.done / progress.total) * 100} label="Import progress" />}
            <p className="text-xs text-muted-foreground">Records are merged into your account. Nothing you already have is deleted.</p>
          </div>
        )}
      </Dialog>
    </SettingsSection>
  )
}
