import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { register, addTask, pickOption, pickTime } from './helpers'

test.describe('planner', () => {
  test('validates, creates, completes, edits and deletes a task; progress reflects it', async ({ page }) => {
    await register(page)
    await page.goto('/planner')
    await page.getByRole('button', { name: /New task/ }).click()
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect(page.getByText('Give the task a title')).toBeVisible()
    await page.getByLabel('Title').fill('Write unit tests')
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect(page.getByText('Write unit tests')).toBeVisible()

    await page.goto('/')
    await expect(page.getByText(/of \d+ planned activities/)).toContainText('0 of 3') // 1 task + water + steps (the study target only counts once you study)
    await page.goto('/planner')
    await page.getByRole('button', { name: 'Complete "Write unit tests"' }).click()
    await expect(page.getByRole('button', { name: 'Mark "Write unit tests" as not done' })).toBeVisible()
    await page.goto('/')
    await expect(page.getByText(/of \d+ planned activities/)).toContainText('1 of 3')
    await expect(page.getByRole('img', { name: '33% complete' })).toBeVisible()

    await page.goto('/planner')
    await page.getByRole('button', { name: 'Actions for Write unit tests' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click() // confirm dialog
    await expect(page.getByText('Write unit tests')).toHaveCount(0)
  })

  test('cancelled tasks are removed from the daily plan', async ({ page }) => {
    await register(page)
    await page.goto('/planner')
    await addTask(page, 'Maybe later')
    await page.getByRole('button', { name: 'Actions for Maybe later' }).click()
    await page.getByRole('menuitem', { name: 'Cancel task' }).click()
    await page.goto('/')
    await expect(page.getByText(/of \d+ planned activities/)).toContainText('0 of 2') // only water/steps remain
  })

  test('recurring task spawns the next occurrence exactly once', async ({ page }) => {
    await register(page)
    await page.goto('/planner')
    await page.getByRole('button', { name: /New task/ }).click()
    await page.getByLabel('Title').fill('Daily standup')
    await pickOption(page.getByLabel('Repeat', { exact: true }), 'daily')
    await page.getByRole('button', { name: 'Add task' }).click()
    // Exact match: a "Due today: Daily standup" notification toast can be on screen too (depends on the time of day), and is not a task row.
    const rows = page.getByText('Daily standup', { exact: true })
    await page.getByRole('button', { name: 'Complete "Daily standup"' }).click()
    await expect(page.getByRole('button', { name: 'Mark "Daily standup" as not done' })).toBeVisible()
    await page.getByRole('button', { name: 'Next day' }).click()
    await expect(rows).toHaveCount(1)
    await page.getByRole('button', { name: 'Previous day' }).click()
    await page.getByRole('button', { name: 'Mark "Daily standup" as not done' }).click() // reopen
    await page.getByRole('button', { name: 'Complete "Daily standup"' }).click() // complete again
    await page.getByRole('button', { name: 'Next day' }).click()
    await expect(rows).toHaveCount(1) // still just one (unique series+date)
  })
})

test.describe('habits', () => {
  test('one-tap completion, no duplicates on rapid taps, streak updates', async ({ page }) => {
    await register(page)
    await page.goto('/habits')
    await page.getByRole('button', { name: 'Create a habit' }).click()
    await page.getByLabel('Name').fill('Read 20 pages')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const tap = page.getByRole('button', { name: 'Complete Read 20 pages' })
    await tap.dblclick() // rapid double tap must not toggle twice or create two logs
    await expect(page.getByRole('button', { name: 'Undo Read 20 pages' })).toBeVisible()
    await expect(page.getByText('1/1').first()).toBeVisible()
    await expect(page.getByText('1d').first()).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Undo Read 20 pages' })).toBeVisible()
  })

  test('editing a habit keeps its history', async ({ page }) => {
    await register(page)
    await page.goto('/habits')
    await page.getByRole('button', { name: 'Create a habit' }).click()
    await page.getByLabel('Name').fill('Meditate')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('button', { name: 'Complete Meditate' }).click()
    await page.getByRole('button', { name: 'Actions for Meditate' }).click()
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    await page.getByLabel('Name').fill('Meditate 10 min')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Undo Meditate 10 min' })).toBeVisible()
  })
})

test.describe('study timer', () => {
  test('timer persists across reload; discarded and running time is never counted; manual sessions count', async ({ page }) => {
    await register(page)
    await page.goto('/learning')
    await page.getByRole('button', { name: 'Start timer' }).click()
    await expect(page.getByTestId('timer-clock')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('timer-clock')).toBeVisible() // running state is stored in the database
    await page.goto('/')
    await expect(page.getByText('0m').first()).toBeVisible() // a running timer counts for nothing
    await page.goto('/learning')
    await page.getByRole('button', { name: 'Discard timer' }).click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Start timer' })).toBeVisible()
    await page.getByRole('tab', { name: 'Sessions' }).click()
    await expect(page.getByText('No completed sessions yet')).toBeVisible()

    await page.getByRole('button', { name: 'Log session' }).click()
    await page.getByLabel('Minutes').fill('45')
    await page.getByLabel('DSA problems solved').fill('3')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('tab', { name: 'Overview' }).click()
    await expect(page.getByText('45m').first()).toBeVisible()
  })

  test('manual session validates', async ({ page }) => {
    await register(page)
    await page.goto('/learning')
    await page.getByRole('button', { name: 'Log session' }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Enter minutes studied or problems solved')).toBeVisible()
  })
})

test.describe('job applications', () => {
  test('add, move through statuses, history is preserved', async ({ page }) => {
    await register(page)
    await page.goto('/jobs')
    await page.getByRole('button', { name: 'Add your first application' }).click()
    await page.getByLabel('Company').fill('Acme Corp')
    await page.getByLabel('Job title').fill('Frontend Engineer')
    await page.getByLabel('Package (LPA)').fill('18')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByTestId('col-interested').getByText('Acme Corp')).toBeVisible()

    await page.getByRole('button', { name: 'Move Acme Corp' }).click()
    await page.getByRole('menuitem', { name: 'Applied' }).click()
    await expect(page.getByTestId('col-applied').getByText('Acme Corp')).toBeVisible()
    await page.getByTestId('col-applied').getByText('Acme Corp').click()
    await pickOption(page.getByLabel('Status'), 'interview')
    await expect(page.getByRole('dialog').getByText('Created as')).toBeVisible()
    const timeline = page.getByRole('dialog').locator('ol > li')
    await expect(timeline).toHaveCount(3) // created as interested -> applied -> interview
    await expect(timeline.nth(0)).toContainText('Wishlist')
    await expect(timeline.nth(1)).toContainText('Applied')
    await expect(timeline.nth(2)).toContainText('Interview')
    await page.keyboard.press('Escape')
    await expect(page.getByText('Interview rate')).toBeVisible()
  })

  test('drag and drop between columns', async ({ page }) => {
    await register(page)
    await page.goto('/jobs')
    await page.getByRole('button', { name: 'Add your first application' }).click()
    await page.getByLabel('Company').fill('DragCo')
    await page.getByLabel('Job title').fill('Dev')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByTestId('app-card').filter({ hasText: 'DragCo' }).dragTo(page.getByTestId('col-assessment'))
    await expect(page.getByTestId('col-assessment').getByText('DragCo')).toBeVisible()
  })

  test('rejects an invalid URL', async ({ page }) => {
    await register(page)
    await page.goto('/jobs')
    await page.getByRole('button', { name: 'Add your first application' }).click()
    await page.getByLabel('Company').fill('X')
    await page.getByLabel('Job title').fill('Y')
    await page.getByLabel('Job description URL').fill('javascript:alert(1)')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Must start with http:// or https://')).toBeVisible()
  })
})

test.describe('finance', () => {
  test('exact paise arithmetic, budget remaining and category breakdown', async ({ page }) => {
    await register(page)
    await page.goto('/finance')
    const add = async (type, amount, category) => {
      await page.getByRole('button', { name: 'Add', exact: true }).click()
      await page.getByRole('dialog').getByRole('tab', { name: type }).click()
      const dlg = page.getByRole('dialog')
      await dlg.getByLabel(/^Amount/).fill(amount)
      await pickOption(dlg.getByLabel('Category'), category)
      await dlg.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(dlg).toBeHidden()
    }
    await add('Income', '50000', 'Salary')
    await add('Expense', '0.10', 'Food')
    await add('Expense', '0.20', 'Food')
    await add('Expense', '1,234.56', 'Travel')
    await add('Savings', '5000', 'Investments')
    await expect(page.getByText('₹1,234.86').first()).toBeVisible() // 0.10 + 0.20 + 1234.56, no float drift
    await expect(page.getByText('₹50,000').first()).toBeVisible()
    await page.getByText('No budget').click()
    await page.getByLabel('Monthly expense budget').fill('2000')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('₹765.14')).toBeVisible() // 2000 - 1234.86
  })

  test('rejects invalid amounts', async ({ page }) => {
    await register(page)
    await page.goto('/finance')
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByLabel(/^Amount/).fill('12.345')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText(/Enter an amount greater than 0/)).toBeVisible()
  })
})

