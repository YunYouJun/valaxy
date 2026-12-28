import type { Plugin, PluginOption } from 'vite'
import type { PreviewOptions, ResolvedValaxyOptions } from '../node/types'
import type { PreviewManifest } from './protocol'
import type { PreviewMarkdownOptions } from './render'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { glob } from 'tinyglobby'
import { build, normalizePath } from 'vite'
import { version } from '../node/env'
import { loadMergedLocaleMessages } from '../node/modules/taxonomy-i18n'
import { createComponentsPlugin } from '../node/plugins/components'
import { siteComponentOptions } from '../node/plugins/components/site'
import { createCoverComponentsPlugin } from '../node/plugins/coverComponents'
import { createUnocssPlugin } from '../node/plugins/unocss'
import { resolveBuildPaths } from '../node/utils/buildConfig'
import { isPreviewManifest, maxItemLength, maxManifestBytes, previewDirectory, previewLanguages, previewProtocol } from './protocol'

/** Only compile components used by the theme shell and trusted registry entries. */
export async function createPreviewPlugins(options: ResolvedValaxyOptions): Promise<PluginOption[]> {
  const roots = [options.clientRoot, options.themeRoot]
  return [
    createComponentsPlugin({ ...siteComponentOptions({ ...options, roots }), dts: false }),
    createCoverComponentsPlugin([]),
    await createUnocssPlugin(options),
  ]
}

export function previewOutput(outDir: string, directory = previewDirectory, pages: string[] = []) {
  const path = directory.replace(/\/$/, '')
  const parts = path.split('/')
  if (!parts.every(part => /^[\w-]+$/.test(part)))
    throw new Error(`Invalid preview output directory: ${directory}`)
  let output = outDir
  for (const part of parts) {
    output = join(output, part)
    if (existsSync(output) && !lstatSync(output).isDirectory())
      throw new Error(`Preview output conflicts with ${output}`)
  }
  const target = path.toLowerCase()
  const conflicts = pages.some((page) => {
    const route = normalizePath(page).replace(/\.(?:vue|md)$/, '').toLowerCase()
    return route === target || route.startsWith(`${target}/`)
  })
  if (conflicts || existsSync(output) || existsSync(`${output}.html`))
    throw new Error(`Preview output conflicts with ${output}`)
  return output
}

export function previewOrigins(origins: string[] = []) {
  return [...new Set(origins.map((origin) => {
    const url = new URL(origin)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.hostname.includes('*'))
      throw new Error(`Expected an exact preview origin: ${origin}`)
    return url.origin
  }))]
}

function registryModule(userRoot: string, components: NonNullable<PreviewOptions['components']>) {
  const lines: string[] = []
  const entries = Object.entries(components).map(([name, { file, props = {} }], index) => {
    if (!/^[A-Z]\w*$/.test(name) || !file.endsWith('.vue'))
      throw new Error(`Invalid preview component: ${name}`)
    for (const [key, values] of Object.entries(props)) {
      if (!/^[a-z][\w-]*$/.test(key) || /^(?:on|v-|is$|ref|key$|class$|style$|innerHTML$|textContent$|constructor$|prototype$)/i.test(key)
        || !Array.isArray(values) || !values.every(value => typeof value === 'string')) {
        throw new Error(`Invalid preview prop: ${name}.${key}`)
      }
    }
    lines.push(`import Component${index} from ${JSON.stringify(normalizePath(resolve(userRoot, file)))}`)
    return `${name}: { component: Component${index}, props: ${JSON.stringify(props)} }`
  })
  return [...lines, `export default { ${entries.join(',')} }`].join('\n')
}

function previewPlugin(registry: string): Plugin {
  const id = 'virtual:valaxy-preview-components'
  return {
    name: 'valaxy-static-preview',
    resolveId: source => source === id ? `\0${id}` : undefined,
    load: source => source === `\0${id}` ? registry : undefined,
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk')
          continue
        for (const module of Object.keys(chunk.modules)) {
          if (/node:|browser-external|@vue\/compiler|\/markdown\/setup\.ts/.test(normalizePath(module)))
            this.error(`Unexpected module in static preview: ${module}`)
        }
      }
    },
  }
}

/** Never copy passwords, arbitrary objects or callbacks from site.config into a preview. */
export function previewDefaults(fields: Record<string, unknown>) {
  const defaults: NonNullable<PreviewMarkdownOptions['frontmatter']> = {}
  for (const key of ['title', 'date', 'type', 'color', 'prose', 'aside', 'katex', 'categories', 'tags'] as const) {
    const value = fields[key]
    if (typeof value === 'string' || typeof value === 'boolean' || (Array.isArray(value) && value.every(item => typeof item === 'string')))
      defaults[key] = value
  }
  return defaults
}

