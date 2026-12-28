import { expect, test } from '@playwright/test'
import { waitForHydration } from '../utils/hydration'

for (const { locale, title } of [
  { locale: '', title: 'Custom Components' },
  { locale: '/zh', title: '自定义组件' },
]) {
  test(`${title} renders before and after hydration and sidebar navigation`, async ({ page }) => {
    const target = `${locale}/guide/custom/components`
    const response = await page.goto(target, { waitUntil: 'domcontentloaded' })
    expect(response?.ok()).toBe(true)
    expect(await response!.text()).toMatch(/<h3\b[^>]*\bid="component-source"/)
    await waitForHydration(page)
    await expect(page.locator('h3#component-source')).toBeVisible()

    await page.goto(`${locale}/guide/custom/styles`, { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)
    await page.locator('#pr-sidebar-nav').getByRole('link', { name: title, exact: true }).click()
    await expect(page).toHaveURL(target)
    await expect(page.locator('h3#component-source')).toBeVisible()
  })
}
