import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addDays, dateStrInTz, todayStr, zonedToMs } from '@/lib/dates'
import { db, freshBackend, renderApp, signedInUser } from '../components/helpers'

// Right-click menus through the real app and the in-browser backend: what a person does, and what ends up stored.
vi.setConfig({ testTimeout: 60_000 })
const TZ = 'Asia/Kolkata'
let TODAY
beforeEach(async () => {
  await freshBackend()
  await signedInUser()
  TODAY = todayStr(TZ)
})

const rightClick = (el, pos = { clientX: 200, clientY: 160 }) => fireEvent.contextMenu(el, pos)
const item = (name) => screen.findByRole('menuitem', { name })
const choice = (name) => screen.findByRole('menuitemradio', { name })
/** Presses Undo on the toast with this message (earlier toasts have their own Undo and stay for a few seconds). */
const undoToast = async (user, text) => {
  const toast = (await screen.findByText(text)).closest('[data-sonner-toast]')
  await user.click(within(toast).getByRole('button', { name: 'Undo' }))
}
const rows = (table) => db.list(table)
const gone = () => waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
describe('Tasks (Daily Planner)', () => {
  // The row's own title: a due-today notification banner carries the same words, depending on the time of day the test runs.
  const taskRow = async (title) => (await screen.findByText(title, { selector: '.lt-strike' }, { timeout: 40_000 })).closest('li')

  it('page menu adds a task for the viewed day; a row menu completes, reprioritises, re-dates, recategorises, duplicates, renames and deletes', async () => {
    const user = userEvent.setup()
    await db.insert('tasks', [{ title: 'Write report', due_date: TODAY, priority: 'medium', category: 'Personal' }])
    renderApp('/planner')
    const row = await taskRow('Write report')

    // page-level: empty space offers "New task"
    rightClick(screen.getByRole('main'))
    await user.click(await item(/New task for/))
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // complete (and undo)
    rightClick(row)
    await user.click(await item('Mark complete'))
    await waitFor(async () => expect((await rows('tasks'))[0].status).toBe('done'))
    await undoToast(user, 'Task completed')
    await waitFor(async () => expect((await rows('tasks'))[0].status).toBe('pending'))

    // priority
    rightClick(await taskRow('Write report'))
    await user.click(await item('Priority'))
    await user.click(await choice('High'))
    await waitFor(async () => expect((await rows('tasks'))[0].priority).toBe('high'))

    // due date
    rightClick(await taskRow('Write report'))
    await user.click(await item('Due date'))
    await user.click(await item('Tomorrow'))
    await waitFor(async () => expect((await rows('tasks'))[0].due_date).not.toBe(TODAY))
    await undoToast(user, /^Due /) // it left today's list; Undo brings it back
    await waitFor(async () => expect((await rows('tasks'))[0].due_date).toBe(TODAY))

    // category
    rightClick(await taskRow('Write report'))
    await user.click(await item('Move to category'))
    await user.click(await choice('Learning'))
    await waitFor(async () => expect((await rows('tasks'))[0].category).toBe('Learning'))

    // duplicate
    rightClick(await taskRow('Write report'))
    await user.click(await item('Duplicate'))
    await waitFor(async () => expect((await rows('tasks')).map((t) => t.title).sort()).toEqual(['Write report', 'Write report (copy)']))

    // rename
    rightClick(await taskRow('Write report (copy)'))
    await user.click(await item('Rename'))
    const dialog = await screen.findByRole('dialog', { name: 'Rename task' })
    await user.clear(within(dialog).getByLabelText('Title'))
    await user.type(within(dialog).getByLabelText('Title'), 'Second report')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect((await rows('tasks')).map((t) => t.title)).toContain('Second report'))

    // delete asks first
    rightClick(await taskRow('Second report'))
    await user.click(await item('Delete task'))
    const confirm = await screen.findByRole('dialog')
    expect((await rows('tasks')).length).toBe(2)
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect((await rows('tasks')).map((t) => t.title)).toEqual(['Write report']))
  })

  it('several selected tasks get bulk actions', async () => {
    const user = userEvent.setup()
    await db.insert('tasks', [
      { title: 'One', due_date: TODAY },
      { title: 'Two', due_date: TODAY },
      { title: 'Three', due_date: TODAY },
    ])
    renderApp('/planner')
    const one = await taskRow('One')
    await user.keyboard('{Control>}')
    await user.click(one)
    await user.click(await taskRow('Two'))
    await user.keyboard('{/Control}')
    expect(await screen.findByText('2 tasks selected')).toBeInTheDocument()
    rightClick(await taskRow('Two'))
    await user.click(await item('Priority'))
    await user.click(await choice('Low'))
    await waitFor(async () =>
      expect(
        (await rows('tasks'))
          .filter((t) => t.priority === 'low')
          .map((t) => t.title)
          .sort(),
      ).toEqual(['One', 'Two']),
    )
    rightClick(await taskRow('One'))
    await user.click(await item('Delete 2 tasks'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete 2' }))
    await waitFor(async () => expect((await rows('tasks')).map((t) => t.title)).toEqual(['Three']))
  })
})

