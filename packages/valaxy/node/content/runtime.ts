import type { Browser, chromium } from '@playwright/test'
import type { ContentDiagnostic } from './types'
import { createRequire } from 'node:module'
import { join } from 'pathe'

function runtimeOrigin(input: string) {
  const url = new URL(input)
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('Use a local server origin without a path, e.g. --runtime http://localhost:4859.')
  }
  return url.origin
}

async function launch(root: string) {
  const require = createRequire(join(root, 'package.json'))
  let engine: typeof chromium
  // The test runner pins its browser revision. A hoisted playwright may be unrelated.
  try {
    engine = require('@playwright/test').chromium
  }
  catch {
    try {
      engine = require('playwright').chromium
    }
    catch {
      throw new Error('Install Playwright in the site with pnpm add -D playwright and run pnpm exec playwright install chromium.')
    }
  }
  return engine.launch()
}

/** Share the process, but never cookies, storage or console listeners between articles. */
export function createRuntimeChecker(root: string, input: string) {
  const origin = runtimeOrigin(input)
  let browser: Browser | undefined

  async function check(path: string, retry = true): Promise<{ url: string, diagnostics: ContentDiagnostic[] }> {
    const url = new URL(path, origin)
    if (url.origin !== origin || url.username || url.password)
      throw new Error('The article route must stay on the local preview origin.')
    browser ??= await launch(root)
    const page = await browser.newPage({ serviceWorkers: 'block' })
    const diagnostics: ContentDiagnostic[] = []
    const seen = new Set<string>()
    let outdated = false
    function report(code: string, text: string, severity: ContentDiagnostic['severity'] = 'error', source?: string) {
      const message = text.slice(0, 1000)
      const key = code + message
      if (seen.has(key) || (seen.size >= 50 && (severity === 'warning' || diagnostics.some(d => d.severity === 'error'))))
        return
      seen.add(key)
      diagnostics.push({ code, message, severity, source, hint: `Open ${url.href} and inspect the browser console.` })
    }
    try {
      page.on('pageerror', error => report('runtime-exception', error.message))
      page.on('console', (entry) => {
        const { url, lineNumber, columnNumber } = entry.location()
        const source = url ? `${url.split(/[?#]/)[0]}:${lineNumber + 1}:${columnNumber + 1}` : undefined
        if (entry.type() === 'error') {
          outdated ||= entry.text().includes('504 (Outdated Optimize Dep)')
          report('runtime-console', entry.text(), 'error', source)
        }
        else if (entry.type() === 'warning' && /\[Vue warn\]|hydration/i.test(entry.text())) {
          // Component traces may include the entire article frontmatter.
          report('runtime-vue-warning', entry.text().split(/\n\s*at </)[0], 'warning', source)
        }
      })
      const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 })
      if (!response?.ok()) {
        report('runtime-http', `Document returned HTTP ${response?.status() ?? 'unknown'}.`)
      }
      else {
        // Allow lazy route chunks and cold Vite reloads to settle. Sites with
        // polling may never reach network idle, so bound this optional wait.
        await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {})
        await page.waitForFunction(async () => {
          const app = document.querySelector('#app')
          if (!app || !('__vue_app__' in app) || !app.children.length)
            return false
          // Include the first post-mount effects within the same timeout.
          await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
          return true
        }, undefined, { timeout: 15000 })
        const current = new URL(page.url())
        if (current.origin !== origin || current.pathname.replace(/\/$/, '') !== url.pathname.replace(/\/$/, ''))
          report('runtime-navigation', 'The page redirected away from the requested article.')
      }
    }
    catch (error) {
      report('runtime-navigation', error instanceof Error ? error.message : 'Could not load and mount the article.')
    }
    finally {
      await page.close()
    }
    // A cold Vite server may invalidate optimized modules during the first load.
    if (outdated && retry)
      return check(path, false)
    return { url: url.href, diagnostics }
  }
  return { check, close: () => browser?.close() }
}