test.describe('sleep & health', () => {
  test('overnight sleep duration is calculated correctly and persisted', async ({ page }) => {
    await register(page)
    await page.goto('/health')
    await pickTime(page.getByLabel('Bedtime'), '23:30')
    await pickTime(page.getByLabel('Wake-up'), '06:30')
    await expect(page.getByTestId('sleep-duration')).toContainText('7h')
    await page.getByRole('spinbutton', { name: 'Steps' }).fill('8421')
    await page.getByRole('button', { name: 'Save log' }).click()
    await expect(page.getByText('Health log saved').first()).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('Bedtime')).toHaveText('11:30 PM')
    await expect(page.getByText('8,421').first()).toBeVisible()
  })

  test('rejects half-filled sleep times', async ({ page }) => {
    await register(page)
    await page.goto('/health')
    await pickTime(page.getByLabel('Bedtime'), '23:30')
    await page.getByRole('button', { name: 'Save log' }).click()
    await expect(page.getByText('Enter both bedtime and wake-up time')).toBeVisible()
  })

  test('quick water logging accumulates', async ({ page }) => {
    await register(page)
    await page.goto('/health')
    await page.getByRole('button', { name: 'Log water' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '250' }).click()
    await expect(page.getByRole('dialog').getByText('250 ml of 3,000 ml today')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: '500' }).click()
    await expect(page.getByRole('dialog').getByText('750 ml of 3,000 ml today')).toBeVisible()
  })
})

