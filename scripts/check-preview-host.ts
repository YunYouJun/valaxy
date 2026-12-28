import type { Browser, Locator, Page } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { resolveOptions } from 'valaxy/node'
import { buildPreview } from 'valaxy/preview/node'
import { maxSourceBytes } from 'valaxy/preview/protocol'

const root = resolve(import.meta.dirname, '../playground')
const fixture = resolve(import.meta.dirname, '../test/fixtures/yun-preview')
const temp = await mkdtemp(join(tmpdir(), 'valaxy-host-'))
const host = 'https://host.test/studio/'
const sites = [
  { origin: 'https://yun.test', base: '/blog/', theme: 'yun' },
  { origin: 'https://press.test', base: '/notes/', theme: 'press' },
]

async function prepareSites() {
  for (const { theme, base } of sites) {
    if (theme === 'press') {
      // Use a real SSG site so the same article can be checked with and without JS.
      const cli = fileURLToPath(import.meta.resolve('valaxy/bin/valaxy.mjs'))
      execFileSync(process.execPath, [cli, 'build', fixture, '--ssg', '--output', join(temp, theme)], {
        env: { ...process.env, VALAXY_TEST_THEME: theme, VALAXY_TEST_BASE: base, VALAXY_TEST_PREVIEW: '1' },
        stdio: 'inherit',
      })
      continue
    }
    const options = await resolveOptions({ userRoot: root, theme }, 'build')
    options.outDir = join(temp, theme)
    options.base = base
    options.config.preview = { enabled: true, allowedOrigins: ['https://host.test'] }
    await buildPreview(options)
  }
}

async function pressSnapshot(article: Locator) {
  return article.evaluate((el) => {
    const title = el.querySelector('.press-article-header h1')!
    const heading = el.querySelector('.press-doc h2')!
    const links = (selector: string) => Array.from(el.querySelectorAll(selector), a => a.getAttribute('href'))
    return {
      title: title.textContent?.trim(),
      titleWeight: getComputedStyle(title).fontWeight,
      titleAlign: getComputedStyle(title).textAlign,
      headingSize: getComputedStyle(heading).fontSize,
      headingWeight: getComputedStyle(heading).fontWeight,
      ids: Array.from(el.querySelectorAll('.press-doc h2, .press-doc h3'), h => h.id),
      toc: links('.table-of-contents a'),
      footnotes: links('.footnote-ref a, .footnote-backref'),
    }
  })
}

async function serve(page: Page) {
  const requests: string[] = []
  const errors: string[] = []
  let mismatch = ''
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    requests.push(url.href)
    if (url.origin === 'https://outer.test')
      return route.fulfill({ contentType: 'text/html', body: `<iframe width="1000" height="720" src="${host}"></iframe>` })
    if (url.origin === 'https://other.test')
      return route.fulfill({ contentType: 'text/html', body: '<iframe src="https://yun.test/blog/__valaxy/preview/embed/"></iframe>' })
    if (url.origin === 'https://off.test')
      return route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': 'https://host.test' } })

    const site = sites.find(s => url.origin === s.origin && url.pathname.startsWith(s.base))
    if (!site && !url.href.startsWith(host))
      return route.abort()
    const dir = site ? join(temp, site.theme) : join(root, 'dist')
    const relative = url.href.slice(site ? site.origin.length + site.base.length : host.length)
    const path = join(dir, relative.endsWith('/') || !relative ? `${relative}index.html` : relative)
    const headers: Record<string, string> = {}
    if (site) {
      headers['Access-Control-Allow-Origin'] = 'https://host.test'
      headers['Content-Security-Policy'] = 'frame-ancestors https://host.test https://outer.test https://other.test'
      if (relative.endsWith('manifest.json') && mismatch) {
        const json = JSON.parse(await readFile(path, 'utf8'))
        return route.fulfill({ json: { ...json, [mismatch]: 'outdated' }, headers })
      }
    }
    await route.fulfill({ path, headers }).catch(() => route.fulfill({ status: 404 }))
  })
  return {
    requests,
    errors,
    change(key: string) {
      mismatch = key
    },
  }
}

