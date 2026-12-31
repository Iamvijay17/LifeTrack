import { api, store } from '../../data/client'
import { useAction } from '../../hooks/useAction'
import { showSmartToast } from '../smart/SmartToast'
import type { RowOf } from '../../data/rows'

type Task = RowOf<'tasks'>
/** Its own id per task and no quiet time: Undo must always belong to the task that was tapped last. */
const say = (task: Task, title: string, undo?: () => void) =>
  showSmartToast({ id: `task:${task.id}`, tone: 'success', title, description: task.title, dedupeMs: 0, action: undo && { label: 'Undo', onPress: undo } })
const putBack = (task: Task, fields: (keyof Task)[]) => store.update('tasks', task.id, Object.fromEntries(fields.map((f) => [f, task[f] ?? null])))

/**
 * Completes a task and offers Undo, which puts back the status it had. A repeating task has already made its next occurrence, which Undo could not take back,
 * so as on the web it gets the message without Undo; it can still be un-ticked in the list. Gives back true once it is saved.
 */
export function useCompleteTask(today: string) {
  const [undo] = useAction((t: Task) => putBack(t, ['status', 'started_at', 'completed_at']))
  return useAction(async (shown: Task) => {
    // The next occurrence is a copy, so it must be made from the task as it is now, not as it was saved on this phone.
    const task: Task = await store.current('tasks', shown)
    await api.setTaskStatus(task, 'done', today)
    say(task, 'Task completed', task.recurrence && task.recurrence !== 'none' ? undefined : () => { void undo(task) })
    return true
  })
}

/** Moves a task to today. It keeps its time of day; only the date changes. */
export function useMoveToToday(today: string) {
  const [undo] = useAction((t: Task) => putBack(t, ['due_date']))
  return useAction(async (task: Task) => {
    await store.update('tasks', task.id, { due_date: today })
    say(task, 'Moved to today', () => { void undo(task) })
  })
}
