import type { Locator } from '@playwright/test'
import { expect } from '@playwright/test'

export async function expectTagHoverColor(tag: Locator, token: '--va-c-link' | '--va-c-primary') {
  // Resolve the theme color locally. The active nav link may still be transitioning.
  const expected = await tag.evaluate((el, token) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${token})`
    el.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)
  await tag.hover()
  await expect(tag).toHaveCSS('color', expected)
}
