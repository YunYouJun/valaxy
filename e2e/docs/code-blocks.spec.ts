import { expect, test } from '@playwright/test'

test.describe('code blocks should not contain [object Promise]', () => {
  const pages = [
    '/guide/getting-started',
    '/guide/commands/',
    '/guide/markdown',
  ]

  for (const pagePath of pages) {
    test(`page ${pagePath} code blocks render correctly`, async ({ page }) => {
      await page.goto(pagePath)

      // Wait for the main content to be rendered
      await page.waitForSelector('article', { state: 'visible' })

      // Check that no code block contains [object Promise]
      const codeBlocks = page.locator('pre code, div[class*="language-"]')
      const count = await codeBlocks.count()

      // Ensure there are actually code blocks on the page
      expect(count).toBeGreaterThan(0)

      for (let i = 0; i < count; i++) {
        const text = await codeBlocks.nth(i).textContent() ?? ''
        expect(
          text,
          `Code block #${i + 1} on ${pagePath} contains [object Promise]`,
        ).not.toContain('[object Promise]')
      }

      // Also check the full page text as a catch-all
      const bodyText = await page.locator('article').textContent() ?? ''
      expect(
        bodyText,
        `Page ${pagePath} contains [object Promise] in article content`,
      ).not.toContain('[object Promise]')
    })
  }
})

test.describe('code block keyboard accessibility', () => {
  test('overflowing code block is keyboard focusable, scrollable with ArrowRight, and shows a visible focus indicator', async ({ page }) => {
    await page.goto('/guide/markdown')
    await page.waitForSelector('article', { state: 'visible' })

    // Find an overflowing code block with a preceding copy button so Tab moves directly to <pre>
    const overflowingIndex = await page.evaluate(() => {
      const blocks = Array.from(document.querySelectorAll<HTMLElement>('article div[class*="language-"]'))
      return blocks.findIndex((block) => {
        const copyBtn = block.querySelector<HTMLButtonElement>(':scope > button.copy')
        const pre = block.querySelector<HTMLElement>(':scope > pre.vp-code')
        if (!copyBtn || !pre)
          return false
        const rect = pre.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && pre.scrollWidth > pre.clientWidth
      })
    })

    expect(overflowingIndex, 'Expected at least one overflowing code block on /guide/markdown').toBeGreaterThanOrEqual(0)

    const block = page.locator('article div[class*="language-"]').nth(overflowingIndex)
    const copyButton = block.locator(':scope > button.copy')
    const pre = block.locator(':scope > pre.vp-code')

    await expect(pre).toHaveAttribute('tabindex', '0')

    await pre.scrollIntoViewIfNeeded()
    await copyButton.focus()
    await page.keyboard.press('Tab')

    await expect(pre).toBeFocused()

    const focusStyle = await pre.evaluate((el) => {
      const style = window.getComputedStyle(el)
      return {
        matchesFocusVisible: el.matches(':focus-visible'),
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
        outlineOffset: style.outlineOffset,
        scrollLeft: el.scrollLeft,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }
    })

    expect(focusStyle.matchesFocusVisible).toBe(true)
    expect(focusStyle.outlineStyle).not.toBe('none')
    expect(focusStyle.outlineWidth).toBeGreaterThanOrEqual(2)
    expect(focusStyle.outlineOffset).toBe('-2px')
    expect(focusStyle.scrollWidth).toBeGreaterThan(focusStyle.clientWidth)
    expect(focusStyle.scrollLeft).toBe(0)

    await page.keyboard.press('ArrowRight')
    await expect.poll(async () => pre.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  })
})
