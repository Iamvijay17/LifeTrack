import { expect, test } from '@playwright/test'
import { appDay, pickDate, pickOption, register } from './helpers'

const bill = (page, name) => page.getByTestId('bill').filter({ hasText: name })
const addBill = async (page, { name, amount, due, repeats }) => {
  await page.getByRole('button', { name: /^Add (bill|subscription)$/ }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel(/Amount/).fill(amount)
  if (repeats) await pickOption(dlg.getByLabel('Repeats'), repeats)
  await dlg.getByLabel('Name').fill(name)
  await pickDate(dlg.getByLabel('Due date'), due)
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg).toHaveCount(0)
}
const txns = (page, name) =>
  page
    .getByRole('listitem')
    .filter({ hasText: name })
    .filter({ has: page.getByRole('button', { name: 'Transaction actions' }) })

test('bills: totals, marking as paid from two tabs adds one transaction, cancel and restart', async ({ page, context }) => {
  await register(page)
  await page.goto('/finance?view=bills')
  await expect(page.getByText('No bills yet')).toBeVisible()
  await addBill(page, { name: 'Electricity', amount: '1200', due: appDay(3) })
  await page.getByRole('tab', { name: 'Subscriptions', exact: true }).click()
  await addBill(page, { name: 'Cloud storage', amount: '1200', due: appDay(90), repeats: 'yearly' })
  await expect(bill(page, 'Cloud storage')).toContainText('≈ ₹100 a month')
  await page.getByRole('tab', { name: 'All' }).click()
  await expect(page.getByRole('region', { name: 'What your bills cost' })).toContainText('₹1,300')

  // Both tabs show the charge and both ask to record it; the second one confirms after the first has.
  const other = await context.newPage()
  await other.goto('/finance?view=bills')
  await other.getByRole('button', { name: 'Mark Electricity as paid' }).click()
  await page.bringToFront()
  await page.getByRole('button', { name: 'Mark Electricity as paid' }).click()
  await page.getByRole('button', { name: 'Mark as paid', exact: true }).click()
  await expect(page.getByText('Payment recorded')).toBeVisible()
  await other.bringToFront()
  await other.getByRole('button', { name: 'Mark as paid', exact: true }).click()
  await expect(other.getByText('That charge was already recorded, so nothing was added')).toBeVisible()
  await expect(other.getByRole('button', { name: 'Mark Electricity as paid' })).toHaveCount(0) // the next one is a month away
  await expect(bill(other, 'Electricity')).toContainText('last paid for')
  await other.getByRole('tab', { name: 'Overview' }).click()
  await expect(txns(other, 'Electricity')).toHaveCount(1)

  await page.bringToFront()
  await page.getByRole('button', { name: 'Actions for Electricity' }).click()
  await page.getByRole('menuitem', { name: 'Cancel bill' }).click()
  await page.getByRole('button', { name: 'Cancel bill', exact: true }).click()
  await expect(bill(page, 'Electricity')).toContainText('Ended')
  await expect(page.getByRole('region', { name: 'What your bills cost' })).toContainText('1 active bill')
  await page.getByRole('button', { name: 'Actions for Electricity' }).click()
  await page.getByRole('menuitem', { name: 'Restart' }).click()
  await expect(bill(page, 'Electricity')).toContainText('Due ')
})

test('bills fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await register(page)
  await page.goto('/finance?view=bills')
  await addBill(page, { name: 'A very long electricity board connection name', amount: '123456.78', due: appDay(2), repeats: 'weekly' })
  await expect(bill(page, 'electricity board')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