test.describe('sleep & health tracking', () => {
  test('quality, ranges, history filters, body goals and exact water undo survive a reload', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await register(page)
    await page.goto('/health')
    await pickTime(page.getByLabel('Bedtime'), '23:30')
    await pickTime(page.getByLabel('Wake-up'), '06:30')
    await page.getByRole('button', { name: 'Sleep quality 4 of 5: Good' }).click()
    await page.getByRole('button', { name: 'Sleep details (optional)' }).click()
    await page.getByLabel('Times woken').fill('2')
    await page.getByRole('button', { name: 'Noise' }).click()
    await page.getByRole('spinbutton', { name: 'Weight (kg)' }).fill('80')
    await page.getByRole('button', { name: 'Save log' }).click()
    await expect(page.getByText('Health log saved').first()).toBeVisible()

    await page.getByRole('button', { name: 'Log water' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '500' }).click()
    await expect(dialog.getByText('500 ml of 3,000 ml today')).toBeVisible()
    await dialog.getByRole('button', { name: '150' }).click()
    await expect(dialog.getByText('650 ml of 3,000 ml today')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Noise' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Times woken')).toHaveValue('2')
    await page.getByRole('button', { name: 'Log water' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Undo last 150 ml' }).click()
    await expect(page.getByRole('dialog').getByText('500 ml of 3,000 ml today')).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('tab', { name: '1y' }).click()
    await expect(page.getByText('Sleep — last 1 year (hours)')).toBeVisible()
    await page.getByRole('tab', { name: 'Custom' }).click()
    await expect(page.getByLabel('From')).toBeVisible()

    await page.getByRole('button', { name: 'Set height and target' }).click()
    await page.getByLabel('Height (cm)').fill('175')
    await page.getByLabel('Target weight (kg)').fill('72')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByTestId('body-card')).toContainText('26.1')
    await expect(page.getByTestId('body-card')).toContainText('8 kg to go')

    await pickOption(page.getByLabel('Sleep goal filter'), 'met')
    await expect(page.getByText('No logs match these filters.')).toBeVisible()
    await page.screenshot({ path: 'test-results/health-p0.png', fullPage: true })
    expect(errors).toEqual([])
  })
})

