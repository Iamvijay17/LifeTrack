import { useRef, useState } from 'react'
import { FileJson, Upload } from 'lucide-react'
import { SectionLoader } from '@/components/loaders/SectionLoader'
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
import { analyzeBackup, buildExport, importBackup, MAX_BACKUP_BYTES, parseBackup, summarizeBackup } from '@/services/backup'
import { download } from '@/services/csv'

// When the backup was made, as the person reads it; a hand-edited or missing date says so instead of "Invalid Date".
const exportedAt = (v) => {
  const d = v ? new Date(v) : null
  return d && Number.isFinite(d.getTime()) ? `exported ${fmtDateTime(d, deviceZone(), 'd MMM yyyy')}` : 'export date unknown'
}

/** Full JSON backup, and restore (a merge by id: restoring never deletes anything that already exists). */
export function BackupCard() {
  const file = useRef(null)
  const [pending, setPending] = useState(null) // a parsed backup waiting for confirmation
  const [progress, setProgress] = useState(null)
  const today = useToday() // the file is named after the day in the person's time zone, not the UTC date

  const [exportAll, exporting] = useAction(
    async () => {
      const data = await buildExport()
      download(`lifetrack-backup-${today}.json`, JSON.stringify(data, null, 2), 'application/json')
      void logAudit('export', 'backup', 'Full backup downloaded', { tables: Object.keys(data.tables ?? {}).length })
    },
    { success: 'Backup downloaded' },
  )
  const [pick] = useAction(async (f) => {
    // Checked before reading: a huge file would otherwise be read into memory whole (and freeze the tab) only to be refused.
    if (f.size > MAX_BACKUP_BYTES) throw new AppError('That backup file is too large.')
    const backup = parseBackup(await f.text())
    setPending({ ...backup, name: f.name, plan: await analyzeBackup(backup) })
  })
  const [restore, restoring] = useAction(
    async () => {
      setProgress({ done: 0, total: 1 })
      try {
        await importBackup(pending, (done, total) => setProgress({ done, total }))
        void logAudit('import', 'backup', 'Backup restored', {
          file_rows: Object.values(pending.tables ?? {}).reduce((n, r) => n + (r?.length ?? 0), 0),
        })
      } finally {
        setProgress(null)
      }
      setPending(null)
    },
    { success: 'Backup restored' },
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
      <Dialog
        open={!!pending}
        onOpenChange={(o) => !o && !restoring && setPending(null)}
        title="Restore backup?"
        description={pending && `${pending.name} · ${exportedAt(pending.exported_at)}`}
        footer={
          <>
            <Button variant="outline" disabled={restoring} onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button onClick={restore} loading={restoring}>
              Restore
            </Button>
          </>
        }
      >
        {pending && (
          <div className="space-y-3 text-sm">
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
              {summarizeBackup(pending).map((s) => (
                <li key={s.table} className="flex justify-between">
                  <span className="text-muted-foreground">{s.table}</span>
                  <b>{s.count}</b>
                </li>
              ))}
            </ul>
            {pending.plan && (
              <p data-testid="restore-plan" className="rounded-lg border border-border bg-surface-2/50 p-2.5 text-[13px]">
                <b>{pending.plan.reduce((a, p) => a + p.fresh, 0)}</b> new records will be added;{' '}
                <b>{pending.plan.reduce((a, p) => a + p.existing, 0)}</b> already exist in this account and will be updated to the backup's
                values.
              </p>
            )}
            {restoring && <SectionLoader message="Restoring your data..." minHeight={120} />}
            {progress && <Progress value={(progress.done / progress.total) * 100} label="Import progress" />}
            <p className="text-xs text-muted-foreground">Records are merged by ID into your account. Existing data is kept.</p>
          </div>
        )}
      </Dialog>
    </SettingsSection>
  )
}
