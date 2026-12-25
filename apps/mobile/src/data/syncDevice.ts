// The real waiting changes of this phone: the encrypted files (waitingDevice.ts), the signed-in person's connection to the database, and the app lock.
import { AppError, isNotInstalled, isSessionEnded } from '@lifetrack/data'
import { tableOpen } from '@lifetrack/core/moduleLocks'
import { security } from '../lib/security'
import { db, storedSession } from '../lib/supabase'
import { connection } from './connection'
import { createSync, type SyncDb } from './sync'
import { waitingDisk } from './waitingDevice'

async function isOpen(table: string): Promise<boolean> {
  try {
    return !security || tableOpen(await security.getState(), table)
  } catch (e) {
    if (isNotInstalled(e)) return true // a database without locks
    throw isSessionEnded(e) ? Object.assign(new AppError('Your session has expired. Please sign in again.'), { code: 'jwt' }) : e
  }
}

export const sync = createSync({ disk: waitingDisk, db: db as unknown as SyncDb, connection, isOpen, wake: () => storedSession?.renewAgain() })
