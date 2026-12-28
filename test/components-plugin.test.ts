import type { Plugin, ViteDevServer } from 'vite'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer, build as viteBuild } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createValaxyNode, resolveOptions, ViteValaxyPlugins } from '../packages/valaxy/node'
import { createComponentsPlugin } from '../packages/valaxy/node/plugins/components'
import { parseDeclaration } from '../packages/valaxy/node/plugins/components/declaration'
import { createSerializedWriter, DISABLE_COMMENTS, groupComponentGlobs, shouldTransform } from '../packages/valaxy/node/plugins/components/utils'
import { toAtFS } from '../packages/valaxy/node/utils/resolve'
import { fixtureFolder } from './shared'

const vuePkgDir = dirname(fileURLToPath(import.meta.resolve('vue/package.json')))
const roots: string[] = []
const servers: ViteDevServer[] = []

afterEach(async () => {
  await Promise.allSettled(servers.splice(0).map(server => server.close()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  vi.restoreAllMocks()
})

async function makeTempDir(prefix = 'valaxy-components-'): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  roots.push(dir)
  return dir
}

async function write(root: string, rel: string, content: string): Promise<string> {
  const fullPath = join(root, rel)
  await mkdir(join(fullPath, '..'), { recursive: true })
  await writeFile(fullPath, content, 'utf-8')
  return fullPath.replace(/\\/g, '/')
}

describe('valaxy:components plugin', () => {
  it.each(DISABLE_COMMENTS)('matches %s only as a real block comment', async (marker) => {
    for (const code of [
      'const ordinary = 1',
      `const text = ${JSON.stringify(marker)}`,
      `const text = \`example ${marker}\``,
      `const text = \`example \${1} ${marker}\``,
      `// Example: ${marker}\nconst value = 1`,
      `/* Example: ${marker}\nconst value = 1`,
    ])
      expect(await shouldTransform(code)).toBe(true)

    for (const code of [
      `${marker}\nconst value = 1`,
      `const value = ${marker} 1`,
      `const value = 1;\n${marker}`,
      `const text = \`example \${${marker} 1}\``,
    ])
      expect(await shouldTransform(code)).toBe(false)
  })

  it('scans site and framework components on separate Windows drives', () => {
    const core = 'D:/repo/client/components/**/*.vue'
    const site = 'C:/site/components/**/*.vue'
    const excluded = 'C:/site/components/internal/**'
    expect(groupComponentGlobs('D:/repo/client', [core, site], [excluded])).toEqual([
      { cwd: 'D:/repo/client', patterns: [core], ignore: [] },
      { cwd: 'C:/', patterns: [site], ignore: [excluded] },
    ])
    expect(toAtFS('C:/site/Layout.vue')).toBe('/@fs/C:/site/Layout.vue')
  })

  it('supports directoryAsNamespace, collapseSamePrefixes, globalNamespaces, index.vue, prefix, excludeNames, and literal brackets', async () => {
    const root = join(await makeTempDir(), '(site)[2026]{test}')
    await mkdir(root, { recursive: true })
    await write(root, 'components/badge/index.vue', '<template><div /></template>')
    await write(root, 'components/card/index.vue', '<template><div /></template>')
    await write(root, 'components/ui/button/UiButtonPrimary.vue', '<template><button /></template>')
    await write(root, 'components/global/GlobalBadge.vue', '<template><span /></template>')
    await write(root, 'components/IgnoredComp.vue', '<template><div /></template>')

    const plugin = createComponentsPlugin({
      dirs: [join(root, 'components')],
      dts: false,
      directoryAsNamespace: true,
      collapseSamePrefixes: true,
      globalNamespaces: ['global'],
      prefix: 'vx',
      excludeNames: ['VxIgnoredComp', /Card$/],
    })

    const server = await createServer({
      configFile: false,
      root,
      plugins: [plugin],
      server: { watch: null },
    })
    servers.push(server)

    const map = plugin.api!.getComponentNameMap()
    expect(Object.keys(map).sort()).toEqual([
      'VxBadge',
      'VxGlobalBadge',
      'VxUiButtonPrimary',
    ])
    expect(plugin.api!.isExcludedName('VxIgnoredComp')).toBe(true)
    expect(plugin.api!.isExcludedName('VxCard')).toBe(true)
    expect(plugin.api!.isExcludedName('VxGlobalBadge')).toBe(false)

    // Without directoryAsNamespace, nested `panel/index.vue` resolves to `Panel`.
    const flatPlugin = createComponentsPlugin({
      dirs: [join(root, 'components')],
      dts: false,
      directoryAsNamespace: false,
    })
    const flatServer = await createServer({
      configFile: false,
      root,
      plugins: [flatPlugin],
      server: { watch: null },
    })
    servers.push(flatServer)
    expect(flatPlugin.api!.getComponentNameMap().Badge).toBeDefined()
    expect(flatPlugin.api!.getComponentNameMap().Card).toBeDefined()
  })

  it('warns and keeps first component when allowOverrides is false', async () => {
    const root = await makeTempDir()
    const first = await write(root, 'dir-a/SharedBox.vue', '<template><div class="a" /></template>')
    await write(root, 'dir-b/SharedBox.vue', '<template><div class="b" /></template>')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const plugin = createComponentsPlugin({
      dirs: [join(root, 'dir-a'), join(root, 'dir-b')],
      allowOverrides: false,
      dts: false,
    })

    const server = await createServer({
      configFile: false,
      root,
      plugins: [plugin],
      server: { watch: null },
    })
    servers.push(server)

    expect(plugin.api!.getComponentNameMap().SharedBox?.from).toBe(first)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('SharedBox'))
  })

  it('resolves nested/async/legacy resolvers, compiles Vue directives with CSS side effects, and honors directives: false', async () => {
    const root = await makeTempDir()
    await write(root, 'virtual-el.js', 'export const ElBadge = { name: "ElBadge", render() { return null } }\nexport const vLoading = { mounted() {} }\n')
    await write(root, 'virtual-loading.css', '.is-loading { opacity: 0.5; }\n')
    const entry = await write(root, 'App.vue', [
      '<template>',
      '  <div v-loading="true">',
      '    <ElBadge />',
      '    <LegacyComp />',
      '  </div>',
      '</template>',
    ].join('\n'))

    const directiveInputs: string[] = []
    const legacyResolver = async (name: string) => {
      if (name === 'LegacyComp') {
        return {
          path: './virtual-el.js',
          importName: 'ElBadge',
        }
      }
      return undefined
    }
    const directiveResolver = {
      type: 'directive' as const,
      resolve(name: string) {
        directiveInputs.push(name)
        if (name === 'Loading') {
          return {
            name: 'vLoading',
            from: join(root, 'virtual-el.js').replace(/\\/g, '/'),
            sideEffects: join(root, 'virtual-loading.css').replace(/\\/g, '/'),
          }
        }
      },
    }
    const badgeResolver = (name: string) => {
      if (name === 'ElBadge') {
        return {
          name: 'ElBadge',
          from: join(root, 'virtual-el.js').replace(/\\/g, '/'),
        }
      }
    }

    const dtsPath = join(root, 'components.d.ts')
    const plugin = createComponentsPlugin({
      dirs: [],
      dts: dtsPath,
      dtsTsx: true,
      resolvers: [[badgeResolver], legacyResolver, directiveResolver],
    })
    expect(plugin.api!.getOptions().directives).toBe(true)

    const server = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vuePkgDir } },
      plugins: [vue(), plugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(server)

    const transformed = await server.transformRequest(entry)
    expect(directiveInputs).toEqual(['Loading'])
    expect(transformed?.code).toContain('ElBadge')
    expect(transformed?.code).toContain('vLoading')
    expect(transformed?.code).toContain('virtual-loading.css')
    expect(transformed?.code).not.toContain('_resolveComponent("ElBadge")')
    expect(transformed?.code).not.toContain('_resolveDirective("loading")')

    await plugin.api!.flushDeclarations()
    const dts = await readFile(dtsPath, 'utf-8')
    const parsed = parseDeclaration(dts)
    expect(parsed?.component.ElBadge).toBeDefined()
    expect(parsed?.component.LegacyComp).toBeDefined()
    expect(parsed?.directive.vLoading).toBeDefined()
    expect(dts).toContain('declare global {')
    expect(dts).toContain('const ElBadge:')

    // Closing middleware-mode server (where httpServer is null) cleanly invokes closeServer.
    await server.close()
    servers.pop()

    // Explicit `directives: false` overrides auto-enable even with a directive resolver.
    const disabledDirectivesPlugin = createComponentsPlugin({
      dirs: [],
      dts: false,
      directives: false,
      resolvers: [directiveResolver],
    })
    expect(disabledDirectivesPlugin.api!.getOptions().directives).toBe(false)
  })

  it('never rewrites helper-looking strings or comments, and honors disable markers, transformerUserResolveFunctions, and sourcemap', async () => {
    const root = await makeTempDir()
    await write(root, 'components/RealCard.vue', '<template><div /></template>')
    const plugin = createComponentsPlugin({
      dirs: [join(root, 'components')],
      dts: false,
      sourcemap: false,
      transformerUserResolveFunctions: false,
    })

    const server = await createServer({
      configFile: false,
      root,
      plugins: [plugin],
      server: { watch: null },
    })
    servers.push(server)

    const transformHook = (plugin as Plugin & { transform: (this: unknown, code: string, id: string) => Promise<{ code: string, map?: unknown } | null> }).transform

    // 1. Strings, comments, non-Vue imports, switch/export scopes, and user `resolveComponent` when `transformerUserResolveFunctions: false` stay untouched
    const sampleCode = [
      'import { resolveComponent, resolveComponent as _resolveComponent } from "vue"',
      'import * as fakeVue from "./vendor/vue/custom.js"',
      'const str1 = \'_resolveComponent("RealCard")\'',
      'const str2 = "_resolveDirective(\\"loading\\")"',
      '// _resolveComponent("RealCard")',
      '/* _resolveComponent("RealCard") */',
      `const tpl = \`text \${_resolveComponent("RealCard")} tail _resolveComponent("RealCard")\``,
      'const fakeVueCall = fakeVue.resolveComponent("RealCard")',
      'export function switchHelper(mode) {',
      '  switch (mode) {',
      '    case 1:',
      '      const _resolveComponent = n => n',
      '      return _resolveComponent("RealCard")',
      '  }',
      '}',
      'export function exportedShadow(_resolveComponent) { return _resolveComponent("RealCard") }',
      'const userCall = resolveComponent("RealCard")',
      'const compiled = _resolveComponent("RealCard")',
    ].join('\n')

    const res = await transformHook.call({}, sampleCode, join(root, 'Fake.vue'))
    expect(res).not.toBeNull()
    expect(res!.map).toBeNull()
    expect(res!.code).toContain('const str1 = \'_resolveComponent("RealCard")\'')
    expect(res!.code).toContain('const str2 = "_resolveDirective(\\"loading\\")"')
    expect(res!.code).toContain('// _resolveComponent("RealCard")')
    expect(res!.code).toContain('/* _resolveComponent("RealCard") */')
    expect(res!.code).toContain('const fakeVueCall = fakeVue.resolveComponent("RealCard")')
    expect(res!.code).toContain('return _resolveComponent("RealCard")')
    expect(res!.code).toContain('export function exportedShadow(_resolveComponent) { return _resolveComponent("RealCard") }')
    expect(res!.code).toContain('const userCall = resolveComponent("RealCard")')
    expect(res!.code).toContain(`const tpl = \`text \${__valaxy_components_0} tail _resolveComponent("RealCard")\``)
    expect(res!.code).toContain('const compiled = __valaxy_components_1')

    // Disable-marker documentation is rendered as a string by the Markdown/Vue compiler.
    for (const marker of DISABLE_COMMENTS) {
      const example = `import { resolveComponent as _resolveComponent } from 'vue'\nconst example = ${JSON.stringify(marker)}\nconst compiled = _resolveComponent("RealCard")`
      const transformed = await transformHook.call({}, example, join(root, 'Documented.vue'))
      expect(transformed?.code).toContain('const compiled = __valaxy_components_0')
      expect(transformed?.code).toContain(JSON.stringify(marker))
      expect(await transformHook.call({}, transformed!.code, join(root, 'Documented.vue'))).toBeNull()
    }

    // 2. Unimported bare helpers (no Vue runtime import) & disable comments are never rewritten
    expect(await transformHook.call({}, 'const bare = _resolveComponent("RealCard")', join(root, 'Bare.vue'))).toBeNull()
    expect(await transformHook.call({}, '/* valaxy-components disabled */\nimport { resolveComponent as _resolveComponent } from "vue"\n_resolveComponent("RealCard")', join(root, 'SkipA.vue'))).toBeNull()
    expect(await transformHook.call({}, '/* unplugin-vue-components disabled */\nimport { resolveComponent as _resolveComponent } from "vue"\n_resolveComponent("RealCard")', join(root, 'SkipB.vue'))).toBeNull()
  })

  it('discovers files added to an initially empty external directory and invalidates cached importers on override', async () => {
    const root = await makeTempDir()
    const themeDir = join(root, 'theme-components')
    const userDir = join(root, 'user-components')
    await mkdir(themeDir, { recursive: true })
    await mkdir(userDir, { recursive: true })
    await write(root, 'theme-components/PanelBox.vue', '<template><div class="theme-panel" /></template>')
    const consumer = await write(root, 'Page.vue', '<template><div><PanelBox /><LateBox /></div></template>')

    const plugin = createComponentsPlugin({
      dirs: [themeDir, userDir],
      allowOverrides: true,
      dts: false,
    })

    const server = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vuePkgDir } },
      plugins: [vue(), plugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(server)

    const initial = (await server.transformRequest(consumer))!.code
    expect(initial).toContain('/theme-components/PanelBox.vue')
    expect(initial).toContain('_resolveComponent("LateBox")')

    // Adding a brand-new component into an initially empty external directory invalidates consumer
    const lateFile = await write(root, 'user-components/LateBox.vue', '<template><div class="late" /></template>')
    server.watcher.emit('add', lateFile)
    const afterAdd = (await server.transformRequest(consumer))!.code
    expect(afterAdd).toContain('/user-components/LateBox.vue')
    expect(afterAdd).not.toContain('_resolveComponent("LateBox")')

    // Adding a user override replaces theme winner; deleting it falls back to theme winner
    const overrideFile = await write(root, 'user-components/PanelBox.vue', '<template><div class="user-panel" /></template>')
    server.watcher.emit('add', overrideFile)
    const afterOverride = (await server.transformRequest(consumer))!.code
    expect(afterOverride).toContain('/user-components/PanelBox.vue')
    expect(afterOverride).not.toContain('/theme-components/PanelBox.vue')

    await rm(overrideFile)
    server.watcher.emit('unlink', overrideFile)
    const afterRevert = (await server.transformRequest(consumer))!.code
    expect(afterRevert).toContain('/theme-components/PanelBox.vue')
    expect(afterRevert).not.toContain('/user-components/PanelBox.vue')
  })

  it('serializes concurrent declaration writes and retains client declarations across two-pass SSG builds', async () => {
    const order: string[] = []
    let activeCount = 0
    let maxActive = 0
    const writer = createSerializedWriter(async (removeUnused) => {
      activeCount += 1
      maxActive = Math.max(maxActive, activeCount)
      await new Promise(resolve => setTimeout(resolve, 15))
      order.push(String(removeUnused))
      activeCount -= 1
    }, 50)

    writer.schedule(false)
    writer.schedule(true)
    writer.schedule(false)
    await writer.flush()
    expect(maxActive).toBe(1)
    expect(order.at(-1)).toBe('true')

    // Simulate two-pass SSG sharing the same plugin instance (client pass + server pass)
    const root = await makeTempDir()
    const dtsPath = join(root, 'components.d.ts')
    await write(root, 'src/ClientOnlyComp.vue', '<template><div /></template>')
    await write(root, 'src/SharedComp.vue', '<template><span /></template>')
    const clientEntry = await write(root, 'client-entry.js', 'import App from "./ClientApp.vue"\nexport default App\n')
    await write(root, 'ClientApp.vue', '<template><div><ClientOnlyComp /><ResolvedWidget /></div></template>')
    const serverEntry = await write(root, 'server-entry.js', 'import App from "./ServerApp.vue"\nexport default App\n')
    await write(root, 'ServerApp.vue', '<template><SharedComp /></template>')

    const plugin = createComponentsPlugin({
      dirs: [join(root, 'src')],
      dts: dtsPath,
      syncMode: 'overwrite',
      resolvers: [
        name => name === 'ResolvedWidget' ? { from: './ClientApp.vue' } : undefined,
      ],
    })

    // Pass 1: client build
    await viteBuild({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [vue(), plugin],
      build: {
        write: false,
        rollupOptions: {
          input: clientEntry,
          external: ['vue'],
        },
      },
    })
    expect(existsSync(dtsPath)).toBe(true)
    expect(parseDeclaration(await readFile(dtsPath, 'utf-8'))?.component.ResolvedWidget).toBeDefined()

    // Pass 2: SSR build reusing the exact same plugin instance must keep Pass 1's ResolvedWidget!
    await viteBuild({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [vue(), plugin],
      build: {
        write: false,
        ssr: true,
        rollupOptions: {
          input: serverEntry,
          external: ['vue', 'vue/server-renderer'],
        },
      },
    })
    const finalParsed = parseDeclaration(await readFile(dtsPath, 'utf-8'))
    expect(finalParsed?.component.ResolvedWidget).toBeDefined()
    expect(finalParsed?.component.ClientOnlyComp).toBeDefined()
    expect(finalParsed?.component.SharedComp).toBeDefined()
  }, 30_000)

  it('keeps component discovery working across server.restart()', async () => {
    const root = await makeTempDir()
    await write(root, 'components/InitBox.vue', '<template><div /></template>')
    const plugin = createComponentsPlugin({
      dirs: [join(root, 'components')],
      dts: false,
    })

    const server = await createServer({
      configFile: false,
      root,
      plugins: [plugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(server)

    expect(plugin.api!.getComponentNameMap().InitBox).toBeDefined()

    await server.restart()

    const addedFile = await write(root, 'components/RestartBox.vue', '<template><span /></template>')
    server.watcher.emit('add', addedFile)
    expect(plugin.api!.getComponentNameMap().RestartBox).toBeDefined()

    await rm(addedFile)
    server.watcher.emit('unlink', addedFile)
    expect(plugin.api!.getComponentNameMap().RestartBox).toBeUndefined()
  }, 30_000)

  it('emits valid /@fs/ client module graph HMR URLs for out-of-root SFCs and full-reload without self-accepting boundary', async () => {
    const base = await makeTempDir()
    const clientRoot = join(base, 'client')
    const themeComponents = join(base, 'theme', 'components')
    await mkdir(clientRoot, { recursive: true })
    await mkdir(themeComponents, { recursive: true })

    await write(base, 'theme/components/ThemeCard.vue', '<template><div class="old" /></template>')
    const layoutPath = await write(base, 'theme/Layout.vue', '<template><ThemeCard /></template>')

    const plugin = createComponentsPlugin({
      dirs: [themeComponents],
      include: [/\.vue$/, /\.vue\?vue/, /plain-entry\.js$/],
      dts: false,
    })

    const server = await createServer({
      configFile: false,
      root: clientRoot,
      resolve: { alias: { vue: vuePkgDir } },
      server: {
        middlewareMode: true,
        watch: null,
        fs: { allow: [base, vuePkgDir] },
      },
      plugins: [vue(), plugin],
    })
    servers.push(server)

    await server.transformRequest(toAtFS(layoutPath))
    const wsSendSpy = vi.spyOn(server.ws, 'send')

    // Case 1: Self-accepting Vue SFC outside clientRoot receives `/@fs/...` URL, never `/../theme/Layout.vue`.
    const overrideCard = await write(base, 'theme/components/ThemeCard.vue', '<template><div class="new" /></template>')
    wsSendSpy.mockClear()
    await rm(overrideCard)
    server.watcher.emit('unlink', overrideCard)

    expect(wsSendSpy).toHaveBeenCalled()
    const updatePayload = wsSendSpy.mock.calls.at(-1)?.[0] as unknown as { type: string, updates?: Array<{ path: string, acceptedPath: string }> }
    expect(updatePayload.type).toBe('update')
    expect(updatePayload.updates?.length).toBeGreaterThan(0)
    for (const u of updatePayload.updates || []) {
      expect(u.path).toMatch(/^\/@fs\//)
      expect(u.acceptedPath).toBe(u.path)
      expect(u.path).not.toContain('..')
    }

    // Case 2: Non-self-accepting plain JS consumer with no HMR boundary triggers full-reload.
    const plainEntry = await write(base, 'theme/plain-entry.js', 'import { resolveComponent as _resolveComponent } from "vue"\nexport const render = () => _resolveComponent("PlainWidget")\n')
    await server.transformRequest(toAtFS(plainEntry))
    wsSendSpy.mockClear()

    const widgetFile = await write(base, 'theme/components/PlainWidget.vue', '<template><span /></template>')
    server.watcher.emit('add', widgetFile)

    expect(wsSendSpy).toHaveBeenCalledWith({ type: 'full-reload' })
  })

  it('handles regex literals containing /*, non-Vue member calls, and __valaxy_components_ identifier collisions in compiled SFCs', async () => {
    const root = await makeTempDir()
    await write(root, 'components/RealCard.vue', '<template><div class="real-card" /></template>')
    const sfcFile = await write(root, 'RegexAndCollision.vue', [
      '<script setup>',
      'import { computed } from "vue"',
      'const pattern = /[/*]/',
      'const registry = { resolveComponent: (name) => "custom:" + name }',
      'const __valaxy_components_0 = "taken"',
      'const customResult = registry.resolveComponent("RealCard")',
      'const label = computed(() => [pattern.source, __valaxy_components_0, customResult].join(":"))',
      '</script>',
      '<template><div><span>{{ label }}</span><RealCard /></div></template>',
    ].join('\n'))

    const plugin = createComponentsPlugin({
      dirs: [join(root, 'components')],
      dts: false,
    })

    const server = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vuePkgDir } },
      plugins: [vue(), plugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(server)

    const transformed = (await server.transformRequest(sfcFile))?.code ?? ''
    expect(transformed).toContain('registry.resolveComponent("RealCard")')
    expect(transformed).not.toContain('_resolveComponent("RealCard")')
    expect(transformed).toContain('import __valaxy_components_1 from')
    expect(transformed).toContain('const __valaxy_components_0 = "taken"')
  })

  it('coordinates registry refreshes with live vite build --watch across add, override, and removal', async () => {
    const root = await makeTempDir('valaxy-components-watch-')
    const baseDir = join(root, 'base')
    const overrideDir = join(root, 'override')
    const outDir = join(root, 'dist')
    await write(root, 'base/WatchCard.vue', '<template><div class="watch-base">base</div></template>')
    await mkdir(overrideDir, { recursive: true })
    const entry = await write(root, 'entry.js', 'import App from "./App.vue"\nglobalThis.__watchApp = App\n')
    await write(root, 'App.vue', '<template><WatchCard /></template>')

    const plugin = createComponentsPlugin({
      dirs: [baseDir, overrideDir],
      allowOverrides: true,
      dts: false,
    })

    const watcher = await viteBuild({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [vue(), plugin],
      build: {
        outDir,
        emptyOutDir: true,
        watch: {},
        rollupOptions: {
          input: entry,
          external: ['vue'],
          output: { entryFileNames: 'entry.js' },
        },
      },
    }) as unknown as {
      on: (event: string, listener: (payload: { code: string, error?: unknown }) => void) => void
      close: () => Promise<void>
    }

    let buildCount = 0
    const endResolvers: Array<() => void> = []
    watcher.on('event', (event: { code: string, error?: unknown }) => {
      if (event.code === 'END') {
        buildCount += 1
        const pending = endResolvers.splice(0)
        for (const res of pending)
          res()
      }
    })
    const waitForBuildCount = async (target: number) => {
      if (buildCount >= target)
        return
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for build #${target} (got ${buildCount})`)), 12_000)
        endResolvers.push(() => {
          clearTimeout(timer)
          resolve()
        })
      })
    }

    try {
      await waitForBuildCount(1)
      const initialOut = await readFile(join(outDir, 'entry.js'), 'utf-8')
      expect(initialOut).toContain('watch-base')

      // Override in previously empty overrideDir
      const overrideFile = await write(root, 'override/WatchCard.vue', '<template><div class="watch-override">override</div></template>')
      await waitForBuildCount(2)
      const overrideOut = await readFile(join(outDir, 'entry.js'), 'utf-8')
      expect(overrideOut).toContain('watch-override')
      expect(overrideOut).not.toContain('watch-base')

      // Delete override -> rebuilds with base component
      await rm(overrideFile)
      await waitForBuildCount(3)
      const revertedOut = await readFile(join(outDir, 'entry.js'), 'utf-8')
      expect(revertedOut).toContain('watch-base')
      expect(revertedOut).not.toContain('watch-override')
    }
    finally {
      await watcher.close()
    }
  }, 30_000)

  it('resets component discovery when plugin is reused across different roots', async () => {
    const rootA = await makeTempDir()
    const rootB = await makeTempDir()
    await write(rootA, 'src/components/OnlyInA.vue', '<template><div /></template>')
    await write(rootB, 'src/components/OnlyInB.vue', '<template><div /></template>')

    const plugin = createComponentsPlugin({ dts: false })

    const serverA = await createServer({
      configFile: false,
      root: rootA,
      plugins: [plugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(serverA)
    expect(Object.keys(plugin.api!.getComponentNameMap())).toEqual(['OnlyInA'])
    await serverA.close()
    servers.pop()

    const serverB = await createServer({
      configFile: false,
      root: rootB,
      plugins: [plugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(serverB)
    expect(Object.keys(plugin.api!.getComponentNameMap())).toEqual(['OnlyInB'])
  })

  it('serializes cross-instance concurrent writes to the same declaration file and preserves flush() failures', async () => {
    const root = await makeTempDir()
    const dtsPath = join(root, 'shared-components.d.ts')
    await write(root, 'dir-a/CompAlpha.vue', '<template><div /></template>')
    await write(root, 'dir-b/CompBeta.vue', '<template><div /></template>')

    const pluginA = createComponentsPlugin({
      dirs: [join(root, 'dir-a')],
      dts: dtsPath,
      syncMode: 'append',
    })
    const pluginB = createComponentsPlugin({
      dirs: [join(root, 'dir-b')],
      dts: dtsPath,
      syncMode: 'append',
    })

    await Promise.all([
      (pluginA as Plugin & { configResolved: (config: unknown) => Promise<void> }).configResolved({
        root,
        command: 'serve',
        resolve: { preserveSymlinks: false, alias: [] },
        build: { watch: null },
      }),
      (pluginB as Plugin & { configResolved: (config: unknown) => Promise<void> }).configResolved({
        root,
        command: 'serve',
        resolve: { preserveSymlinks: false, alias: [] },
        build: { watch: null },
      }),
    ])
    await Promise.all([pluginA.api!.flushDeclarations(), pluginB.api!.flushDeclarations()])

    const parsed = parseDeclaration(await readFile(dtsPath, 'utf-8'))
    expect(parsed?.component.CompAlpha).toBeDefined()
    expect(parsed?.component.CompBeta).toBeDefined()

    // Error propagation & pending retry on createSerializedWriter
    let attempts = 0
    const errors: unknown[] = []
    const failingWriter = createSerializedWriter(
      async () => {
        attempts += 1
        if (attempts <= 2)
          throw new Error(`boom-${attempts}`)
      },
      10,
      err => errors.push(err),
    )

    failingWriter.schedule(false)
    await expect(failingWriter.flush()).rejects.toThrow(/boom-/)
    expect(attempts).toBeGreaterThanOrEqual(1)
    // Third attempt succeeds on retry via flush()
    attempts = 2
    await expect(failingWriter.flush()).resolves.toBeUndefined()
    expect(attempts).toBe(3)
  })

  it('supports dumpComponentsInfo for resolver-only setups, append vs overwrite syncMode, and empty registry cleanup', async () => {
    const root = await makeTempDir()
    const infoPath = join(root, '.components-info.json')

    // 1. Resolver-only dump
    const entry = await write(root, 'entry.js', 'import App from "./App.vue"\nglobalThis.__watchApp = App\n')
    await write(root, 'App.vue', '<template><CustomWidget /></template>')
    await write(root, 'CustomWidgetImpl.vue', '<template><div /></template>')
    const resolverPlugin = createComponentsPlugin({
      dirs: [],
      dts: false,
      dumpComponentsInfo: infoPath,
      syncMode: 'overwrite',
      resolvers: [
        name => name === 'CustomWidget' ? { from: './CustomWidgetImpl.vue' } : undefined,
      ],
    })
    await viteBuild({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [vue(), resolverPlugin],
      build: {
        write: false,
        rollupOptions: { input: entry, external: ['vue'] },
      },
    })
    const dumped = JSON.parse(await readFile(infoPath, 'utf-8')) as Array<{ as?: string, from: string }>
    expect(dumped.some(item => item.as === 'CustomWidget' && item.from === './CustomWidgetImpl.vue')).toBe(true)

    // 2. Append mode preserves previous entries; overwrite mode cleans up when last component is removed
    const dir = join(root, 'comps')
    const tempComp = await write(root, 'comps/TempBadge.vue', '<template><span /></template>')
    const appendPlugin = createComponentsPlugin({
      dirs: [dir],
      dts: false,
      dumpComponentsInfo: infoPath,
      syncMode: 'append',
    })
    const serverAppend = await createServer({
      configFile: false,
      root,
      plugins: [appendPlugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(serverAppend)
    await appendPlugin.api!.flushDeclarations()
    const appended = JSON.parse(await readFile(infoPath, 'utf-8')) as Array<{ as?: string }>
    expect(appended.some(item => item.as === 'CustomWidget')).toBe(true)
    expect(appended.some(item => item.as === 'TempBadge')).toBe(true)
    await serverAppend.close()
    servers.pop()

    const overwritePlugin = createComponentsPlugin({
      dirs: [dir],
      dts: false,
      dumpComponentsInfo: infoPath,
      syncMode: 'overwrite',
    })
    const serverOverwrite = await createServer({
      configFile: false,
      root,
      plugins: [overwritePlugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(serverOverwrite)
    await rm(tempComp)
    serverOverwrite.watcher.emit('unlink', tempComp)
    await overwritePlugin.api!.flushDeclarations()
    const emptied = JSON.parse(await readFile(infoPath, 'utf-8')) as unknown[]
    expect(emptied).toEqual([])
  })

  it('resolves preset dumpComponentsInfo under userRoot and preserves existing entries on default dev startup', async () => {
    const valaxyOptions = await resolveOptions({ userRoot: fixtureFolder.userRoot }, 'dev')
    valaxyOptions.config.components = {
      dumpComponentsInfo: 'custom-components-info.json',
      dts: 'custom-components.d.ts',
    }
    const presetPlugins = await ViteValaxyPlugins(createValaxyNode(valaxyOptions))
    const componentsPlugin = presetPlugins.flat().find(
      p => p && typeof p === 'object' && 'name' in p && p.name === 'valaxy:components',
    ) as Plugin<{ getOptions: () => { dumpComponentsInfo: string | false, dts: string | false } }> | undefined

    expect(componentsPlugin?.api?.getOptions().dumpComponentsInfo).toBe(resolve(fixtureFolder.userRoot, 'custom-components-info.json'))
    expect(componentsPlugin?.api?.getOptions().dts).toBe(resolve(fixtureFolder.userRoot, 'custom-components.d.ts'))

    // Default syncMode during dev startup (`command: 'serve'`) must append to existing JSON instead of clearing it.
    const root = await makeTempDir()
    const infoPath = join(root, '.components-info.json')
    await writeFile(infoPath, JSON.stringify([{ name: 'default', as: 'ExistingResolver', from: './Existing.vue' }], null, 2), 'utf-8')
    const devPlugin = createComponentsPlugin({
      dirs: [],
      dts: false,
      dumpComponentsInfo: true,
    })
    const server = await createServer({
      configFile: false,
      root,
      plugins: [devPlugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(server)

    const preserved = JSON.parse(await readFile(infoPath, 'utf-8')) as Array<{ as?: string }>
    expect(preserved.some(item => item.as === 'ExistingResolver')).toBe(true)
  })

  it('routes watch-mode declaration write errors to watcher ERROR and prunes overwrite builds with zero replaced calls', async () => {
    const root = await makeTempDir()
    const entry = await write(root, 'entry.js', 'import App from "./App.vue"\nglobalThis.__pruneApp = App\n')
    await write(root, 'App.vue', '<template><div /></template>')
    const dtsPath = join(root, 'components.d.ts')

    // 1. Overwrite build with zero replaced helper calls must prune stale entries in existing components.d.ts.
    await writeFile(dtsPath, [
      'export {}',
      'declare module \'vue\' {',
      '  export interface GlobalComponents {',
      '    StaleComponent: typeof import(\'./Stale.vue\').default',
      '  }',
      '}',
      '',
    ].join('\n'), 'utf-8')

    const prunePlugin = createComponentsPlugin({
      dirs: [],
      dts: dtsPath,
      syncMode: 'overwrite',
    })
    await viteBuild({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [vue(), prunePlugin],
      build: {
        write: false,
        rollupOptions: { input: entry, external: ['vue'] },
      },
    })
    const prunedDts = parseDeclaration(await readFile(dtsPath, 'utf-8'))
    expect(prunedDts?.component.StaleComponent).toBeUndefined()

    // 2. Write failure in `vite build --watch` surfaces via watcher ERROR event cleanly (no unhandled rejection).
    const badDtsPath = join(root, 'bad-dts-dir')
    await mkdir(badDtsPath, { recursive: true })
    await write(root, 'comps/RealCard.vue', '<template><div /></template>')
    await write(root, 'App.vue', '<template><RealCard /></template>')
    const failPlugin = createComponentsPlugin({
      dirs: [join(root, 'comps')],
      dts: badDtsPath,
      syncMode: 'overwrite',
    })
    const watcher = await viteBuild({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [vue(), failPlugin],
      build: {
        write: false,
        watch: {},
        rollupOptions: { input: entry, external: ['vue'] },
      },
    }) as unknown as {
      on: (event: string, listener: (payload: { code: string, error?: unknown }) => void) => void
      close: () => Promise<void>
    }

    const errors: unknown[] = []
    await new Promise<void>((resolveWait, rejectWait) => {
      const timer = setTimeout(() => rejectWait(new Error('Timed out waiting for watch ERROR event')), 10_000)
      watcher.on('event', (event) => {
        if (event.code === 'ERROR') {
          errors.push(event.error)
          clearTimeout(timer)
          resolveWait()
        }
      })
    }).finally(async () => {
      await watcher.close().catch(() => {})
    })
    expect(errors.length).toBeGreaterThan(0)
  }, 30_000)

  it('rescans offline components on same-root server.restart(), preserves client resolvers when SSR toggles preserveSymlinks, and serializes symlinked output paths', async () => {
    // 1. Same-root server.restart() rescans components written to disk while watch: null.
    const root = await makeTempDir()
    await write(root, 'components/BeforeRestart.vue', '<template><div /></template>')
    const restartPlugin = createComponentsPlugin({
      dirs: [join(root, 'components')],
      dts: false,
    })
    const server = await createServer({
      configFile: false,
      root,
      plugins: [restartPlugin],
      server: { middlewareMode: true, watch: null },
    })
    servers.push(server)
    expect(restartPlugin.api!.getComponentNameMap().BeforeRestart).toBeDefined()

    await write(root, 'components/WrittenOffline.vue', '<template><span /></template>')
    await server.restart()
    expect(restartPlugin.api!.getComponentNameMap().WrittenOffline).toBeDefined()
    await server.close()
    servers.pop()

    // 2. Two-pass SSG with SSR toggling resolve.preserveSymlinks retains client-only resolver declarations.
    const ssgRoot = await makeTempDir()
    const ssgDts = join(ssgRoot, 'ssg-components.d.ts')
    await write(ssgRoot, 'src/BaseComp.vue', '<template><div /></template>')
    const clientEntry = await write(ssgRoot, 'client-entry.js', 'import App from "./ClientApp.vue"\nglobalThis.__ssgClient = App\n')
    await write(ssgRoot, 'ClientApp.vue', '<template><div><BaseComp /><ClientOnlyResolver /></div></template>')
    const serverEntry = await write(ssgRoot, 'server-entry.js', 'import App from "./ServerApp.vue"\nglobalThis.__ssgServer = App\n')
    await write(ssgRoot, 'ServerApp.vue', '<template><BaseComp /></template>')

    const ssgPlugin = createComponentsPlugin({
      dirs: [join(ssgRoot, 'src')],
      dts: ssgDts,
      syncMode: 'overwrite',
      resolvers: [
        name => name === 'ClientOnlyResolver' ? { from: './ClientApp.vue' } : undefined,
      ],
    })
    await viteBuild({
      configFile: false,
      root: ssgRoot,
      logLevel: 'silent',
      resolve: { preserveSymlinks: false },
      plugins: [vue(), ssgPlugin],
      build: { write: false, rollupOptions: { input: clientEntry, external: ['vue'] } },
    })
    await viteBuild({
      configFile: false,
      root: ssgRoot,
      logLevel: 'silent',
      resolve: { preserveSymlinks: true },
      plugins: [vue(), ssgPlugin],
      build: { write: false, ssr: true, rollupOptions: { input: serverEntry, external: ['vue', 'vue/server-renderer'] } },
    })
    const ssgParsed = parseDeclaration(await readFile(ssgDts, 'utf-8'))
    expect(ssgParsed?.component.ClientOnlyResolver).toBeDefined()
    expect(ssgParsed?.component.BaseComp).toBeDefined()

    // 3. Concurrent append writes via realpath and symlinked directory share one per-path serialization queue.
    const lockRoot = await makeTempDir()
    const realOut = join(lockRoot, 'real-out')
    const linkOut = join(lockRoot, 'link-out')
    await mkdir(realOut, { recursive: true })
    await symlink(realOut, linkOut, 'junction')
    await write(lockRoot, 'dir-real/RealComp.vue', '<template><div /></template>')
    await write(lockRoot, 'dir-link/LinkComp.vue', '<template><div /></template>')

    const pReal = createComponentsPlugin({
      dirs: [join(lockRoot, 'dir-real')],
      dts: join(realOut, 'shared.d.ts'),
      dumpComponentsInfo: join(realOut, 'shared.json'),
      syncMode: 'append',
    })
    const pLink = createComponentsPlugin({
      dirs: [join(lockRoot, 'dir-link')],
      dts: join(linkOut, 'shared.d.ts'),
      dumpComponentsInfo: join(linkOut, 'shared.json'),
      syncMode: 'append',
    })

    await Promise.all([
      (pReal as Plugin & { configResolved: (config: unknown) => Promise<void> }).configResolved({
        root: lockRoot,
        command: 'serve',
        resolve: { preserveSymlinks: false, alias: [] },
        build: { watch: null },
      }),
      (pLink as Plugin & { configResolved: (config: unknown) => Promise<void> }).configResolved({
        root: lockRoot,
        command: 'serve',
        resolve: { preserveSymlinks: false, alias: [] },
        build: { watch: null },
      }),
    ])
    await Promise.all([pReal.api!.flushDeclarations(), pLink.api!.flushDeclarations()])

    const lockedDts = parseDeclaration(await readFile(join(realOut, 'shared.d.ts'), 'utf-8'))
    expect(lockedDts?.component.RealComp).toBeDefined()
    expect(lockedDts?.component.LinkComp).toBeDefined()

    const lockedJson = JSON.parse(await readFile(join(realOut, 'shared.json'), 'utf-8')) as Array<{ as?: string }>
    expect(lockedJson.some(item => item.as === 'RealComp')).toBe(true)
    expect(lockedJson.some(item => item.as === 'LinkComp')).toBe(true)
  }, 30_000)
})
