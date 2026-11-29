import { mkdir, open, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { env } from '../env'
import { waitForHydration } from '../utils/hydration'

test.use({
  baseURL: env['theme-yun-dev'],
  viewport: { width: 1280, height: 900 },
})

const tempDir = fileURLToPath(new URL('../../demo/yun/pages/temp', import.meta.url))
let createdPageFile: string | undefined

function buildPrintE2ePage(): string {
  return [
    '<script setup lang="ts">',
    'import { useValaxyConfig, valaxyConfigSymbol } from \'valaxy\'',
    'import { computed, provide } from \'vue\'',
    '',
    'const parentConfig = useValaxyConfig()',
    'provide(valaxyConfigSymbol, computed(() => ({',
    '  ...parentConfig.value,',
    '  siteConfig: {',
    '    ...parentConfig.value.siteConfig,',
    '    comment: {',
    '      ...parentConfig.value.siteConfig.comment,',
    '      enable: true,',
    '      lazy: true,',
    '    },',
    '  },',
    '  runtimeConfig: {',
    '    ...parentConfig.value.runtimeConfig,',
    '    addons: {',
    '      ...parentConfig.value.runtimeConfig.addons,',
    '      \'valaxy-addon-twikoo\': { options: { envId: \'https://twikoo.example\' } },',
    '      \'valaxy-addon-artalk\': { options: { server: \'https://artalk.example\' } },',
    '    },',
    '  },',
    '})))',
    '</script>',
    '',
    '<template>',
    '  <main class="p-6">',
    '    <div style="height: 2000px" aria-hidden="true">Top spacer</div>',
    '',
    '    <YunComment>',
    '      <p class="comment-policy">Comment Policy Note</p>',
    '    </YunComment>',
    '',
    '    <div style="height: 2400px" aria-hidden="true">Bottom spacer</div>',
    '',
    '    <div class="e2e-cold-empty-wrap">',
    '      <LazyCustomComponent />',
    '    </div>',
    '    <div class="e2e-cold-print-wrap">',
    '      <LazyCustomComponent>',
    '        <p>Readable static print fallback text</p>',
    '      </LazyCustomComponent>',
    '    </div>',
    '  </main>',
    '</template>',
    '',
    '<route lang="json">',
    '{',
    '  "meta": {',
    '    "layout": false,',
    '    "frontmatter": {',
    '      "title": "Print E2E",',
    '      "hide": true,',
    '      "comment": true,',
    '      "lazyComment": true',
    '    }',
    '  }',
    '}',
    '</route>',
    '',
  ].join('\n')
}

test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|loli)\.com/, route => route.fulfill({ contentType: 'text/css', body: '' }))
  await page.route('https://v1.hitokoto.cn/**', route => route.fulfill({
    json: { hitokoto: 'Print test quote.', from_who: 'Valaxy', from: 'E2E' },
  }))
})

test.afterEach(async () => {
  if (createdPageFile) {
    await rm(createdPageFile, { force: true })
    createdPageFile = undefined
  }
})

