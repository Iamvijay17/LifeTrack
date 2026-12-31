import { useState } from 'react'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { SectionLoader } from '@/components/loaders/SectionLoader'
import { SettingsSection } from '@/components/shared/SettingsSection'
import { TypedConfirmDialog } from '@/components/shared/TypedConfirmDialog'
import { Button } from '@/components/ui/button'
import { useAction } from '@/hooks/useAction'
import { useAuth } from '@/hooks/useAuth'
import * as store from '@/hooks/store'
import { assertUnlocked } from '@/services/backup'
import { db } from '@/services/db'
import { useDemo } from '@/services/demo'
import { markRestore } from '@/services/restoreMarker'
import * as offline from '@/sync'
import { clearQueries, clearViewed } from '@/features/search/history'
import { TABLES } from '@lifetrack/constants/schema'

/** Deletes every record (children before parents) but keeps the account and settings. */
export function EraseCard() {
  const { user } = useAuth()
  const demo = useDemo()
  const [open, setOpen] = useState(false)
  const [erase, erasing] = useAction(
    async () => {
      const tables = [...TABLES].reverse()
      await assertUnlocked()
      await db.list(tables[0]) // without a connection this fails, and nothing is deleted anywhere
      if (!demo) {
        // What this browser keeps goes first: sent later, a change that is still waiting would bring back what is deleted now.
        await offline.wipeAll(user.id)
        clearQueries()
        clearViewed()
      }
      for (const table of tables) {
        const ids = (await db.list(table)).map((r) => r.id)
        if (ids.length) await store.removeMany(table, ids)
      }
      await assertUnlocked() // a table that was locked meanwhile looked empty
      markRestore(null) // a restore that was stopped before this has nothing to continue
      await store.refetchLoaded()
      setOpen(false)
    },
    { success: 'All your data was erased. Your account and settings are kept.' },
  )
  return (
    <SettingsSection
      icon={AlertTriangle}
      title="Erase all data"
      desc="Deletes every task, habit, note, log and record, including your nutrition targets and favourite foods, but keeps your account and app settings. This cannot be undone. Your audit history still shows what was deleted, until you erase that too."
    >
      <Button variant="outline" className="border-danger/50 text-danger hover:bg-danger/10" onClick={() => setOpen(true)}>
        <Trash2 className="h-4 w-4" />
        Erase all data…
      </Button>
      <TypedConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Erase all data?"
        description="Download a JSON backup first if you might want anything back."
        phrase="ERASE"
        confirmLabel="Erase everything"
        pending={erasing}
        onConfirm={() => erase()}
      >
        {erasing && <SectionLoader message="Erasing your data..." minHeight={100} />}
        <p className="mb-3 flex items-start gap-2 text-sm text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          This applies to every device signed in to your account.
        </p>
      </TypedConfirmDialog>
    </SettingsSection>
  )
}