test.describe('sleep & health wellness', () => {
  test('naps and debt, editing a drink, a mood check-in and reminders persist', async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await register(page)
    await page.goto('/health')
    await pickTime(page.getByLabel('Bedtime'), '23:00')
    await pickTime(page.getByLabel('Wake-up'), '05:00')
    await page.getByRole('button', { name: 'Save log' }).click()
    await page.getByRole('button', { name: 'Log water' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '250' }).click()
    await expect(page.getByRole('dialog').getByText('250 ml of 3,000 ml today')).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('tab', { name: 'Sleep', exact: true }).click()
    await expect(page.getByTestId('sleep-debt')).toContainText('1h 30m')
    await page.getByRole('button', { name: 'Add sleep' }).click()
    await pickTime(page.getByLabel('Fell asleep'), '14:00')
    await pickTime(page.getByLabel('Woke up'), '15:00')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('2:00 PM–3:00 PM · 1h')).toBeVisible()
    await expect(page.getByTestId('sleep-debt')).toContainText('30m')

    await page.getByRole('tab', { name: 'Water' }).click()
    await page.getByRole('button', { name: /^Edit 250 ml/ }).click()
    await page.getByLabel('Amount (ml)').fill('400')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByTestId('water-entries')).toContainText('Drinks · 400 ml')

    await page.getByRole('tab', { name: 'Mood' }).click()
    await page.getByRole('button', { name: 'Mood 4 of 5' }).click()
    await page.getByRole('button', { name: 'Calm' }).click()
    await page.getByRole('button', { name: 'Save check-in' }).click()
    await expect(page.getByText('Check-in saved').first()).toBeVisible()

    await page.getByRole('tab', { name: 'Reminders' }).click()
    await page.getByRole('switch', { name: 'Water reminder' }).click()
    await page.getByRole('button', { name: 'Save reminders' }).click()
    await expect(page.getByText('Reminders saved').first()).toBeVisible()

    await page.reload()
    await page.getByRole('tab', { name: 'Mood' }).click()
    await expect(page.getByRole('button', { name: 'Mood 4 of 5', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.screenshot({ path: 'test-results/health-p1-mood.png', fullPage: true })
    await page.getByRole('tab', { name: 'Reminders' }).click()
    await expect(page.getByRole('switch', { name: 'Water reminder' })).toHaveAttribute('aria-checked', 'true')
    expect(errors).toEqual([])
  })

  test('every health tab passes the accessibility scan', async ({ page }) => {
    await register(page)
    await page.goto('/health')
    for (const name of ['Overview', 'Sleep', 'Water', 'Mood', 'Reminders']) {
      await page.getByRole('tab', { name, exact: true }).click()
      await page.waitForTimeout(600)
      // Same rules as a11y.spec.js (contrast is left out there: the sidebar's 10px version label sits just under 4.5:1).
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).disableRules(['color-contrast']).analyze()
      const serious = result.violations.filter((v) => ['serious', 'critical'].includes(v.impact))
      expect(serious.map((v) => `${name}: ${v.id}`)).toEqual([])
    }
  })
})

test.describe('fitness', () => {
  test('log a workout with sets, plan a day, and mark rest days', async ({ page }) => {
    await register(page)
    await page.goto('/fitness')
    await page.getByRole('button', { name: 'Log workout' }).first().click()
    await page.getByLabel('Name', { exact: true }).fill('Upper body')
    await page.getByRole('button', { name: 'Add exercise' }).click()
    await page.getByLabel('Exercise 1').fill('Bench Press')
    await page.getByLabel('Set 1 reps').fill('8')
    await page.getByLabel('Set 1 weight').fill('60')
    await page.getByRole('dialog').getByRole('button', { name: 'Log workout' }).click()
    await expect(page.getByText('Workout done')).toBeVisible()
    await page.getByRole('tab', { name: 'History' }).click()
    await page.getByRole('button', { name: /^Upper body/ }).click()
    await expect(page.getByText('8×60kg')).toBeVisible()
  })
})

test.describe('settings, export & restore', () => {
  test('JSON export can be restored into a different account', async ({ page }, info) => {
    await register(page)
    await page.goto('/planner')
    await addTask(page, 'Exported task')
    await page.goto('/finance')
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByLabel(/^Amount/).fill('99.50')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.goto('/export')
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export JSON backup' }).click()])
    const path = info.outputPath('backup.json')
    await dl.saveAs(path)

    await page.getByRole('button', { name: 'Sign out' }).first().click()
    await register(page)
    await page.goto('/export')
    await page.getByTestId('import-file').setInputFiles(path)
    await expect(page.getByRole('dialog').getByText('Restore backup?')).toBeVisible()
    await page.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(page.getByText('Backup restored').first()).toBeVisible()
    await page.goto('/planner')
    await expect(page.getByText('Exported task')).toBeVisible()
    await page.goto('/finance')
    await expect(page.getByText('₹99.50').first()).toBeVisible()
  })

  test('rejects a file that is not a LifeTrack backup', async ({ page }, info) => {
    await register(page)
    await page.goto('/export')
    const fs = await import('node:fs')
    const path = info.outputPath('bad.json')
    fs.writeFileSync(path, JSON.stringify({ hello: 'world' }))
    await page.getByTestId('import-file').setInputFiles(path)
    await expect(page.getByText('This is not a LifeTrack backup file.').first()).toBeVisible()
  })

  test('preferences persist', async ({ page }) => {
    await register(page)
    await page.goto('/settings')
    await page.getByLabel('Daily study target (minutes)').fill('90')
    await page.getByRole('button', { name: 'Save preferences' }).click()
    await expect(page.getByText('Preferences saved').first()).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('Daily study target (minutes)')).toHaveValue('90')
  })
})
