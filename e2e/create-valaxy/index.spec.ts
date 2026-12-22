import fs from 'node:fs'
import { expect, test } from '@playwright/test'
import { env } from '../env'
import { waitForHydration } from '../utils/hydration'

// Skip all tests when valaxy-blog directory is not available
const skipAll = !fs.existsSync('valaxy-blog')

// Avoid racing the transient intro against concurrent cold starts of the scaffold.
test.describe.configure({ mode: 'default' })

test.use({
  baseURL: env['create-valaxy'],
  locale: 'zh-CN',
})

test.beforeEach(async ({ page }) => {
  test.skip(skipAll, 'valaxy-blog directory not found')
  await page.goto('/', { waitUntil: 'domcontentloaded' })
})

test.describe('Create Valaxy Demo', () => {
  test('basic', async ({ page }) => {
    await waitForHydration(page)
    expect(page.url()).toContain(env['create-valaxy'])
  })

  test('banner', async ({ page }) => {
    await expect(page.locator('#yun-banner .char-box')).toHaveText([...'我的小站'])
  })

  // new version yun deprecated sidebar
  // test('sidebar', async ({ page }) => {
  //   await page.waitForSelector('.sidebar')
  //   await expect(page.locator('.sidebar')).toContainText('Valaxy Theme Yun')
  // })

  test('post list', async ({ page }) => {
    await page.waitForSelector('.post-title-link')
    await expect(page.locator('.post-title-link')).toHaveText('Hello, Valaxy!')
  })

  test('enter post', async ({ page }) => {
    await page.click('.post-title-link')
    await page.waitForURL('/posts/hello-valaxy')
    // Wait for the main content area to render
    await page.waitForSelector('.yun-main', { state: 'visible' })
    // The h1.post-title contains an inner span with the title text
    await expect(page.locator('h1.post-title')).toContainText('Hello, Valaxy!')
  })
})
