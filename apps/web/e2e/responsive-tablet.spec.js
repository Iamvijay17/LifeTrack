import { test, expect } from '@playwright/test'
import { register } from './helpers'

// A tablet (768-1023px) gets the icon rail, because the full 240px sidebar would leave the page barely 500px. From 1024px up the person's own choice
// (full or collapsed) applies, and below 768px the bottom bar replaces the sidebar altogether.
const sidebar = (page) => page.locator('aside').first()
const sidebarWidth = async (page) => Math.round((await sidebar(page).boundingBox()).width)

test('tablet: the sidebar is the icon rail and cannot be toggled; a laptop gets the full one back', async ({ page }) => {
  await register(page)
  for (const width of [768, 820, 1023]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => sidebarWidth(page), { message: `sidebar @${width}px` }).toBe(68)
    await expect(page.getByRole('button', { name: /sidebar/i })).toHaveCount(0)
    // The page gets the rest of the screen
    const main = await page.locator('main').boundingBox()
    expect(main.width, `main @${width}px`).toBeGreaterThan(width - 68 - 4)
  }
  await page.setViewportSize({ width: 1024, height: 900 })
  await expect.poll(() => sidebarWidth(page)).toBe(240)
  await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible()
  // Going back down to a tablet does not lose the person's choice at laptop size
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect.poll(() => sidebarWidth(page)).toBe(68)
  await page.setViewportSize({ width: 900, height: 900 })
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect.poll(() => sidebarWidth(page)).toBe(68)
})

test('tablet and phone: no stat value is cut off by an ellipsis on the main money and health pages', async ({ page }) => {
  await register(page)
  for (const width of [360, 768, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    for (const route of ['/', '/finance', '/health', '/nutrition', '/fitness']) {
      await page.goto(route)
      await page.locator('main').waitFor()
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(500)
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll('main .lt-stat-value')]
          .filter((el) => el.offsetParent && el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.textContent.trim().slice(0, 30)),
      )
      expect(cut, `${route} @${width}px: values cut off`).toEqual([])
    }
  }
})
