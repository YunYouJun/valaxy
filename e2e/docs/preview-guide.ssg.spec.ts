import { expect, test } from '@playwright/test'
import { waitForHydration } from '../utils/hydration'

for (const [path, title, badge] of [
  ['/zh/guide/preview', '静态草稿预览', '实验性'],
  ['/guide/preview', 'Static draft preview', 'Experimental'],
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
    await expect(page.locator('main h1 + .VABadge')).toHaveText(badge)
    await expect(page.getByRole('link', { name: 'Valaxy Playground', exact: true })).toHaveAttribute('href', 'https://play.valaxy.site/')
    await expect(page.locator('h2#enable-the-editor')).toBeVisible()

    const ending = page.locator('.is-continued')
    await expect(ending.locator('hr').first()).toBeHidden()
    await expect(ending.locator('span')).toHaveCSS('font-style', 'italic')
    await expect.poll(() => page.evaluate(() => Array.from(document.fonts, font => font.family))).toContain('Literata')

    const demo = page.locator('.draft-demo')
    const editor = demo.getByRole('textbox', { name: 'Markdown' })
    const sample = await editor.inputValue()
    await editor.fill('---\ntitle: Hello\n---\n**Valaxy**')
    await expect(demo.locator('.title')).toHaveText('Hello')
    await expect(demo.locator('strong')).toHaveText('Valaxy')
    await demo.getByRole('button').click()
    await expect(editor).toHaveValue(sample)
  })
}