describe('Dashboard', () => {
  it('empty-space menu refreshes and starts editing; in edit mode a widget menu hides it, and Cancel brings it back', async () => {
    const user = userEvent.setup()
    await db.insert('tasks', [{ title: 'Seed', due_date: TODAY }])
    renderApp('/')
    await screen.findByTestId('widget-grid', {}, { timeout: 40_000 })
    rightClick(screen.getByRole('main'))
    expect(await item('Refresh data')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Add widget' })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'Edit dashboard' }))
    expect(await screen.findByTestId('edit-bar')).toBeInTheDocument()

    // a widget: its menu now has the editing actions; hide it, then Cancel puts the saved layout back
    const widget = within(screen.getByTestId('widget-grid')).getAllByText(/./, { selector: '[data-widget] *' })[0].closest('[data-widget]')
    const key = widget.dataset.widget
    rightClick(widget)
    await user.click(await item('Hide for now'))
    await waitFor(() => expect(screen.getByTestId('widget-grid').querySelector(`[data-widget="${key}"]`)).toBeNull())
    await user.click(within(screen.getByTestId('edit-bar')).getByRole('button', { name: 'Cancel' }))
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(screen.getByTestId('widget-grid').querySelector(`[data-widget="${key}"]`)).not.toBeNull())
    expect(screen.queryByTestId('edit-bar')).toBeNull()
    void gone
  })
})