async function verify(browser: Browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, locale: 'en-US' })
  const { requests, errors, change } = await serve(page)
  const shared: string[] = []
  await page.exposeFunction('recordShare', (origin: string) => shared.push(origin))
  await page.addInitScript((origins) => {
    if (origins.includes(location.origin)) {
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'render')
          (window as unknown as { recordShare: (origin: string) => void }).recordShare(location.origin)
      })
    }
  }, sites.map(site => site.origin))
  await page.goto(host)
  const editor = page.getByRole('textbox', { name: 'Markdown' })
  const frame = page.frameLocator('iframe')
  const secret = crypto.randomUUID()
  const approve = page.getByRole('button', { name: 'Share with this site' })
  async function connect(site: string) {
    await page.getByRole('button', { name: 'Connect site' }).click()
    await page.locator('dialog input').fill(site)
    await page.locator('dialog button[type="submit"]').click()
    await expect(page.locator('iframe')).toHaveCount(1)
  }
  await expect(frame.locator('.yun-main-card')).toBeVisible()
  await editor.fill(`# ${secret}`)
  await expect(frame.locator('.post-title')).toHaveText(secret)
  await connect(sites[0].origin + sites[0].base)
  await expect(approve).toBeVisible()
  await expect(frame.locator('.markdown-body')).toHaveCount(0)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(frame.locator('.post-title')).toHaveText(secret)
  await expect(page.locator('iframe')).toHaveCount(1)
  assert.deepEqual(shared, [])
  await page.getByRole('button', { name: 'Press', exact: true }).click()
  await expect(frame.locator('.press-article-header h1')).toHaveText(secret)
  await expect(frame.locator('.yun-main-card')).toHaveCount(0)
  await page.getByRole('button', { name: 'Phone width' }).click()
  await expect(page.locator('iframe')).toHaveCSS('width', '390px')
  await page.getByLabel('Appearance').selectOption('dark')
  await expect(frame.locator('html')).toHaveClass(/dark/)

  for (const { origin, base, theme } of sites) {
    await connect(origin + base)
    await expect(approve).toBeVisible()
    await expect(page.locator('.notice b')).toHaveText(origin)
    await expect(frame.locator('.markdown-body')).toHaveCount(0)
    await approve.click()
    await expect(frame.locator('.markdown-body')).toContainText(secret)
    await expect.poll(() => shared.at(-1)).toBe(origin)
    await expect(page.getByLabel('Publish path')).toHaveValue(`${base}posts/draft`)
    await expect(page.locator('footer').last()).toContainText(theme)
  }
  const published = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  await serve(published)
  await published.goto(`${sites[1].origin}${sites[1].base}posts/sample.html`)
  const expected = await pressSnapshot(published.locator('.press-article'))
  assert.deepEqual(expected.ids, ['first-section', 'next', 'first-section-1'])
  assert.deepEqual(expected.footnotes, ['#fn1', '#fnref1'])
  await published.close()
  await editor.fill(await readFile(join(fixture, 'pages/posts/sample.md'), 'utf8'))
  await expect(frame.locator('.press-article-header h1')).toHaveText('An article')
  assert.deepEqual(await pressSnapshot(frame.locator('.press-article')), expected)
  await editor.fill(`# ${secret}`)
  await expect(frame.locator('.press-article-header h1')).toHaveText(secret)
  // A navigation renegotiates the session. It cannot silently receive an existing draft.
  await page.locator('iframe').evaluate(frame => (frame as HTMLIFrameElement).src = (frame as HTMLIFrameElement).src)
  await expect(approve).toBeVisible()
  await expect(frame.locator('.markdown-body')).toHaveCount(0)
  await approve.click()
  await expect(frame.locator('.markdown-body')).toContainText(secret)
  await editor.evaluate((element) => {
    const input = element as HTMLTextAreaElement
    for (let i = 1; i <= 100; i++) {
      input.value = `## Edit ${i}`
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await expect(frame.locator('article h2')).toHaveText(/Edit 100/)
  await expect(frame.locator('[aria-label="Outline"] a')).toHaveText('Edit 100')
  await editor.fill('~~~ts\nconst cloud = 1\n~~~\n\n$x^2$')
  await expect(frame.locator('pre.shiki code')).toContainText('const cloud')
  await expect(frame.locator('.katex')).toHaveCount(1)
  await expect(page.locator('details')).toHaveCount(0)
  await editor.fill('![Missing](./missing.png)')
  await expect(page.locator('details')).toContainText('missing.png')
  await expect(frame.locator('.katex, pre.shiki')).toHaveCount(0)
  await editor.evaluate((element, limit) => {
    const input = element as HTMLTextAreaElement
    input.value = 'a'.repeat(limit + 1)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, maxSourceBytes)
  await expect(page.getByRole('alert')).toContainText('document size')
  await expect(page.locator('iframe')).toBeHidden()
  await editor.fill('## Current')
  await expect(frame.locator('article h2')).toHaveText(/Current/)
  await expect(page.locator('details')).toHaveCount(0)
  for (const issue of ['buildId', 'protocol', '']) {
    change(issue)
    await connect(issue ? 'https://yun.test/blog/' : 'https://off.test/')
    await expect(page.getByRole('alert')).toContainText(issue === 'buildId' ? 'build changed' : issue === 'protocol' ? 'Incompatible' : 'not enabled')
    await expect(page.locator('iframe')).toBeHidden()
    await expect(approve).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Yun', exact: true }).click()
  await expect(frame.locator('.post-title')).toBeVisible()
  await expect(frame.locator('article h2')).toHaveText(/Current/)
  await expect(editor).toHaveValue('## Current')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(editor).toBeVisible()
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(frame.locator('.markdown-body')).toBeVisible()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
  assert(!requests.some(url => url.includes(secret) || url.includes('missing.png')))
  assert.equal(page.url(), host)

  // A real nested ancestor must also be included in frame-ancestors.
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.goto('https://outer.test/')
  const nested = page.frameLocator('iframe')
  await nested.getByRole('button', { name: 'Connect site' }).click()
  await nested.locator('dialog input').fill('https://yun.test/blog/')
  await nested.locator('dialog button[type="submit"]').click()
  await nested.getByRole('button', { name: 'Share with this site' }).click()
  await expect(nested.frameLocator('iframe').locator('.post-title')).toContainText('quiet side')

  // This parent is permitted to frame the page by HTTP headers but isn't a message sender.
  await page.goto('https://other.test/')
  await page.evaluate(() => {
    const child = document.querySelector('iframe')!.contentWindow!
    const envelope = { sessionId: crypto.randomUUID(), protocol: 1 }
    child.postMessage({ ...envelope, type: 'hello' }, 'https://yun.test')
    child.postMessage({ ...envelope, type: 'render', revision: 1, source: '# Rejected' }, 'https://yun.test')
  })
  await frame.locator('body').evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect(frame.locator('.markdown-body')).toHaveCount(0)
  await page.goto(new URL('examples/web/', host).href)
  await expect(page.locator('output')).toHaveText('Rendered revision 1')
  await expect(frame.locator('.post-title')).toHaveText('A walk outside')
  await page.locator('textarea').fill('# A second revision')
  await expect(frame.locator('.post-title')).toHaveText('A second revision')
  await expect(page.locator('output')).toHaveText('Rendered revision 2')
  assert.deepEqual(errors, [])
  console.log('Two independent origins, consent, rapid edits, navigation, failures, mobile layout and nested frames passed.')
}

try {
  await prepareSites()
  const browsers = process.argv.includes('--webkit') ? [webkit] : [chromium]
  if (process.argv.includes('--with-webkit'))
    browsers.push(webkit)
  for (const engine of browsers) {
    console.log(`Verifying preview in ${engine.name()}`)
    const browser = await engine.launch()
    try {
      await verify(browser)
    }
    finally {
      await browser.close()
    }
  }
}
finally {
  await rm(temp, { recursive: true, force: true })
}
