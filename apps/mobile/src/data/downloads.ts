import type { Row } from './queryStore'

type Edit = (rows: Row[]) => Row[]

/**
 * A table asked for before a change was confirmed can arrive after it, and without it: the row that was just saved would vanish from the screen until the next
 * download. So what the server confirmed meanwhile is done to the downloaded rows as well.
 */
export function createDownloads() {
  const missed = new Map<string, Set<Edit[]>>()
  return {
    confirmed: (table: string, edit: Edit) => missed.get(table)?.forEach((edits) => edits.push(edit)),
    /** Wraps the function that downloads a table. */
    watched: (list: (table: string) => Promise<Row[]>) => async (table: string): Promise<Row[]> => {
      const edits: Edit[] = []
      const running = missed.get(table) ?? new Set<Edit[]>()
      missed.set(table, running.add(edits))
      try {
        const rows = await list(table)
        return edits.reduce((r, edit) => edit(r), rows)
      } finally {
        running.delete(edits)
      }
    },
  }
}
export type Downloads = ReturnType<typeof createDownloads>
