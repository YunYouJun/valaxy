import { join } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { resolveOptions } from 'valaxy/node'
import { buildPreview } from 'valaxy/preview/node'
import { build } from 'vite'

async function buildPlayground() {
  const root = import.meta.dirname
  await build({
    root,
    base: './',
    configFile: false,
    publicDir: false,
    plugins: [vue()],
    build: { rolldownOptions: { input: [join(root, 'index.html'), join(root, 'examples/web/index.html')] } },
  })

  // The official examples consume the same static manifest and embed as any user site.
  for (const theme of ['yun', 'press']) {
    const options = await resolveOptions({ userRoot: root, theme }, 'build')
    options.outDir = join(root, 'dist')
    options.config.preview = { enabled: true, path: `themes/${theme}` }
    await buildPreview(options)
  }
}

buildPlayground()
