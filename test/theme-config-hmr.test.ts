import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createValaxyNode, resolveOptions } from '../packages/valaxy/node'
import { createServer as createValaxyServer } from '../packages/valaxy/node/server'

describe('theme.config.ts HMR', () => {
  it('preserves inherited defaults and inline overrides across reloads', async () => {
    const tempRoot = await realpath(await mkdtemp(join(tmpdir(), 'valaxy-theme-config-hmr-')))
    let server: Awaited<ReturnType<typeof createValaxyServer>> | undefined

    try {
      const configFile = join(tempRoot, 'valaxy.config.ts')
      const siteConfigFile = join(tempRoot, 'site.config.ts')
      const themeConfigFile = join(tempRoot, 'theme.config.ts')
      const pagesDir = join(tempRoot, 'pages')

      await mkdir(pagesDir, { recursive: true })
      await writeFile(
        configFile,
        `export default {
  theme: 'yun',
  devtools: false,
  mcp: false,
  themeConfig: {
    colors: { primary: '#123456' },
  },
}
`,
        'utf-8',
      )
      await writeFile(siteConfigFile, 'export default { title: "HMR Test" }\n', 'utf-8')
      await writeFile(themeConfigFile, 'export default { say: { enable: false } }\n', 'utf-8')
      await writeFile(join(pagesDir, 'index.md'), '# Home\n', 'utf-8')

      const options = await resolveOptions({ userRoot: tempRoot })
      options.config.devtools = false
      options.config.mcp = false
      expect(options.themeConfigFile).toBe(themeConfigFile)

      const valaxyApp = createValaxyNode(options)
      server = await createValaxyServer(valaxyApp, {
        root: tempRoot,
        configFile: false,
        logLevel: 'silent',
        server: { middlewareMode: true, watch: null },
      })

      const loader = server.config.plugins.find(p => p.name === 'valaxy:loader')!
      const readEmpty = async () => ''

      // 1. Initial state merges theme defaults, inline valaxy.config.ts overrides, and theme.config.ts
      const initialThemeConfig = options.config.themeConfig as any
      expect(initialThemeConfig.banner?.enable).toBe(true)
      expect(initialThemeConfig.pkg?.name).toBe('valaxy-theme-yun')
      expect(initialThemeConfig.colors?.primary).toBe('#123456')
      expect(initialThemeConfig.say?.enable).toBe(false)
      expect(initialThemeConfig.say?.hitokoto?.enable).toBe(true)

      // 2. Reloading unchanged theme.config.ts preserves defaults, pkg, and inline overrides
      await (loader.handleHotUpdate as any).call({}, {
        file: themeConfigFile,
        server,
        read: readEmpty,
      })

      const reloadedThemeConfig = options.config.themeConfig as any
      expect(reloadedThemeConfig.banner?.enable).toBe(true)
      expect(reloadedThemeConfig.pkg?.name).toBe('valaxy-theme-yun')
      expect(reloadedThemeConfig.colors?.primary).toBe('#123456')
      expect(reloadedThemeConfig.say?.enable).toBe(false)
      expect(reloadedThemeConfig.say?.hitokoto?.enable).toBe(true)

      // 3. Removing say override restores inherited say.enable: true while preserving other layers
      await writeFile(themeConfigFile, 'export default {}\n', 'utf-8')
      await (loader.handleHotUpdate as any).call({}, {
        file: themeConfigFile,
        server,
        read: readEmpty,
      })

      const restoredThemeConfig = options.config.themeConfig as any
      expect(restoredThemeConfig.banner?.enable).toBe(true)
      expect(restoredThemeConfig.pkg?.name).toBe('valaxy-theme-yun')
      expect(restoredThemeConfig.colors?.primary).toBe('#123456')
      expect(restoredThemeConfig.say?.enable).toBe(true)
      expect(restoredThemeConfig.say?.hitokoto?.enable).toBe(true)
    }
    finally {
      await server?.close()
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }, 30_000)
})