export async function buildPreview(options: ResolvedValaxyOptions) {
  const { config, themeRoot, theme, userRoot, pkgRoot } = options
  const preview = config.preview
  if (preview?.enabled !== true)
    return
  const { outDir, base, publicDir } = resolveBuildPaths(options)
  // SPA routes may exist only in a theme or an addon and have no HTML file on disk.
  const pages = await Promise.all(options.roots.map(root =>
    glob('**/*.{vue,md}', { cwd: join(root, 'pages'), followSymbolicLinks: false })))
  const output = previewOutput(outDir, preview.path, [...options.pages, ...pages.flat()])
  const origins = previewOrigins(preview.allowedOrigins)
  const root = join(pkgRoot, 'preview/client')
  const adapter = join(themeRoot, 'preview/index.ts')
  const styles = join(themeRoot, 'preview/styles.ts')
  if (!existsSync(adapter))
    throw new Error(`Theme ${theme} does not provide preview/index.ts`)
  const { siteConfig, themeConfig } = config
  const components = preview.components ?? {}
  const manifest: PreviewManifest = {
    protocol: previewProtocol,
    buildId: randomUUID(),
    valaxyVersion: version,
    theme: { name: theme, version: themeConfig.pkg.version },
    site: { title: String(siteConfig.title).slice(0, maxItemLength), lang: siteConfig.lang || 'en' },
    base: new URL(base.endsWith('/') ? base : `${base}/`, 'https://preview.invalid/').pathname,
    entries: { editor: './', embed: './embed/' },
    capabilities: {
      markdown: ['markdown', 'frontmatter', 'containers', 'toc', 'anchors', 'footnotes', 'images', 'shiki', ...config.math ? [] : ['katex']],
      components: Object.keys(components),
      languages: [...previewLanguages],
      media: true,
    },
  }
  if (!isPreviewManifest(manifest) || Buffer.byteLength(JSON.stringify(manifest)) > maxManifestBytes)
    throw new Error('Invalid preview manifest or too many components')

  const images = publicDir
    ? (await glob(['**/*.{svg,png,jpg,jpeg,webp,gif,avif}'], { cwd: publicDir, caseSensitiveMatch: false, followSymbolicLinks: false }))
        .map(file => manifest.base + file.split('/').map(encodeURIComponent).join('/'))
        .sort()
    : []
  // Don't serialize site credentials, addons, or the full theme config.
  const { types, prose } = themeConfig as { types?: unknown, prose?: string }
  const labels = await loadMergedLocaleMessages(options)
  const blocks = Object.fromEntries(Object.entries(labels).map(([lang, messages]) => {
    const titles = ['tip', 'warning', 'danger', 'info', 'details']
      .filter(key => typeof messages.blocks?.[key] === 'string')
      .map(key => [key, { text: messages.blocks[key] }])
    return [lang.toLowerCase(), Object.fromEntries(titles)]
  }))
  const { headers, toc } = config.markdown ?? {}
  const markdown: PreviewMarkdownOptions = {
    base: manifest.base,
    frontmatter: previewDefaults(siteConfig.frontmatter ?? {}),
    headers: typeof headers === 'object' ? { level: headers.level, shouldAllowNested: headers.shouldAllowNested } : undefined,
    toc: toc ? { level: toc.level, shouldAllowNested: toc.shouldAllowNested } : undefined,
    katex: config.math ? 'unsupported' : config.features?.katex !== false,
  }
  await build({
    root,
    logLevel: 'warn',
    configFile: false,
    envDir: false,
    base: './',
    publicDir: false,
    resolve: {
      alias: {
        '#preview-theme': normalizePath(adapter),
        '#preview-styles': normalizePath(existsSync(styles) ? styles : join(themeRoot, 'styles/index.ts')),
      },
    },
    build: {
      outDir: output,
      emptyOutDir: false,
      rolldownOptions: { input: [join(root, 'index.html'), join(root, 'embed/index.html')] },
    },
    define: {
      __PREVIEW_MANIFEST__: JSON.stringify(manifest),
      __PREVIEW_ORIGINS__: JSON.stringify(origins),
      __PREVIEW_IMAGES__: JSON.stringify(images),
      __PREVIEW_THEME__: JSON.stringify({ types, prose }),
      __PREVIEW_BLOCKS__: JSON.stringify(blocks),
      __PREVIEW_MARKDOWN__: JSON.stringify(markdown),
    },
    plugins: [
      vue(),
      previewPlugin(registryModule(userRoot, components)),
      await createPreviewPlugins(options),
      config.vite?.plugins?.filter(p => p && 'name' in p && p.name === `valaxy-theme-${theme}`),
    ],
  })
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest))
  return manifest
}
