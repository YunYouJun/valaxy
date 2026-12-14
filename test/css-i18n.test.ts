import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createValaxyNode, resolveOptions } from '../packages/valaxy/node'
import { getIndexHtml } from '../packages/valaxy/node/common'
import { hasCssI18nConfigChanged, isCssI18nEnabled, resolveCssI18nLanguages } from '../packages/valaxy/node/config/valaxy'
import { createServer as createValaxyServer } from '../packages/valaxy/node/server'
import { templateConfig } from '../packages/valaxy/node/virtual/config'
import { generateCssI18nStyles, templateCssI18n } from '../packages/valaxy/node/virtual/css-i18n'
import { templateStyles } from '../packages/valaxy/node/virtual/styles'
import { collectSupportedLocales, matchSupportedLocale, resolveSupportedLocale } from '../packages/valaxy/shared/utils/i18n'
import { fixtureFolder } from './shared'

describe('css-i18n configuration and virtual modules', () => {
  it('resolves features.cssI18n defaults and preserves distinct-case container fence spellings', () => {
    expect(isCssI18nEnabled(undefined)).toBe(true)
    expect(isCssI18nEnabled({ features: { katex: true, extractFirstImage: true, imageAltFallback: false, cssI18n: false } })).toBe(false)

    expect(resolveCssI18nLanguages({
      siteConfig: { languages: ['en', 'zh-CN', 'fr'] } as any,
      markdown: { container: { languages: ['zh-CN', 'zh-cn', 'ja', ''] } },
    })).toEqual(['en', 'zh-CN', 'fr', 'zh-cn', 'ja'])

    expect(resolveCssI18nLanguages({
      siteConfig: { languages: [] } as any,
    })).toEqual(['zh-CN', 'en'])

    expect(hasCssI18nConfigChanged(
      { features: { cssI18n: false } as any },
      { features: { cssI18n: true } as any },
    )).toBe(true)
    expect(hasCssI18nConfigChanged(
      { siteConfig: { languages: ['en', 'zh-CN'] } as any },
      { siteConfig: { languages: ['en', 'zh-CN'] } as any },
    )).toBe(false)
  })

  it('generates :not()-based hide-only CSS without overriding matching display or hiding unmarked foreign languages', () => {
    const css = generateCssI18nStyles(['en', 'zh-CN', 'zh-cn', 'fr'])

    // Unsupported html[lang] hides marked and configured legacy tags
    expect(css).toContain('html[lang]:not([lang="en" i]):not([lang="zh-CN" i]):not([lang="fr" i]) .markdown-body [data-valaxy-i18n][lang]')
    // Active locale hides non-matching marked elements via :not(...) without overriding display: block/inline
    expect(css).toContain('html[lang="fr" i] .markdown-body [data-valaxy-i18n][lang]:not([lang="fr" i])')
    expect(css).toContain('html[lang="fr" i] .markdown-body :is(h1, h2, h3, h4, h5, h6, div, span)[lang="en" i]')
    expect(css).not.toContain('display: block')
    expect(css).not.toContain('display: inline')
    // Case-insensitive deduplication in CSS keeps only one zh-CN entry and never hides unconfigured <span lang="ja">
    expect(css).not.toContain('[lang="zh-cn" i]')
    expect(css).not.toContain('span[lang] {')
    expect(css).not.toContain('div[lang] {')
    expect(css).not.toContain('"ja"')
  })

  it('returns empty CSS when disabled or empty', () => {
    expect(generateCssI18nStyles([])).toBe('')
    expect(generateCssI18nStyles(['  '])).toBe('')
  })

  it('conditionally includes /@valaxyjs/css-i18n.css in virtual styles and exposes runtimeConfig.cssI18n', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.siteConfig.languages = ['en', 'zh-CN', 'fr']

    const enabledStyles = await templateStyles.getContent.call({} as any, options)
    const enabledCss = await templateCssI18n.getContent.call({} as any, options)
    const enabledDevConfig = JSON.parse(JSON.parse(
      (await templateConfig.getContent.call({} as any, options)).replace('export default ', ''),
    ))

    expect(enabledStyles).toContain('import "/@valaxyjs/css-i18n.css"')
    expect(enabledCss).toContain('[lang="fr" i]')
    expect(enabledDevConfig.runtimeConfig.cssI18n).toEqual({
      enable: true,
      languages: ['en', 'zh-CN', 'fr'],
    })

    // Production mode should also keep runtimeConfig.cssI18n
    const buildOptions = {
      ...options,
      mode: 'build' as const,
      config: {
        ...options.config,
        features: { ...options.config.features, cssI18n: false },
      },
    }
    const disabledStyles = await templateStyles.getContent.call({} as any, buildOptions)
    const disabledCss = await templateCssI18n.getContent.call({} as any, buildOptions)
    const disabledProdConfig = JSON.parse(JSON.parse(
      (await templateConfig.getContent.call({} as any, buildOptions)).replace('export default ', ''),
    ))

    expect(disabledStyles).not.toContain('/@valaxyjs/css-i18n.css')
    expect(disabledCss).toBe('')
    expect(disabledProdConfig.runtimeConfig.cssI18n).toEqual({
      enable: false,
      languages: [],
    })
  })

  it('validates supported locales and generates guarded early HTML lang bootstrap', async () => {
    const supported = collectSupportedLocales('en', ['en', 'zh-CN'], ['fr'], { ja: { lang: 'ja' } })
    expect(supported).toEqual(['en', 'zh-CN', 'fr', 'ja'])
    expect(matchSupportedLocale('ZH-cn', supported)).toBe('zh-CN')
    expect(matchSupportedLocale('de', supported)).toBeUndefined()
    expect(resolveSupportedLocale('de', supported, 'en')).toBe('en')
    expect(resolveSupportedLocale('FR', supported, 'en')).toBe('fr')

    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.siteConfig.lang = 'en'
    options.config.siteConfig.languages = ['zh-CN']
    options.config.features = { ...options.config.features, cssI18n: false }

    const html = await getIndexHtml(options, '<html><head><!-- head --></head><body><!-- body --></body></html>')
    expect(html).toContain('var fallback = "en";')
    expect(html).toContain('var supported = ["en", "zh-CN"];')
    expect(html).toContain('matched || fallback')
  })

  it('keeps served CSS and compiled Markdown in sync across back-to-back config reloads in a real server', async () => {
    const tempRoot = await realpath(await mkdtemp(join(tmpdir(), 'valaxy-css-i18n-hmr-')))
    let server: Awaited<ReturnType<typeof createValaxyServer>> | undefined
    try {
      const configFile = join(tempRoot, 'valaxy.config.ts')
      const siteConfigFile = join(tempRoot, 'site.config.ts')
      const pagesDir = join(tempRoot, 'pages')
      const mdPath = join(pagesDir, 'post.md')

      await mkdir(pagesDir, { recursive: true })
      await writeFile(siteConfigFile, 'export default { languages: ["en", "zh-CN"] }\n', 'utf-8')
      await writeFile(configFile, 'export default { devtools: false, mcp: false, features: { cssI18n: true } }\n', 'utf-8')
      await writeFile(mdPath, [
        '::: en',
        'English',
        ':::',
        '',
        '::: fr',
        'Bonjour',
        ':::',
        '',
        '::: zh-CN',
        '中文',
        ':::',
        '',
      ].join('\n'), 'utf-8')

      const options = await resolveOptions({ userRoot: tempRoot })
      options.config.devtools = false
      options.config.mcp = false
      options.config.markdown = { ...options.config.markdown, highlight: code => code }

      const valaxyApp = createValaxyNode(options)
      server = await createValaxyServer(valaxyApp, {
        root: tempRoot,
        configFile: false,
        logLevel: 'silent',
        server: { middlewareMode: true, watch: null },
      })

      const loader = server.config.plugins.find(p => p.name === 'valaxy:loader')!
      const readMd = async () => ''

      const extractCss = (transformed: { code?: string } | null | undefined) => {
        const match = transformed?.code?.match(/const __vite__css = ("(?:\\.|[^"])*")/)
        return match ? JSON.parse(match[1]) as string : (transformed?.code || '')
      }

      // 1. Initial state: en & zh-CN active, fr inactive
      const css1 = extractCss(await server.transformRequest('/@valaxyjs/css-i18n.css'))
      const md1 = await server.transformRequest(mdPath)
      expect(css1).toContain('[lang="zh-CN" i]')
      expect(css1).not.toContain('[lang="fr" i]')
      expect(md1?.code).toContain('lang: "en"')
      expect(md1?.code).toContain('"data-valaxy-i18n": ""')
      expect(md1?.code).not.toContain('lang: "fr"')
      expect(md1?.code).toContain('::: fr')

      // 2. Add 'fr' to siteConfig.languages and reload via handleHotUpdate
      await writeFile(siteConfigFile, 'export default { languages: ["en", "zh-CN", "fr"] }\n', 'utf-8')
      await (loader.handleHotUpdate as any).call({}, {
        file: siteConfigFile,
        server,
        read: readMd,
      })

      const css2 = extractCss(await server.transformRequest('/@valaxyjs/css-i18n.css'))
      const md2 = await server.transformRequest(mdPath)
      expect(css2).toContain('[lang="fr" i]')
      expect(md2?.code).toContain('lang: "fr"')
      expect(md2?.code).toContain('"data-valaxy-i18n": ""')

      // 3. Back-to-back disable features.cssI18n and reload via handleHotUpdate
      await writeFile(configFile, 'export default { devtools: false, mcp: false, features: { cssI18n: false } }\n', 'utf-8')
      await (loader.handleHotUpdate as any).call({}, {
        file: configFile,
        server,
        read: readMd,
      })

      const css3 = extractCss(await server.transformRequest('/@valaxyjs/css-i18n.css'))
      const md3 = await server.transformRequest(mdPath)
      expect(css3.trim()).toBe('')
      expect(md3?.code).not.toContain('data-valaxy-i18n')
      expect(md3?.code).toContain('::: en')
    }
    finally {
      await server?.close()
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }, 30_000)
})
