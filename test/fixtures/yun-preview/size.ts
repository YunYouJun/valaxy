import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { gzipSync } from 'node:zlib'
import { chromium } from '@playwright/test'

// Measure the same article in one or more static builds. Count each requested
// JS/CSS URL once, including preloads. Exclude HTML, images and HTTP headers.
const base = 'https://static.test/blog/'
const preview = '__valaxy/preview/'
const dirs = process.argv.length > 2 ? process.argv.slice(2) : [join(import.meta.dirname, 'dist')]

function report(row: Record<string, string | number>) {
  process.stdout.write(`${JSON.stringify(row)}\n`)
}

function reportAssets(dir: string, path: string, files: Map<string, number>) {
  const js = [...files].filter(([file]) => file.endsWith('.js'))
  const css = [...files].filter(([file]) => file.endsWith('.css'))
  const bytes = (entries: [string, number][]) => entries.reduce((sum, [, size]) => sum + size, 0)
  report({ dir, path, js: js.length, css: css.length, jsGzip: bytes(js), cssGzip: bytes(css), gzip: bytes(js) + bytes(css) })
}

async function measure() {
  const browser = await chromium.launch()
  try {
    for (const dir of dirs) {
      const root = resolve(dir)
      const enabled = existsSync(join(root, preview, 'manifest.json'))
      const playground = existsSync(join(root, 'themes/yun/manifest.json'))
      const paths = playground ? [''] : ['posts/sample', ...enabled ? [preview, `${preview}embed/`] : []]
      for (const path of paths) {
        const page = await browser.newPage({ serviceWorkers: 'block', locale: 'en-US' })
        const files = new Map<string, number>()
        await page.route('**/*', async (route) => {
          const url = route.request().url()
          if (!url.startsWith(base))
            return route.abort()
          const name = url.slice(base.length).split('?')[0]
          const file = name === 'posts/sample' ? 'posts/sample.html' : !name || name.endsWith('/') ? `${name}index.html` : name
          if (/\.(?:js|css)$/.test(file))
            files.set(file, gzipSync(await readFile(join(root, file))).length)
          await route.fulfill({ path: join(root, file) }).catch(() => route.fulfill({ status: 404 }))
        })
        await page.goto(base + path)
        if (path === 'posts/sample')
          await page.waitForFunction(() => !!(document.querySelector('#app') as Element & { __vue_app__?: object })?.__vue_app__)
        else if (playground || path === preview)
          await page.frameLocator('iframe').locator('.yun-main-card').waitFor()
        else
          await page.waitForFunction(() => 'valaxyPreview' in window)
        await page.waitForLoadState('networkidle')
        if (path === 'posts/sample')
          assert(![...files.keys()].some(file => file.startsWith(preview)))
        reportAssets(dir, path || 'playground/yun', files)
        if (playground) {
          const initial = [...files.keys()]
          assert(!initial.some(file => file.startsWith('themes/press/')))
          await page.getByRole('button', { name: 'Press', exact: true }).click()
          await page.frameLocator('iframe').locator('.press-article-header h1').waitFor()
          await page.waitForLoadState('networkidle')
          for (const file of initial)
            files.delete(file)
          reportAssets(dir, 'playground/press-increment', files)
        }
        await page.close()
      }
      if (enabled || playground) {
        const files = (await readdir(playground ? root : join(root, preview), { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
        let bytes = 0
        for (const file of files)
          bytes += (await readFile(join(file.parentPath, file.name))).length
        report({ dir, previewFiles: files.length, previewBytes: bytes })
      }
    }
  }
  finally {
    await browser.close()
  }
}

measure()