describe('Calendar', () => {
  const openCalendar = async () => {
    renderApp('/calendar?view=month')
    await screen.findByTestId('calendar', {}, { timeout: 40_000 })
    await waitFor(() => expect(screen.queryByRole('status', { name: /loading/i })).toBeNull())
  }
  // Hours and days are the account's, wherever the test runs.
  const at = (time) => new Date(zonedToMs(TODAY, time, TZ)).toISOString()
  const startDay = async () => dateStrInTz((await rows('calendar_events'))[0].starts_at, TZ)

  it('an empty day offers new event / new task, and an event can be edited, re-dated, given a reminder, duplicated and deleted', async () => {
    const user = userEvent.setup()
    await db.insert('calendar_events', [
      { title: 'Standup', starts_at: at('15:00'), ends_at: at('16:00'), timezone: TZ, alert_minutes: [] },
    ])
    await openCalendar()

    // an empty month cell
    rightClick(screen.getByTestId(`cell-${TODAY}`))
    expect(await item(/^New event/)).toBeInTheDocument()
    await user.click(await item(/^New task/))
    expect(await screen.findByRole('dialog', { name: /New task/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // the event: reminder
    const chip = () => screen.getAllByText('Standup')[0].closest('[data-cal-item]')
    rightClick(await waitFor(chip))
    await user.click(await item('Set reminder'))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: '15 minutes before' }))
    await waitFor(async () => expect((await rows('calendar_events'))[0].alert_minutes).toEqual([15]))

    // change date
    rightClick(chip())
    await user.click(await item('Change date'))
    await user.click(await item('Tomorrow'))
    await waitFor(async () => expect(await startDay()).toBe(addDays(TODAY, 1)))
    const moved = (await screen.findByText(/^Moved to/)).closest('[data-sonner-toast]')
    await user.click(within(moved).getByRole('button', { name: 'Undo' })) // and back (the earlier toast has its own Undo)
    await waitFor(async () => expect(await startDay()).toBe(TODAY))

    // duplicate
    rightClick(chip())
    await user.click(await item('Duplicate'))
    await waitFor(async () => expect((await rows('calendar_events')).map((e) => e.title).sort()).toEqual(['Standup', 'Standup (copy)']))

    // delete (asks first)
    rightClick(screen.getAllByText('Standup (copy)')[0].closest('[data-cal-item]'))
    await user.click(await item('Delete event'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect((await rows('calendar_events')).map((e) => e.title)).toEqual(['Standup']))
  })

  it('a task on the calendar can be completed and re-dated from its menu', async () => {
    const user = userEvent.setup()
    await db.insert('tasks', [{ title: 'Call the bank', due_date: TODAY }])
    await openCalendar()
    const chip = () => screen.getAllByText('Call the bank')[0].closest('[data-cal-item]')
    rightClick(await waitFor(chip))
    await user.click(await item('Mark complete'))
    await waitFor(async () => expect((await rows('tasks'))[0].status).toBe('done'))
    rightClick(chip())
    await user.click(await item('Mark incomplete'))
    await waitFor(async () => expect((await rows('tasks'))[0].status).toBe('pending'))
    rightClick(chip())
    await user.click(await item('Change date'))
    await user.click(await item('In a week'))
    await waitFor(async () => expect((await rows('tasks'))[0].due_date).not.toBe(TODAY))
  })
})

describe('Career & Learning', () => {
  it('a study goal: complete (undo), add a study session for it, view progress, rename, duplicate, delete', async () => {
    const user = userEvent.setup()
    await db.insert('goals', [
      { title: 'Finish DSA course', category: 'Learning', target_minutes: 600, status: 'active', period: 'monthly' },
    ])
    renderApp('/learning')
    await user.click(await screen.findByRole('tab', { name: 'Goals' }, { timeout: 40_000 }))
    // The card's own title: a message about the goal repeats it for a few seconds.
    const card = async (t) => (await screen.findByText(t, { ignore: '[data-title]' })).closest('.lt-card')

    // empty space: page menu
    rightClick(screen.getByRole('main'))
    expect(await item('New goal')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Log study session' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })

    rightClick(await card('Finish DSA course'))
    await user.click(await item('Mark complete'))
    await waitFor(async () => expect((await rows('goals'))[0].status).toBe('completed'))
    await undoToast(user, 'Goal completed')
    await waitFor(async () => expect((await rows('goals'))[0].status).toBe('active'))

    rightClick(await card('Finish DSA course'))
    await user.click(await item('View progress'))
    await waitFor(() => expect(screen.getAllByText(/of 10h/)).toHaveLength(2)) // on the card, and in the message

    rightClick(await card('Finish DSA course'))
    await user.click(await item('Add study session'))
    const dialog = await screen.findByRole('dialog', { name: 'Log a study session' })
    await user.type(within(dialog).getByLabelText(/minutes/i), '45')
    await user.click(within(dialog).getByRole('button', { name: /Log|Save/ }))
    await waitFor(async () => {
      const [s] = await rows('study_sessions')
      expect(s.goal_id).toBe((await rows('goals'))[0].id)
      expect(s.duration_seconds).toBe(2700)
    })

    rightClick(await card('Finish DSA course'))
    await user.click(await item('Duplicate'))
    await waitFor(async () =>
      expect((await rows('goals')).map((g) => g.title).sort()).toEqual(['Finish DSA course', 'Finish DSA course (copy)']),
    )

    rightClick(await card('Finish DSA course (copy)'))
    await user.click(await item('Delete goal'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect((await rows('goals')).map((g) => g.title)).toEqual(['Finish DSA course']))
  })
})

describe('Job Switch', () => {
  it('an application: update status (undo), follow-up reminder, copy details, schedule interview, delete; a column adds one', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await db.insert('job_applications', [{ company: 'Acme', job_title: 'Platform Engineer', status: 'applied', location: 'Chennai' }])
    renderApp('/jobs')
    const card = async () => (await screen.findByText('Acme', {}, { timeout: 40_000 })).closest('[data-testid="app-card"]')

    // a column's empty space adds an application there
    await card()
    rightClick(screen.getByTestId('col-interview'))
    await user.click(await item(/Add application/))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    rightClick(await card())
    await user.click(await item('Update status'))
    await user.click(await choice('Assessment'))
    await waitFor(async () => expect((await rows('job_applications'))[0].status).toBe('assessment'))
    await undoToast(user, /^Moved to/)
    await waitFor(async () => expect((await rows('job_applications'))[0].status).toBe('applied'))

    rightClick(await card())
    await user.click(await item('Follow-up reminder'))
    await user.click(await item('In a week'))
    await waitFor(async () => expect((await rows('job_applications'))[0].followup_date).toBeTruthy())

    rightClick(await card())
    await user.click(await item('Copy job details'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Platform Engineer at Acme')))

    rightClick(await card())
    await user.click(await item('Schedule interview'))
    expect(await screen.findByRole('dialog', { name: /interview/i })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    rightClick(await card())
    await user.click(await item('Delete application'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await rows('job_applications')).toHaveLength(0))
  })
})

describe('Gym & Fitness', () => {
  it('a workout in History: duplicate (with its sets), mark a skipped day completed, delete; page menu logs a workout', async () => {
    const user = userEvent.setup()
    const [w] = await db.insert('workouts', [
      { workout_date: TODAY, name: 'Push day', status: 'completed', kind: 'strength', duration_minutes: 50 },
    ])
    await db.insert('exercise_logs', [{ workout_id: w.id, exercise_name: 'Bench press', set_number: 1, reps: 8, weight_kg: 60 }])
    await db.insert('workouts', [{ workout_date: TODAY, name: 'Skipped', status: 'skipped', kind: 'other' }])
    renderApp('/fitness?tab=history')
    const row = async (t) => {
      const hits = await screen.findAllByText(t, {}, { timeout: 40_000 })
      return hits.map((h) => h.closest('li')).find((li) => li?.querySelector('button[aria-expanded]')) // not the calendar legend's entry
    }

    rightClick(await row('Push day'))
    await user.click(await item('Duplicate to today'))
    await waitFor(async () => {
      expect((await rows('workouts')).filter((x) => x.name === 'Push day')).toHaveLength(2)
      expect(await rows('exercise_logs')).toHaveLength(2)
    })

    rightClick(await row('Skipped'))
    expect(screen.queryByRole('menuitem', { name: 'Edit workout' })).toBeNull() // only a completed workout has sets to edit
    await user.click(await item('Mark completed'))
    await waitFor(async () => {
      const all = await rows('workouts')
      expect(all.some((x) => x.name === 'Skipped')).toBe(false) // a day marked completed is a workout, no longer called "Skipped"
      expect(all.find((x) => x.name === 'Workout')?.status).toBe('completed')
    })

    rightClick(await row('Workout'))
    await user.click(await item('Delete workout'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect((await rows('workouts')).some((x) => x.name === 'Workout')).toBe(false))

    rightClick(screen.getByRole('main'))
    await user.click(await item('Log workout'))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('an exercise offers its details page only when the database has it', async () => {
    const { exerciseItems } = await import('@/features/fitness/contextMenu')
    const navigate = vi.fn()
    const e = { id: '1', name: 'Squat' }
    expect(exerciseItems(e, { demo: null, navigate })[0].hidden).toBe(true)
    const view = exerciseItems(e, { demo: { id: 'Barbell_Squat' }, navigate })[0]
    view.onSelect()
    expect(navigate).toHaveBeenCalledWith('/fitness/exercises/Barbell_Squat')
  })
})

describe('Food & Nutrition', () => {
  const entry = (o) => ({
    log_date: TODAY,
    log_time: '08:15:00',
    meal_type: 'breakfast',
    name: 'Idli',
    category: 'Tiffin',
    base_key: 'idli',
    variant: '',
    quantity: 2,
    serving_label: '1 idli (40 g)',
    kcal: 116,
    protein_g: 4,
    carbs_g: 24,
    fat_g: 0.8,
    fiber_g: 1.2,
    notes: '',
    ...o,
  })
  it('a food entry: change meal (undo), duplicate, edit, delete; a meal card adds food to that meal', async () => {
    const user = userEvent.setup()
    await db.insert('food_logs', [entry()])
    renderApp('/nutrition')
    const li = async () => (await screen.findAllByText('Idli', {}, { timeout: 40_000 })).map((e) => e.closest('li')).find(Boolean)

    rightClick(await li())
    await user.click(await item('Change meal'))
    await user.click(await choice('Dinner'))
    await waitFor(async () => expect((await rows('food_logs'))[0].meal_type).toBe('dinner'))
    await undoToast(user, /^Moved to/)
    await waitFor(async () => expect((await rows('food_logs'))[0].meal_type).toBe('breakfast'))

    rightClick(await li())
    await user.click(await item('Duplicate'))
    await waitFor(async () => expect(await rows('food_logs')).toHaveLength(2))

    rightClick(await li())
    await user.click(await item('Edit entry'))
    expect(await screen.findByRole('dialog', { name: 'Edit food entry' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    rightClick(screen.getByTestId('meal-lunch'))
    await user.click(await item('Add food to Lunch'))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    rightClick(await li())
    await user.click(await item('Delete entry'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await rows('food_logs')).toHaveLength(1))
  })
})

describe('Finance', () => {
  it('a transaction: change category (undo), duplicate, copy, delete; selected ones are exported and deleted together; the page adds one', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    await db.insert('transactions', [
      { type: 'expense', amount_paise: 25000, category: 'Food', note: 'Lunch', txn_date: TODAY },
      { type: 'expense', amount_paise: 90000, category: 'Food', note: 'Groceries', txn_date: TODAY },
      { type: 'expense', amount_paise: 15000, category: 'Food', note: 'Coffee beans', txn_date: TODAY },
    ])
    renderApp('/finance')
    const li = async (t) => (await screen.findByText(t, {}, { timeout: 40_000 })).closest('li')
    await li('Lunch')

    rightClick(screen.getByRole('main'))
    expect(await item('Add expense')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Export all as CSV' })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'Add income' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    rightClick(await li('Lunch'))
    await user.click(await item('Change category'))
    await user.click(await choice('Travel'))
    await waitFor(async () => expect((await rows('transactions')).find((t) => t.note === 'Lunch').category).toBe('Travel'))
    await undoToast(user, /^Category:/)
    await waitFor(async () => expect((await rows('transactions')).find((t) => t.note === 'Lunch').category).toBe('Food'))

    rightClick(await li('Lunch'))
    await user.click(await item('Copy transaction'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Lunch')))

    rightClick(await li('Lunch'))
    await user.click(await item('Duplicate'))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // bulk: select two, export them, then delete them
    await user.keyboard('{Control>}')
    await user.click(await li('Groceries'))
    await user.click(await li('Coffee beans'))
    await user.keyboard('{/Control}')
    expect(await screen.findByText('2 transactions selected')).toBeInTheDocument()
    rightClick(await li('Groceries'))
    await user.click(await item('Export 2 transactions as CSV'))
    expect(URL.createObjectURL).toHaveBeenCalled()
    rightClick(await li('Groceries'))
    await user.click(await item('Delete 2 transactions'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete 2' }))
    await waitFor(async () => expect((await rows('transactions')).map((t) => t.note)).toEqual(['Lunch']))

    rightClick(await li('Lunch'))
    await user.click(await item('Delete transaction'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await rows('transactions')).toHaveLength(0))
  })
})

describe('Habits & Routine', () => {
  it('a habit: complete / incomplete, view streak, reset progress (undo), archive; the page adds one', async () => {
    const user = userEvent.setup()
    const [h] = await db.insert('habits', [{ name: 'Meditate', frequency: 'daily', color: '#8B5CF6', start_date: TODAY }])
    renderApp('/habits')
    const card = async () =>
      (await screen.findAllByText('Meditate', {}, { timeout: 40_000 }))
        .map((e) => e.closest('.lt-card'))
        .find((c) => c?.querySelector('button[aria-label$="Meditate"]'))

    await card()
    rightClick(screen.getByRole('main'))
    await user.click(await item('New habit'))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    rightClick(await card())
    await user.click(await item('Mark complete'))
    await waitFor(async () => expect((await rows('habit_logs')).map((l) => [l.habit_id, l.status])).toEqual([[h.id, 'done']]))

    rightClick(await card())
    await user.click(await item('View streak'))
    expect(await screen.findByText(/Current streak/)).toBeInTheDocument()

    rightClick(await card())
    await user.click(await item('Reset progress'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Reset progress' }))
    await waitFor(async () => expect(await rows('habit_logs')).toHaveLength(0))
    await undoToast(user, 'Progress reset')
    await waitFor(async () => expect(await rows('habit_logs')).toHaveLength(1))

    rightClick(await card())
    await user.click(await item('Mark incomplete'))
    await waitFor(async () => expect(await rows('habit_logs')).toHaveLength(0))

    rightClick(await card())
    await user.click(await item('Archive'))
    await waitFor(async () => expect((await rows('habits'))[0].archived_at).toBeTruthy())
  })
})

describe('Notes (a generic card list)', () => {
  it('a note: pin, rename, duplicate, copy, export, delete; selected notes are exported together', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    await db.insert('notes', [
      { title: 'Ideas', body: 'Ship the menu', category: 'General', tags: [] },
      { title: 'Groceries', body: 'Milk', category: 'General', tags: [] },
    ])
    renderApp('/notes')
    const card = async (t) => (await screen.findByText(t, {}, { timeout: 40_000 })).closest('.lt-card')

    rightClick(await card('Ideas'))
    await user.click(await item('Pin to top'))
    await waitFor(async () => expect((await rows('notes')).find((n) => n.title === 'Ideas').pinned).toBe(true))

    rightClick(await card('Ideas'))
    await user.click(await item('Rename'))
    const dialog = await screen.findByRole('dialog', { name: 'Rename note' })
    await user.clear(within(dialog).getByLabelText('Title'))
    await user.type(within(dialog).getByLabelText('Title'), 'Big ideas')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect((await rows('notes')).map((n) => n.title)).toContain('Big ideas'))

    rightClick(await card('Big ideas'))
    await user.click(await item('Copy as Markdown'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('# Big ideas\n\nShip the menu'))

    rightClick(await card('Big ideas'))
    await user.click(await item('Duplicate'))
    await waitFor(async () => expect(await rows('notes')).toHaveLength(3))

    await user.keyboard('{Control>}')
    await user.click(await card('Groceries'))
    await user.click(await card('Big ideas'))
    await user.keyboard('{/Control}')
    rightClick(await card('Groceries'))
    await user.click(await item('Export 2 notes as Markdown'))
    expect(URL.createObjectURL).toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    rightClick(await card('Groceries'))
    await user.click(await item('Delete note'))
    await user.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect((await rows('notes')).map((n) => n.title)).not.toContain('Groceries'))
  })
})
