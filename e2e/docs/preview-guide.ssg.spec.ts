import { expect, test } from '@playwright/test'
import { waitForHydration } from '../utils/hydration'

for (const [path, title] of [
  ['/zh/guide/preview', '静态草稿预览'],
  ['/guide/preview', 'Static draft preview'],
]) {
  test(`${path} has one title before and after hydration`, async ({ page }) => {
    const response = await page.goto(path, { waitUntil: 'domcontentloaded' })
    const headings = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return Array.from(doc.querySelectorAll('main h1'), h1 => h1.textContent?.trim())
    }, await response!.text())
    expect(headings).toEqual([title])

    await waitForHydration(page)
    await expect(page.locator('main h1')).toHaveText([title])
    await expect(page.locator('h2#enable-the-editor')).toBeVisible()
  })
}