test('hides pending real comment cards (chooser + default slot + empty #tcomment) and exposes cold print fallbacks', async ({ page }) => {
  const uniqueSlug = `print-e2e-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const pageFile = join(tempDir, `${uniqueSlug}.vue`)
  await mkdir(tempDir, { recursive: true })
  const handle = await open(pageFile, 'wx')
  createdPageFile = pageFile
  try {
    await handle.writeFile(buildPrintE2ePage(), 'utf-8')
  }
  finally {
    await handle.close()
  }

  await expect(async () => {
    await page.goto(`/temp/${uniqueSlug}`, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('.yun-comment')).toBeAttached({ timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await waitForHydration(page)

  const commentCard = page.locator('.yun-comment')
  const commentHost = page.locator('.yun-comment-host')
  const coldEmpty = page.locator('.e2e-cold-empty-wrap .lazy-viewport')
  const coldPrint = page.locator('.e2e-cold-print-wrap .lazy-viewport')
  const coldPrintHead = coldPrint.locator('.lazy-viewport-head')
  const coldPrintFallback = coldPrint.locator('.lazy-viewport-print-fallback')

  // Wait until onMounted configures multi-provider comment systems while staying below fold (unactivated).
  await expect(commentCard).toHaveClass(/is-unloaded/)
  await expect(commentHost).toHaveAttribute('data-comment-activated', 'false')
  await expect(coldEmpty).toHaveAttribute('data-lazy-state', 'idle')
  await expect(coldPrint).toHaveAttribute('data-lazy-state', 'idle')

  await page.emulateMedia({ media: 'screen' })
  await expect(commentCard).toHaveCSS('display', /^(?!none$)/)
  await expect(coldEmpty).toHaveCSS('display', 'block')
  await expect(coldPrintHead).toHaveCSS('display', 'flex')
  await expect(coldPrintFallback).toHaveCSS('display', 'none')

  await page.emulateMedia({ media: 'print' })
  await expect(commentCard).toHaveCSS('display', 'none')
  await expect(coldEmpty).toHaveCSS('display', 'none')
  await expect(coldPrintHead).toHaveCSS('display', 'none')
  await expect(coldPrintFallback).toHaveCSS('display', 'block')
  await expect(coldPrintFallback).toContainText('Readable static print fallback text')

  // Hold the async YunTwikoo chunk while activating comments so chooser + default slot render first.
  const twikooChunkGate = Promise.withResolvers<void>()
  let twikooChunkIntercepted = false
  await page.route(/\/client\/components\/YunTwikoo\.vue(?:\?|$)/, async (route) => {
    twikooChunkIntercepted = true
    await twikooChunkGate.promise
    await route.continue()
  })

  try {
    await page.emulateMedia({ media: 'screen' })
    await page.locator('.yun-comment-load-btn').dispatchEvent('click')

    await expect(commentHost).toHaveAttribute('data-comment-activated', 'true')
    await expect(commentHost).toHaveAttribute('data-comment-ready', 'false')
    await expect(commentCard.locator('.yun-select-trigger')).toBeAttached()
    await expect(commentCard.locator('.yun-select-trigger')).toBeVisible()
    await expect(commentCard.locator('.yun-comment-extra .comment-policy')).toHaveText('Comment Policy Note')
    await expect(commentCard).toHaveClass(/is-unloaded/)

    // Pending chooser + static default slot MUST stay hidden under print media until provider mounts UI.
    await page.emulateMedia({ media: 'print' })
    await expect(commentCard).toHaveCSS('display', 'none')

    // Release the real YunTwikoo.vue chunk -> mounts empty `#tcomment` shell; still hidden in print!
    expect(twikooChunkIntercepted).toBe(true)
    twikooChunkGate.resolve()
    await expect(commentCard.locator('#tcomment')).toBeAttached()
    await expect(commentHost).toHaveAttribute('data-comment-ready', 'false')
    await expect(commentCard).toHaveClass(/is-unloaded/)
    await expect(commentCard).toHaveCSS('display', 'none')

    // Inject real Twikoo UI panel inside `#tcomment` -> MutationObserver clears `.is-unloaded` cleanly.
    await page.evaluate(() => {
      const target = document.querySelector('#tcomment')
      if (target) {
        const panel = document.createElement('div')
        panel.className = 'tk-comments'
        const editor = document.createElement('textarea')
        editor.className = 'el-textarea__inner'
        panel.append(editor)
        target.append(panel)
      }
    })

    await expect(commentHost).toHaveAttribute('data-comment-ready', 'true')
    await expect(commentCard).not.toHaveClass(/is-unloaded/)
    await expect(commentCard).toHaveCSS('display', /^(?!none$)/)
    await expect(coldEmpty).toHaveAttribute('data-lazy-state', 'idle')
    await expect(coldPrint).toHaveAttribute('data-lazy-state', 'idle')
  }
  finally {
    twikooChunkGate.resolve()
  }
})
