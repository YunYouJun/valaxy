import { expect, test } from '@playwright/test'
import { setup, waitForHydration } from '../utils'

setup()

for (const locale of ['', '/zh']) {
  test(`interactive Markdown demo on ${locale}/guide/markdown-vue`, async ({ page }) => {
    await page.goto(`${locale}/guide/markdown-vue`, { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)
    const demo = page.getByRole('region', { name: 'DemoCounter' })
    const counter = demo.locator('.va-demo-preview button')
    await counter.click()
    await expect(counter).toHaveText('+1 · 1')
    await demo.locator('summary').click()
    await expect(demo.locator('pre')).toContainText('const count = ref(0)')
    await expect(demo.locator('pre')).toContainText('{{ count }}')
    await expect(demo.locator('button.copy')).toHaveCount(1)
    await demo.getByRole('button', { name: locale ? '重置' : 'Reset', exact: true }).click()
    await expect(counter).toHaveText('+1 · 0')
    await expect(demo.locator('pre')).toBeVisible()
  })
}
