import type { Page } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const root = import.meta.dirname
const dist = join(root, 'dist')
const base = 'https://static.test/blog/'
const entry = `${base}preview/`

// Fulfill requests from static files only. No dev server, route fallback or API.
async function serve(page: Page, dir: string) {
  const requests: string[] = []
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    requests.push(url)
    if (!url.startsWith(base))
      return route.abort()
    const file = url.slice(base.length).split('?')[0]
    await route.fulfill({ path: join(dir, file.endsWith('/') ? `${file}index.html` : file) })
      .catch(() => route.fulfill({ status: 404 }))
  })
  return requests
}

async function snapshot(page: Page) {
  return page.locator('.yun-main-card').evaluate((card) => {
    const text = (selector: string) => Array.from(card.querySelectorAll(selector), el => el.textContent?.trim())
    const links = (selector: string) => Array.from(card.querySelectorAll(selector), el => el.getAttribute('href'))
    const styles = getComputedStyle(card)
    const title = getComputedStyle(card.querySelector('.post-title')!)
    const body = getComputedStyle(card.querySelector('.markdown-body')!)
    return {
      title: text('.post-title'),
      date: text('.post-meta time'),
      categories: text('.post-category'),
      tags: text('.post-tag'),
      prose: card.getAttribute('data-yun-prose'),
      headings: text('article h2, article h3'),
      ids: Array.from(card.querySelectorAll('article h2, article h3'), el => el.id),
      anchors: links('.header-anchor'),
      toc: links('.table-of-contents a'),
      container: text('.tip.custom-block .custom-block-title, .tip strong'),
      footnotes: text('.footnote-item'),
      references: links('.footnote-ref a, .footnote-backref'),
      color: title.color,
      primary: styles.getPropertyValue('--va-c-primary').trim(),
      display: styles.display,
      font: title.fontFamily,
      lineHeight: body.lineHeight,
    }
  })
}

async function checkPreview() {
  const browser = await chromium.launch({ timeout: 120_000 })
  try {
    const page = await browser.newPage({ colorScheme: 'light' })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const requests = await serve(page, dist)
    await page.goto(entry)
    const render = async (source: string) => page.evaluate((source) => {
      const host = window as Window & { yunPreview: { render: (source: string, path: string) => void } }
      host.yunPreview.render(source, '/blog/posts/unpublished')
    }, source)
    const secret = crypto.randomUUID()
    await render(`# ${secret}\n\nNew draft`)
    await expect(page.locator('.post-title')).toHaveText(secret)
    await expect(page.locator('article')).toContainText('New draft')
    await render(await readFile(join(root, 'pages/posts/sample.md'), 'utf8'))
    const actual = await snapshot(page)
    const background = () => page.locator('html').evaluate(el => getComputedStyle(el).backgroundColor)
    const light = await background()
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(background).not.toBe(light)

    await render('---\ntitle: Changed\nprose: technical\ncolor: "#123456"\n---\n## Replacement')
    await expect(page.locator('.post-title')).toHaveText('Changed')
    await expect(page.locator('.post-title')).toHaveCSS('color', 'rgb(18, 52, 86)')
    await expect(page.locator('.yun-main-card')).toHaveAttribute('data-yun-prose', 'technical')
    await expect(page.locator('[aria-label="Outline"] a')).toHaveText('Replacement')

    const spacer = 'Paragraph.\n\n'.repeat(40)
    await render(`---\naside: false\n---\n[[toc]]\n\n[去林间](#林间)\n\n${spacer}## 林间\n\n${spacer}`)
    await expect(page.locator('[aria-label="Outline"]')).toHaveCount(0)
    const heading = page.locator('article h2')
    await expect(heading).not.toBeInViewport()
    await page.getByText('去林间').click()
    await expect(heading).toBeInViewport()
    await page.locator('.table-of-contents a').click()
    await expect(heading).toBeInViewport()
    assert.equal(page.url(), entry)

    await render(`# Fallback

## Latest

![ok](./picture.svg)

![missing](./missing.png)

[related](../related.md)

::: tip <img src=x onerror="alert(1)">
<iframe src="https://tracker.test"></iframe>
<script>localStorage.setItem('draft', '${secret}')</script>
{{ alert(1) }}
:::`)
    await expect(page.locator('.post-title')).toHaveText('Fallback')
    await expect(page.locator('.post-title')).not.toHaveCSS('color', 'rgb(18, 52, 86)')
    await expect(page.locator('[data-yun-prose], .post-tag, .footnotes, .post-title .icon, article script, iframe, [onerror]')).toHaveCount(0)
    await expect(page.locator('[aria-label="Outline"] a')).toHaveAttribute('href', '#latest')
    await page.locator('[aria-label="Outline"] a').click()
    await expect(page.locator('article')).toContainText('{{ alert(1) }}')
    await expect(page.locator('article')).toContainText('<script>')
    await expect(page.locator('[role=status]')).toContainText('missing.png')
    await expect(page.locator('[role=status]')).toContainText('HTML')
    await expect(page.getByText('related')).toHaveAttribute('href', `${base}related`)
    await expect.poll(() => page.locator('img[alt=ok]').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(40)
    assert.equal(page.url(), entry)
    assert.deepEqual(await page.evaluate(async () => [localStorage.length, sessionStorage.length, await indexedDB.databases()]), [0, 0, []])
    assert.deepEqual(requests.filter(url => url !== entry && !url.startsWith(`${entry}assets/`)), [`${base}posts/picture.svg`])
    assert(!requests.some(url => url.includes(secret)))
    assert.deepEqual(errors, [])
    await page.reload()
    await expect(page.locator('article')).toHaveCount(0)
    const published = await browser.newPage({ javaScriptEnabled: false })
    const ordinaryRequests = await serve(published, dist)
    await published.goto(`${base}posts/sample.html`)
    // Prove all three integrations were active on the ordinary site. The
    // preview request allowlist above permits only the untagged article image.
    for (const probe of ['ad', 'comment', 'analytics'])
      assert(ordinaryRequests.includes(`${base}posts/picture.svg?${probe}`), `Missing ordinary ${probe} request`)
    const expected = await snapshot(published)
    assert.deepEqual(expected.ids, ['first-section', 'next', 'first-section-1'])
    assert.deepEqual(expected.references, ['#fn1', '#fnref1'])
    assert.equal(expected.display, 'flex')
    assert.equal(expected.primary.toLowerCase(), '#9a3472')

    assert.deepEqual(actual, expected)
  }
  finally {
    await browser.close()
  }
}

checkPreview()
