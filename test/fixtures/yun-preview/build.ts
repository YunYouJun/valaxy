import type { ThemeConfig } from 'valaxy-theme-yun'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { resolveOptions } from 'valaxy/node'
import { createPreviewPlugins } from 'valaxy/preview/node'
import { build, normalizePath } from 'vite'

async function buildPreview() {
  const userRoot = import.meta.dirname
  const dist = join(userRoot, 'dist')
  const files = (await readdir(dist, { recursive: true })).map(normalizePath)
  if (!files.includes('posts/sample.html') || files.some(path => /^(?:__valaxy\/)?(?:preview|embed|playground)(?:[/.]|$)/.test(path)))
    throw new Error('Expected a clean ordinary SSG build without preview entries')
  const options = await resolveOptions({ userRoot }, 'build')
  const { themeConfig, vite } = options.config
  const { types, prose } = themeConfig as ThemeConfig
  const images = (await readdir(join(userRoot, 'public'), { recursive: true }))
    .filter(path => /\.(?:svg|png|jpe?g|webp|gif)$/i.test(path))
    .map(path => `${vite?.base ?? '/'}${normalizePath(path)}`)

  await build({
    root: join(userRoot, 'embed'),
    configFile: false,
    base: './',
    publicDir: false,
    build: { outDir: join(dist, 'preview'), emptyOutDir: false },
    define: {
      __YUN_THEME__: JSON.stringify({ types, prose }),
      __PUBLIC_IMAGES__: JSON.stringify(images),
    },
    plugins: [
      vue(),
      await createPreviewPlugins(options),
      // Use the theme's Sass injection without the site app or user plugins.
      vite?.plugins?.filter(p => p && 'name' in p && p.name === 'valaxy-theme-yun'),
      {
        name: 'check-preview-graph',
        generateBundle(_, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk')
              continue
            for (const id of Object.keys(chunk.modules)) {
              if (/node:|browser-external|@vue\/compiler|\/markdown\/setup\.ts/.test(id))
                this.error(`Unexpected module in static preview: ${id}`)
            }
          }
        },
      },
    ],
  })
}

buildPreview()
