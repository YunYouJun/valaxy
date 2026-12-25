import type { ViteDevServer } from 'vite'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import * as nodeModule from 'node:module'
import { tmpdir } from 'node:os'
import { runInThisContext } from 'node:vm'
import vue from '@vitejs/plugin-vue'
import { join } from 'pathe'
import ts from 'typescript'
import { createServer, build as viteBuild } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  captureDocumentImportMapState,
  getEffectiveIntegrityPolicyKey,
  resolveImportMapBareSpecifier,
} from '../packages/valaxy/client/utils/lazy-css-check'
import {
  canonicalizeSameOriginModuleUrl,
  canonicalizeSameOriginStylesheetUrl,
  extractSameOriginModuleUrl,
  extractSameOriginStylesheetUrl,
  extractStaticModuleSpecifiers,
  importModuleWithRetry,
  isRecoverableModuleLoadError,
  isRetryableLinkError,
  isStylesheetLoaded,
  isStylesheetPreloadError,
  probeCanonicalModuleLinkState,
  RecoveryFallbackToCanonicalError,
  reloadStylesheetWithRetry,
  resolveDynamicImportExportSelector,
  resolveDynamicImportTarget,
  resolveEntryUrlWithImportMap,
  resolveModuleIntegrityPolicy,
} from '../packages/valaxy/client/utils/lazy-module-retry'
import { createValaxyNode, resolveOptions, ViteValaxyPlugins } from '../packages/valaxy/node'
import { createComponentsPlugin as Components } from '../packages/valaxy/node/plugins/components'
import {
  createLazyComponentCode,
  createLazyComponents,
  LAZY_COMPONENT_VIRTUAL_PREFIX,
  patchVitePreloadHelper,
  resolveLazyViewportPath,
  scanLazyComponents,
} from '../packages/valaxy/node/plugins/lazyComponents'
import { toAtFS } from '../packages/valaxy/node/utils/resolve'
import { fixtureFolder } from './shared'

type RegisterHooksFn = (hooks: {
  resolve?: (specifier: string, context: { parentURL?: string }, nextResolve: (specifier: string, context: { parentURL?: string }) => unknown) => unknown
  load?: (url: string, context: unknown, nextLoad: (url: string, context: unknown) => unknown) => unknown
}) => { deregister: () => void }

const { createRequire } = nodeModule
const nativeRegisterHooks = (nodeModule as { registerHooks?: RegisterHooksFn }).registerHooks

const roots: string[] = []
const servers: ViteDevServer[] = []

afterEach(async () => {
  const closeResults = await Promise.allSettled(servers.splice(0).map(server => server.close()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  const rejected = closeResults.find((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (rejected)
    throw rejected.reason
})

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'valaxy-lazy-')))
  roots.push(root)
  return root
}

async function writeComponent(dir: string, relPath: string, source = '<template><div /></template>') {
  const file = join(dir, relPath)
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, source)
  return file
}

describe('lazy-components', () => {
  it('scans multi-root component directories with override precedence and exclusions', async () => {
    const root = join(await fixture(), '(preview)[2026]{site}')
    const core = join(root, 'core/components')
    const theme = join(root, 'theme/components')
    const addon = join(root, 'addon/components')
    const user = join(root, 'user/components')

    await writeComponent(core, 'ValaxyLazyViewport.vue')
    await writeComponent(core, 'README.md', '# readme')
    const coreShared = await writeComponent(core, 'SharedWidget.vue')
    const themeShared = await writeComponent(theme, 'SharedWidget.vue')
    const addonChart = await writeComponent(addon, 'charts/perf-chart.vue')
    const userShared = await writeComponent(user, 'SharedWidget.vue')
    const nestedIndex = await writeComponent(user, 'widget-box/index.vue')
    await writeComponent(user, 'index.vue')
    await writeComponent(user, 'covers/HeroCover.vue')
    await writeComponent(user, '.exclude/HiddenWidget.vue')

    const map = scanLazyComponents([core, theme, addon, user, join(root, 'missing')])

    expect(map.get('SharedWidget')).toBe(userShared)
    expect(map.get('PerfChart')).toBe(addonChart)
    expect(map.get('WidgetBox')).toBe(nestedIndex)
    expect(map.has('ValaxyLazyViewport')).toBe(false)
    expect(map.has('Readme')).toBe(false)
    expect(map.has('Index')).toBe(false)
    expect(map.has('HeroCover')).toBe(false)
    expect(map.has('HiddenWidget')).toBe(false)

    // Removing the user override falls back to the theme layer instead of core.
    await rm(userShared)
    const fallbackMap = scanLazyComponents([core, theme, addon, user])
    expect(fallbackMap.get('SharedWidget')).toBe(themeShared)
    expect(coreShared).not.toBe(themeShared)

    // Within a single root, last-match wins matching unplugin-vue-components.
    await writeComponent(user, 'DupCard.vue')
    const nestedDup = await writeComponent(user, 'z-sub/DupCard.vue')
    expect(scanLazyComponents([user]).get('DupCard')).toBe(nestedDup)
  })

  it('resolves Lazy* names across roots, allows ValaxyLazyViewport overrides, and never shadows explicit Lazy* SFCs', async () => {
    const root = await fixture()
    const core = join(root, 'core/components')
    const user = join(root, 'user/components')
    const builtInViewport = await writeComponent(core, 'ValaxyLazyViewport.vue')
    await writeComponent(core, 'CoreCard.vue')
    await writeComponent(user, 'UserCard.vue')
    await writeComponent(user, 'ExistingWidget.vue')
    await writeComponent(user, 'LazyExistingWidget.vue')

    const { resolver, plugin } = createLazyComponents([core, user], { lazyViewportPath: builtInViewport })

    expect(resolver.resolve('LazyCoreCard')).toEqual({
      from: `${LAZY_COMPONENT_VIRTUAL_PREFIX}CoreCard`,
    })
    expect(resolver.resolve('LazyUserCard')).toEqual({
      from: `${LAZY_COMPONENT_VIRTUAL_PREFIX}UserCard`,
    })
    expect(resolver.resolve('UserCard')).toBeUndefined()
    expect(resolver.resolve('Lazy')).toBeUndefined()
    expect(resolver.resolve('LazyValaxyLazyViewport')).toBeUndefined()
    expect(resolver.resolve('LazyExistingWidget')).toBeUndefined()
    expect(resolver.resolve('LazyMissingComponent')).toBeUndefined()

    const corePlugin = Array.isArray(plugin) ? plugin[0] : plugin
    const resolveHook = typeof corePlugin.resolveId === 'function'
      ? corePlugin.resolveId
      : corePlugin.resolveId?.handler
    const loadHook = typeof corePlugin.load === 'function'
      ? corePlugin.load
      : corePlugin.load?.handler

    const virtualId = `${LAZY_COMPONENT_VIRTUAL_PREFIX}UserCard`
    const resolvedId = resolveHook?.call({} as never, virtualId, undefined, { attributes: {}, isEntry: false } as never)
    expect(resolvedId).toBe(`\0${virtualId}`)

    const loaded = loadHook?.call({} as never, resolvedId as string, undefined as never) as string
    expect(loaded).toContain(`import ValaxyLazyViewport from ${JSON.stringify(toAtFS(builtInViewport))}`)
    expect(loaded).toMatch(/const loadComponent = \(\) => import\("\/@fs\/.*\/user\/components\/UserCard\.vue"\)/)
    expect(loaded).not.toMatch(/import\s+\w+\s+from\s+".*UserCard\.vue"/)

    // Overriding ValaxyLazyViewport in user components picks up the override dynamically.
    const userViewport = await writeComponent(user, 'ValaxyLazyViewport.vue')
    expect(resolveLazyViewportPath([core, user], builtInViewport)).toBe(userViewport)
    const reloaded = loadHook?.call({} as never, resolvedId as string, undefined as never) as string
    expect(reloaded).toContain(`import ValaxyLazyViewport from ${JSON.stringify(toAtFS(userViewport))}`)
  })

  it('generates clean wrapper code for POSIX and Windows drive paths', () => {
    const posixCode = createLazyComponentCode(
      'DemoWidget',
      '/repo/components/DemoWidget.vue',
      '/repo/client/components/ValaxyLazyViewport.vue',
    )

    expect(posixCode).toMatch(/name: "LazyDemoWidget"/)
    expect(posixCode).toMatch(/componentName: "DemoWidget"/)
    expect(posixCode).toContain('"/@fs/repo/components/DemoWidget.vue"')
    expect(posixCode).toContain('"/@fs/repo/client/components/ValaxyLazyViewport.vue"')
    expect(posixCode).toMatch(/lazyMinHeight/)
    expect(posixCode).toMatch(/lazyRootMargin/)
    expect(posixCode).toMatch(/lazyEager/)
    expect(posixCode).toMatch(/lazyLabel/)
    expect(posixCode).toMatch(/lazyInline/)

    const winCode = createLazyComponentCode(
      'DemoWidget',
      String.raw`C:\repo\components\DemoWidget.vue`,
      String.raw`C:\repo\client\components\ValaxyLazyViewport.vue`,
    )
    expect(winCode).toContain('"/@fs/C:/repo/components/DemoWidget.vue"')
    expect(winCode).toContain('"/@fs/C:/repo/client/components/ValaxyLazyViewport.vue"')
  })

  it('aligns component discovery, keeps declarations synchronized across alias ownership transitions, and avoids spurious reloads', async () => {
    const root = await fixture()
    const core = join(root, 'core/components')
    const theme = join(root, 'theme/components')
    const user = join(root, 'user/components')
    const customGlobDir = join(root, 'extra-widgets')
    const viewport = await writeComponent(theme, 'ValaxyLazyViewport.vue')
    await writeComponent(theme, 'Panel.vue')
    await writeComponent(theme, 'SameName.vue')
    await writeComponent(theme, 'z-nested/SameName.vue')
    await writeComponent(customGlobDir, 'ExtraGauge.vue')
    const consumerFile = await writeComponent(root, 'Page.vue', '<template><div><LazyPanel /><LazySameName /><LazyExtraGauge /><CustomBadge /></div></template>')

    const dtsPath = join(root, 'components.d.ts')
    const customResolver = {
      type: 'component' as const,
      resolve: (name: string) => name === 'CustomBadge' ? { from: '/virtual/custom-badge' } : undefined,
    }
    const lazy = createLazyComponents([core, theme, user], { lazyViewportPath: viewport })
    const componentsPlugin = Components({
      extensions: ['vue', 'md'],
      include: [/\.(?:vue|md)(?:$|\?vue)/],
      dirs: [core, theme, user],
      globs: [
        `${core.replace(/\\/g, '/')}/**/*.{vue,md}`,
        `${theme.replace(/\\/g, '/')}/**/*.{vue,md}`,
        `${user.replace(/\\/g, '/')}/**/*.{vue,md}`,
        `${customGlobDir.replace(/\\/g, '/')}/**/*.{vue,md}`,
      ],
      allowOverrides: true,
      dts: dtsPath,
      resolvers: [customResolver, lazy.resolver],
    })
    lazy.bindComponentsPlugin(componentsPlugin)

    const vueEntry = createRequire(import.meta.url).resolve('vue')
    const server = await createServer({
      configFile: false,
      root,
      resolve: {
        alias: {
          vue: vueEntry,
        },
      },
      plugins: [
        {
          name: 'custom-badge-virtual',
          resolveId(id) {
            if (id === '/virtual/custom-badge')
              return '\0custom-badge'
          },
          load(id) {
            if (id === '\0custom-badge')
              return 'export default {}'
          },
        },
        {
          name: 'mock-md-sfc',
          transform(code, id) {
            if (id.endsWith('.md'))
              return `export default { render() { return ${JSON.stringify(code)} } }`
          },
        },
        vue(),
        lazy.plugin,
        componentsPlugin,
      ],
      server: { watch: null },
    })
    servers.push(server)

    expect((await componentsPlugin.api!.findComponent('CustomBadge'))?.from).toBe('/virtual/custom-badge')
    expect((await componentsPlugin.api!.findComponent('LazyPanel'))?.from).toBe(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)
    expect((await componentsPlugin.api!.findComponent('LazyExtraGauge'))?.from).toBe(`${LAZY_COMPONENT_VIRTUAL_PREFIX}ExtraGauge`)

    // Single-root tie-breaking inside bound plugin uses last match (`z-nested/SameName.vue`).
    const sameNameVirtual = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}SameName`))!.code
    expect(sameNameVirtual).toContain('/theme/components/z-nested/SameName.vue')

    const pageTransform1 = (await server.transformRequest(toAtFS(consumerFile)))!.code
    expect(pageTransform1).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)
    const initialPanelCode = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`))!.code
    expect(initialPanelCode).toContain('/theme/components/Panel.vue')

    await vi.waitFor(async () => {
      const dts = await readFile(dtsPath, 'utf-8')
      expect(dts).toContain(`LazyPanel: typeof import('${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel')`)
    })

    const reloads: Array<{ type: string }> = []
    const origSend = server.ws.send.bind(server.ws)
    server.ws.send = ((payload: any) => {
      if (payload && typeof payload === 'object' && payload.type === 'full-reload')
        reloads.push(payload)
      return origSend(payload)
    }) as typeof server.ws.send

    // Unrelated cover addition, lower-priority core Panel add, and excluded nested ValaxyLazyViewport add trigger 0 reloads.
    const coverFile = await writeComponent(user, 'covers/NewCover.vue')
    server.watcher.emit('add', coverFile)
    const corePanel = await writeComponent(core, 'Panel.vue')
    server.watcher.emit('add', corePanel)
    const excludedViewport = await writeComponent(user, '.exclude/ValaxyLazyViewport.vue')
    server.watcher.emit('add', excludedViewport)
    expect(reloads).toHaveLength(0)

    // Adding a user override for an active lazy component invalidates its virtual wrapper and reloads.
    const userPanel = await writeComponent(user, 'Panel.vue')
    server.watcher.emit('add', userPanel)
    expect(reloads).toHaveLength(1)

    const overriddenCode = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`))!.code
    expect(overriddenCode).toContain('/user/components/Panel.vue')
    expect(overriddenCode).not.toContain('/theme/components/Panel.vue')

    // Adding an explicit LazyPanel.vue switches BOTH consumer transforms AND components.d.ts away from virtual wrapper.
    const explicitLazyPanel = await writeComponent(user, 'LazyPanel.vue', '<template><div class="explicit-lazy" /></template>')
    server.watcher.emit('add', explicitLazyPanel)
    expect(reloads).toHaveLength(2)

    const pageTransformExplicit = (await server.transformRequest(toAtFS(consumerFile)))!.code
    expect(pageTransformExplicit).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)
    expect(pageTransformExplicit).toContain('LazyPanel.vue')

    await vi.waitFor(async () => {
      const dts = await readFile(dtsPath, 'utf-8')
      expect(dts).toContain('LazyPanel.vue')
      expect(dts).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)
    }, { timeout: 2000 })

    // Removing explicit LazyPanel.vue switches BOTH consumer transforms AND components.d.ts back to virtual wrapper.
    await rm(explicitLazyPanel)
    server.watcher.emit('unlink', explicitLazyPanel)
    expect(reloads).toHaveLength(3)

    const pageTransformRestored = (await server.transformRequest(toAtFS(consumerFile)))!.code
    expect(pageTransformRestored).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)

    await vi.waitFor(async () => {
      const dts = await readFile(dtsPath, 'utf-8')
      expect(dts).toContain(`LazyPanel: typeof import('${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel')`)
    }, { timeout: 2000 })

    // Deleting the user Panel override restores the theme component after invalidation.
    await rm(userPanel)
    server.watcher.emit('unlink', userPanel)
    expect(reloads).toHaveLength(4)

    const restoredCode = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`))!.code
    expect(restoredCode).toContain('/theme/components/Panel.vue')

    // Adding an explicit LazyPanel.md (supported extension) overrides the lazy wrapper and invalidates active consumers.
    await server.transformRequest(toAtFS(consumerFile))
    const explicitMarkdownPanel = join(user, 'LazyPanel.md')
    await writeFile(explicitMarkdownPanel, '# Explicit Markdown Lazy Panel')
    server.watcher.emit('add', explicitMarkdownPanel)
    expect(reloads).toHaveLength(5)
    expect((await componentsPlugin.api!.findComponent('LazyPanel'))?.from).toBe(explicitMarkdownPanel.replace(/\\/g, '/'))
    const pageAfterMd = (await server.transformRequest(toAtFS(consumerFile)))!.code
    expect(pageAfterMd).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)
    expect(pageAfterMd).toContain('LazyPanel.md')

    await rm(explicitMarkdownPanel)
    server.watcher.emit('unlink', explicitMarkdownPanel)
    expect(reloads).toHaveLength(6)
    expect((await server.transformRequest(toAtFS(consumerFile)))!.code).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)

    // Pre-load transition: consumer transformed BEFORE virtual wrapper load still invalidates when explicit Lazy* appears,
    // and unresolved <LazyFuture /> invalidates when Future.vue appears, plus deleted targets prune components.d.ts.
    const futurePage = await writeComponent(root, 'FuturePage.vue', '<template><div><LazyFuture /></div></template>')
    const futurePageBefore = (await server.transformRequest(toAtFS(futurePage)))!.code
    expect(futurePageBefore).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Future`)

    const futureComp = await writeComponent(user, 'Future.vue')
    server.watcher.emit('add', futureComp)
    expect(reloads).toHaveLength(7)
    expect((await server.transformRequest(toAtFS(futurePage)))!.code).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Future`)

    const preLoadExplicit = await writeComponent(user, 'LazyFuture.vue')
    server.watcher.emit('add', preLoadExplicit)
    expect(reloads).toHaveLength(8)
    expect((await server.transformRequest(toAtFS(futurePage)))!.code).toContain('LazyFuture.vue')

    await rm(preLoadExplicit)
    server.watcher.emit('unlink', preLoadExplicit)
    expect(reloads).toHaveLength(9)
    expect((await server.transformRequest(toAtFS(futurePage)))!.code).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Future`)

    // Deleting base Future.vue prunes LazyFuture from components.d.ts (_componentCustomMap).
    await vi.waitFor(async () => {
      const dtsWithFuture = await readFile(dtsPath, 'utf-8')
      expect(dtsWithFuture).toContain(`LazyFuture: typeof import('${LAZY_COMPONENT_VIRTUAL_PREFIX}Future')`)
    }, { timeout: 2000 })
    await rm(futureComp)
    server.watcher.emit('unlink', futureComp)
    expect(reloads).toHaveLength(10)
    await vi.waitFor(async () => {
      const dtsWithoutFuture = await readFile(dtsPath, 'utf-8')
      expect(dtsWithoutFuture).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Future`)
      expect(dtsWithoutFuture).not.toContain('LazyFuture:')
    }, { timeout: 2000 })
  }, 30_000)

  it('honors globsExclude in watchers and handles directoryAsNamespace, file symlinks, and preset resolver order', async () => {
    const root = await fixture()
    const componentsDir = join(root, 'components')
    const externalDir = join(root, 'external')
    const excludedDir = join(componentsDir, 'ignored')
    const nsDir = join(componentsDir, 'lazy')
    await mkdir(excludedDir, { recursive: true })
    await mkdir(nsDir, { recursive: true })
    await mkdir(externalDir, { recursive: true })

    const viewport = await writeComponent(componentsDir, 'ValaxyLazyViewport.vue')
    await writeComponent(componentsDir, 'Panel.vue')
    const nsLazyPanel = await writeComponent(nsDir, 'Panel.vue', '<template><div class="ns-lazy" /></template>')
    const consumer = await writeComponent(root, 'Consumer.vue', '<template><div><LazyPanel /></div></template>')

    const lazy = createLazyComponents([componentsDir], { lazyViewportPath: viewport })
    const componentsPlugin = Components({
      dirs: [componentsDir],
      globsExclude: ['**/ignored/**'],
      directoryAsNamespace: true,
      allowOverrides: true,
      dts: false,
      resolvers: [lazy.resolver],
    })
    lazy.bindComponentsPlugin(componentsPlugin)

    const vueEntry = createRequire(import.meta.url).resolve('vue')
    const server = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazy.plugin, componentsPlugin],
      server: { watch: null },
    })
    servers.push(server)

    // Initially `components/lazy/Panel.vue` owns `LazyPanel` via directoryAsNamespace.
    const initialConsumer = (await server.transformRequest(toAtFS(consumer)))!.code
    expect(initialConsumer).toContain('lazy/Panel.vue')
    expect(initialConsumer).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)

    // Adding an excluded file must not admit it into the registry or grant it a `Lazy*` alias.
    const ignoredWidget = await writeComponent(excludedDir, 'SecretWidget.vue')
    server.watcher.emit('add', ignoredWidget)
    expect(await componentsPlugin.api!.findComponent('SecretWidget')).toBeUndefined()
    expect(await componentsPlugin.api!.findComponent('LazySecretWidget')).toBeUndefined()

    const reloads: Array<{ type: string }> = []
    const origSend = server.ws.send.bind(server.ws)
    server.ws.send = ((payload: any) => {
      if (payload && typeof payload === 'object' && payload.type === 'full-reload')
        reloads.push(payload)
      return origSend(payload)
    }) as typeof server.ws.send

    // Removing `components/lazy/Panel.vue` switches `LazyPanel` back to virtual wrapper even though filename stem is `Panel.vue`.
    await rm(nsLazyPanel)
    server.watcher.emit('unlink', nsLazyPanel)
    expect(reloads).toHaveLength(1)
    expect((await server.transformRequest(toAtFS(consumer)))!.code).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}Panel`)

    // File symlink `components/LazyExternal.vue -> external/ExternalTarget.vue`: unlinking still invalidates canonical importer.
    const externalBase = await writeComponent(componentsDir, 'External.vue')
    server.watcher.emit('add', externalBase)
    const externalTarget = await writeComponent(externalDir, 'ExternalTarget.vue', '<template><div class="ext-target" /></template>')
    const externalConsumer = await writeComponent(root, 'ExternalConsumer.vue', '<template><div><LazyExternal /></div></template>')
    const symlinkPath = join(componentsDir, 'LazyExternal.vue')
    let symlinkCreated = false
    try {
      await symlink(externalTarget, symlinkPath)
      symlinkCreated = true
    }
    catch (err: any) {
      if (process.platform !== 'win32' || (err?.code !== 'EPERM' && err?.code !== 'EACCES'))
        throw err
    }

    if (symlinkCreated) {
      server.watcher.emit('add', symlinkPath)
      const extCode = (await server.transformRequest(toAtFS(externalConsumer)))!.code
      expect(extCode).toContain('ExternalTarget.vue')
      expect(extCode).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}External`)
      await server.transformRequest(toAtFS(externalTarget))

      const reloadsBeforeUnlink = reloads.length
      await rm(symlinkPath)
      server.watcher.emit('unlink', symlinkPath)
      expect(reloads.length).toBeGreaterThan(reloadsBeforeUnlink)
      expect((await server.transformRequest(toAtFS(externalConsumer)))!.code).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}External`)
    }

    // Custom globs matching `.md` with `extensions: ['vue']` still trigger HMR consumer invalidation (SHOULD_FIX 3).
    const mdGlobDir = join(root, 'md-glob-components')
    await writeComponent(mdGlobDir, 'MdWidget.vue')
    const mdConsumer = await writeComponent(root, 'MdGlobConsumer.vue', '<template><div><LazyMdWidget /></div></template>')
    const mdGlobLazy = createLazyComponents([mdGlobDir], { lazyViewportPath: viewport })
    const mdGlobPlugin = Components({
      extensions: ['vue'],
      include: [/\.(?:vue|md)(?:$|\?vue)/],
      globs: [`${mdGlobDir.replace(/\\/g, '/')}/**/*.{vue,md}`],
      allowOverrides: true,
      dts: false,
      resolvers: [mdGlobLazy.resolver],
    })
    mdGlobLazy.bindComponentsPlugin(mdGlobPlugin)
    const mdServer = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vueEntry } },
      plugins: [
        {
          name: 'mock-md-glob-sfc',
          transform(code, id) {
            if (id.endsWith('.md'))
              return `export default { render() { return ${JSON.stringify(code)} } }`
          },
        },
        vue(),
        mdGlobLazy.plugin,
        mdGlobPlugin,
      ],
      server: { watch: null },
    })
    servers.push(mdServer)

    const mdReloads: Array<{ type: string }> = []
    const origMdSend = mdServer.ws.send.bind(mdServer.ws)
    mdServer.ws.send = ((payload: any) => {
      if (payload && typeof payload === 'object' && payload.type === 'full-reload')
        mdReloads.push(payload)
      return origMdSend(payload)
    }) as typeof mdServer.ws.send

    expect((await mdServer.transformRequest(toAtFS(mdConsumer)))!.code).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}MdWidget`)
    const explicitGlobMd = join(mdGlobDir, 'LazyMdWidget.md')
    await writeFile(explicitGlobMd, '# Explicit Markdown via globs')
    mdServer.watcher.emit('add', explicitGlobMd)
    expect(mdReloads).toHaveLength(1)
    const consumerWithExplicitMd = (await mdServer.transformRequest(toAtFS(mdConsumer)))!.code
    expect(consumerWithExplicitMd).toContain('LazyMdWidget.md')
    expect(consumerWithExplicitMd).not.toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}MdWidget`)

    await rm(explicitGlobMd)
    mdServer.watcher.emit('unlink', explicitGlobMd)
    expect(mdReloads).toHaveLength(2)
    expect((await mdServer.transformRequest(toAtFS(mdConsumer)))!.code).toContain(`${LAZY_COMPONENT_VIRTUAL_PREFIX}MdWidget`)

    // Real ViteValaxyPlugins preset keeps user resolvers ahead of lazyComponents.resolver.
    const valaxyOptions = await resolveOptions({ userRoot: fixtureFolder.userRoot }, 'dev')
    const userLazyResolver = (name: string) => name === 'LazyValaxyMain' ? { from: '/virtual/user-lazy-main' } : undefined
    valaxyOptions.config.components = { resolvers: [userLazyResolver] }
    const presetPlugins = await ViteValaxyPlugins(createValaxyNode(valaxyOptions))
    const presetComponentsPlugin = presetPlugins.flat().find(
      p => p && typeof p === 'object' && 'name' in p && p.name === 'valaxy:components',
    ) as {
      api?: {
        getOptions?: () => { resolvers?: Array<{ resolve?: unknown }> }
        findComponent: (name: string) => Promise<{ from: string } | undefined>
      }
    } | undefined
    expect(presetComponentsPlugin?.api).toBeDefined()
    const presetResolvers = presetComponentsPlugin!.api!.getOptions?.().resolvers ?? []
    const userResolverIndex = presetResolvers.findIndex(r => r.resolve === userLazyResolver)
    expect(userResolverIndex).toBeGreaterThanOrEqual(0)
    expect(userResolverIndex).toBeLessThan(presetResolvers.length - 1)
    expect((await presetComponentsPlugin!.api!.findComponent('LazyValaxyMain'))?.from).toBe('/virtual/user-lazy-main')
    expect((await presetComponentsPlugin!.api!.findComponent('LazyValaxyFootnoteTooltip'))?.from).toBe(`${LAZY_COMPONENT_VIRTUAL_PREFIX}ValaxyFootnoteTooltip`)
  }, 30_000)

  it('preserves user resolver declarations on target unlink and prunes deleted explicit Lazy* files in default sync mode', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'valaxy-lazy-owner-hmr-')))
    roots.push(root)
    const compDir = join(root, 'components')
    await mkdir(compDir, { recursive: true })

    const writeComp = async (filename: string, template = `<template><div class="${filename}" /></template>`) => {
      const fullPath = join(compDir, filename)
      await writeFile(fullPath, template)
      return fullPath
    }

    const widgetFile = await writeComp('Widget.vue')
    const orphanLazyFile = await writeComp('LazyOrphan.vue')
    const consumerFile = join(root, 'Consumer.vue')
    await writeFile(consumerFile, '<template><div><LazyWidget /><LazyOrphan /></div></template>')

    const dtsPath = join(root, 'components.d.ts')
    const userWidgetResolver = (name: string) => name === 'LazyWidget'
      ? { from: '/virtual/user-resolver/LazyWidget' }
      : undefined

    const lazy = createLazyComponents(compDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsPlugin = Components({
      dirs: [compDir],
      dts: dtsPath,
      resolvers: [userWidgetResolver, lazy.resolver],
    })
    lazy.bindComponentsPlugin(componentsPlugin)

    const vueEntry = createRequire(import.meta.url).resolve('vue')
    const server = await createServer({
      configFile: false,
      root,
      resolve: {
        alias: { vue: vueEntry },
      },
      plugins: [
        {
          name: 'user-widget-virtual',
          resolveId(id) {
            if (id === '/virtual/user-resolver/LazyWidget')
              return '\0user-lazy-widget'
          },
          load(id) {
            if (id === '\0user-lazy-widget')
              return 'export default {}'
          },
        },
        vue(),
        lazy.plugin,
        componentsPlugin,
      ],
      server: { watch: null },
    })
    servers.push(server)

    const initialCode = (await server.transformRequest(toAtFS(consumerFile)))!.code
    expect(initialCode).toContain('user-lazy-widget')
    expect(initialCode).toContain('LazyOrphan.vue')

    await vi.waitFor(async () => {
      const dts = await readFile(dtsPath, 'utf-8')
      expect(dts).toContain('/virtual/user-resolver/LazyWidget')
      expect(dts).toContain('LazyOrphan.vue')
    }, { timeout: 2000 })

    // Removing Widget.vue must NOT prune LazyWidget when user resolver owns it.
    await rm(widgetFile)
    server.watcher.emit('unlink', widgetFile)

    expect((componentsPlugin.api as { getComponentCustomMap?: () => Record<string, { from: string }> }).getComponentCustomMap!().LazyWidget?.from).toBe('/virtual/user-resolver/LazyWidget')
    await componentsPlugin.api!.findComponent('LazyWidget')
    await new Promise(resolve => setTimeout(resolve, 600))
    const dtsAfterWidgetDelete = await readFile(dtsPath, 'utf-8')
    expect(dtsAfterWidgetDelete).toContain('LazyWidget')
    expect(dtsAfterWidgetDelete).toContain('/virtual/user-resolver/LazyWidget')

    // Removing the last explicit LazyOrphan.vue with no fallback MUST prune its stale declaration in default mode.
    await rm(orphanLazyFile)
    server.watcher.emit('unlink', orphanLazyFile)

    await vi.waitFor(async () => {
      const dtsAfterOrphanDelete = await readFile(dtsPath, 'utf-8')
      expect(dtsAfterOrphanDelete).not.toContain('LazyOrphan')
      expect(dtsAfterOrphanDelete).not.toContain('LazyOrphan.vue')
    }, { timeout: 2000 })
  }, 30_000)

  it('prunes stale virtual lazy declarations on cold startup when targets were deleted offline while keeping user declarations', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'valaxy-lazy-cold-prune-')))
    roots.push(root)
    const compDir = join(root, 'components')
    await mkdir(compDir, { recursive: true })

    const writeComp = async (filename: string) => {
      const fullPath = join(compDir, filename)
      await writeFile(fullPath, `<template><div class="${filename}" /></template>`)
      return fullPath
    }

    const widgetFile = await writeComp('Widget.vue')
    const orphanLazyFile = await writeComp('LazyOrphan.vue')
    await writeComp('Keep.vue')
    const consumerFile = join(root, 'Consumer.vue')
    await writeFile(consumerFile, '<template><div><LazyWidget /><LazyOrphan /><LazyKeep /><LazyUserOwned /><RemoteResolver /></div></template>')

    const dtsPath = join(root, 'components.d.ts')
    const userOwnedResolver = (name: string) => {
      if (name === 'LazyUserOwned')
        return { from: '/virtual/user-resolver/LazyUserOwned' }
      if (name === 'RemoteResolver')
        return { from: 'https://cdn.example.com/remote-widget.js' }
      return undefined
    }
    const virtualUserPlugin = {
      name: 'user-owned-virtual',
      resolveId(id: string) {
        if (id === '/virtual/user-resolver/LazyUserOwned')
          return '\0user-lazy-owned'
        if (id === 'https://cdn.example.com/remote-widget.js')
          return '\0remote-widget'
      },
      load(id: string) {
        if (id === '\0user-lazy-owned' || id === '\0remote-widget')
          return 'export default {}'
      },
    }

    const vueEntry = createRequire(import.meta.url).resolve('vue')
    const lazy1 = createLazyComponents(compDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsPlugin1 = Components({
      dirs: [compDir],
      dts: dtsPath,
      resolvers: [userOwnedResolver, lazy1.resolver],
    })
    lazy1.bindComponentsPlugin(componentsPlugin1)

    const server1 = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vueEntry } },
      plugins: [virtualUserPlugin, vue(), lazy1.plugin, componentsPlugin1],
      server: { watch: null },
    })
    servers.push(server1)

    await server1.transformRequest(toAtFS(consumerFile))
    await vi.waitFor(async () => {
      const dts = await readFile(dtsPath, 'utf-8')
      expect(dts).toContain('virtual:valaxy-lazy-component/Widget')
      expect(dts).toContain('LazyOrphan')
      expect(dts).toContain('virtual:valaxy-lazy-component/Keep')
      expect(dts).toContain('/virtual/user-resolver/LazyUserOwned')
      expect(dts).toContain('typeof import(\'https://cdn.example.com/remote-widget.js\')[\'default\']')
    }, { timeout: 2000 })

    await server1.close()

    // Delete Widget.vue and LazyOrphan.vue while no dev server / watcher is running, and seed edge-case declarations
    // (braces inside HTTPS URLs, quoted keys with `:`, same-line semicolon-delimited declarations,
    // and import specifiers containing `export interface GlobalDirectives {}`)
    // matching unplugin-vue-components' accepted TypeScript syntax.
    await rm(widgetFile)
    await rm(orphanLazyFile)
    const rawDts = (await readFile(dtsPath, 'utf-8'))
      .replace(
        'export interface GlobalComponents {',
        [
          'export interface GlobalComponents {',
          '    \'ns:widget\': typeof import(\'/virtual/ns-widget\')[\'default\']',
          '    BracedRemote: typeof import(\'https://cdn.example.com/{id}/remote-widget.js\')[\'default\']',
          '    InlineOne: typeof import(\'/virtual/inline-one\')[\'default\']; InlineTwo: typeof import(\'/virtual/inline-two\')[\'default\']',
          '    Manual:\n      typeof import(\'/virtual/manual.vue\')[\'default\']',
          '    ComponentWithLiteral: typeof import(\'/virtual/export interface GlobalDirectives {}\')[\'default\']',
        ].join('\n'),
      )
      .replace(
        /(\n\s*LazyOrphan:[^\n]*)/,
        '$1\n    set manualSetter(v: string)\n    图表: typeof import(\'/virtual/cn-chart.vue\')[\'default\']\n    PickedChart: Pick<typeof import(\'/virtual/chart.vue\'), \'default\'>[\'default\']\n    readonly ReadonlyManual: typeof import(\'/virtual/readonly-manual.vue\')[\'default\']\n    OptionalManual?: typeof import(\'/virtual/optional-manual.vue\')[\'default\']\n    "Bob\'s Chart": typeof import(\'/virtual/bobs-chart.vue\')[\'default\']\n    𐐀Chart: string\n    get manualGetter(): string\n    renderManual(): string\n    [Symbol.iterator](): Iterator<unknown>\n    __proto__: string',
      )
      .replace(
        'export {}',
        [
          'export {}',
          `type _NestedTemplateFake = \`a-$\{\`b-$\{"}"}\`\} export interface GlobalComponents {}\``,
        ].join('\n'),
      )
    const lastBrace = rawDts.lastIndexOf('}')
    const seededDts = `${rawDts.slice(0, lastBrace)}  export interface GlobalDirectives {\n    vFocus: typeof import('/virtual/v-focus')['default']\n  }\n${rawDts.slice(lastBrace)}`
    await writeFile(dtsPath, seededDts)

    const lazy2 = createLazyComponents(compDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsPlugin2 = Components({
      dirs: [compDir],
      dts: dtsPath,
      resolvers: [userOwnedResolver, lazy2.resolver],
    })
    lazy2.bindComponentsPlugin(componentsPlugin2)

    const server2 = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vueEntry } },
      plugins: [virtualUserPlugin, vue(), lazy2.plugin, componentsPlugin2],
      server: { watch: null },
    })
    servers.push(server2)

    // Cold startup alone (without HMR events or SFC transforms) MUST prune both virtual LazyWidget and explicit LazyOrphan
    // while keeping LazyKeep, LazyUserOwned, GlobalDirectives, and tricky declarations.
    await vi.waitFor(async () => {
      const dtsAfterColdRestart = await readFile(dtsPath, 'utf-8')
      expect(dtsAfterColdRestart).not.toContain('LazyWidget')
      expect(dtsAfterColdRestart).not.toContain('virtual:valaxy-lazy-component/Widget')
      expect(dtsAfterColdRestart).not.toContain('LazyOrphan')
      expect(dtsAfterColdRestart).not.toContain('LazyOrphan.vue')
      expect(dtsAfterColdRestart).toContain('virtual:valaxy-lazy-component/Keep')
      expect(dtsAfterColdRestart).toContain('/virtual/user-resolver/LazyUserOwned')
      expect(dtsAfterColdRestart).toContain('RemoteResolver: typeof import(\'https://cdn.example.com/remote-widget.js\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('BracedRemote: typeof import(\'https://cdn.example.com/{id}/remote-widget.js\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('\'ns:widget\': typeof import(\'/virtual/ns-widget\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('InlineOne: typeof import(\'/virtual/inline-one\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('InlineTwo: typeof import(\'/virtual/inline-two\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('Manual:\n      typeof import(\'/virtual/manual.vue\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('图表: typeof import(\'/virtual/cn-chart.vue\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('PickedChart: Pick<typeof import(\'/virtual/chart.vue\'), \'default\'>[\'default\']')
      expect(dtsAfterColdRestart).toContain('readonly ReadonlyManual: typeof import(\'/virtual/readonly-manual.vue\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('OptionalManual?: typeof import(\'/virtual/optional-manual.vue\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('"Bob\'s Chart": typeof import(\'/virtual/bobs-chart.vue\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('𐐀Chart: string')
      expect(dtsAfterColdRestart).toContain('set manualSetter(v: string)')
      expect(dtsAfterColdRestart).toContain('get manualGetter(): string')
      expect(dtsAfterColdRestart).toContain('renderManual(): string')
      expect(dtsAfterColdRestart).toContain('[Symbol.iterator](): Iterator<unknown>')
      expect(dtsAfterColdRestart).toContain('__proto__: string')
      expect(dtsAfterColdRestart).toContain('ComponentWithLiteral: typeof import(\'/virtual/export interface GlobalDirectives {}\')[\'default\']')
      expect(dtsAfterColdRestart).toContain('vFocus: typeof import(\'/virtual/v-focus\')[\'default\']')
    }, { timeout: 2000 })

    // SHOULD_FIX 7 (Round 17): Deleting the last component offline with `syncMode: 'overwrite'` and `types: []`
    // writes an empty declaration instead of leaving stale `LazyGone` behind.
    const emptyDtsRoot = join(root, 'empty-overwrite')
    const emptyDtsCompDir = join(emptyDtsRoot, 'components')
    await mkdir(emptyDtsCompDir, { recursive: true })
    const goneWidget = await writeComponent(emptyDtsCompDir, 'Gone.vue', '<template><div>gone</div></template>')
    await writeComponent(emptyDtsRoot, 'EmptyConsumer.vue', '<template><LazyGone /></template>')
    const emptyDtsPath = join(emptyDtsRoot, 'components.d.ts')
    const emptyViewport = toAtFS(resolveLazyViewportPath([compDir]))
    const lazyEmpty1 = createLazyComponents(emptyDtsCompDir, { lazyViewportPath: emptyViewport })
    const compEmpty1 = Components({
      dirs: [emptyDtsCompDir],
      dts: emptyDtsPath,
      syncMode: 'overwrite',
      types: [],
      resolvers: [lazyEmpty1.resolver],
    })
    lazyEmpty1.bindComponentsPlugin(compEmpty1)
    const serverEmpty1 = await createServer({
      configFile: false,
      root: emptyDtsRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyEmpty1.plugin, compEmpty1],
      server: { watch: null },
    })
    servers.push(serverEmpty1)
    await serverEmpty1.transformRequest('/EmptyConsumer.vue')
    await vi.waitFor(async () => {
      expect(await readFile(emptyDtsPath, 'utf-8')).toContain('LazyGone')
    }, { timeout: 2000 })
    await serverEmpty1.close()

    await rm(goneWidget)
    const lazyEmpty2 = createLazyComponents(emptyDtsCompDir, { lazyViewportPath: emptyViewport })
    const compEmpty2 = Components({
      dirs: [emptyDtsCompDir],
      dts: emptyDtsPath,
      syncMode: 'overwrite',
      types: [],
      resolvers: [lazyEmpty2.resolver],
    })
    lazyEmpty2.bindComponentsPlugin(compEmpty2)
    const serverEmpty2 = await createServer({
      configFile: false,
      root: emptyDtsRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyEmpty2.plugin, compEmpty2],
      server: { watch: null },
    })
    servers.push(serverEmpty2)
    await vi.waitFor(async () => {
      expect(await readFile(emptyDtsPath, 'utf-8')).not.toContain('LazyGone')
    }, { timeout: 2000 })

    // SHOULD_FIX 2 (Round 11): Prune deleted explicit Lazy* components even when components.importPathTransform rewrites paths to an alias.
    await server2.close()
    const aliasCompDir = join(root, 'alias-components')
    await mkdir(aliasCompDir, { recursive: true })
    const aliasOrphanFile = join(aliasCompDir, 'LazyAliasOrphan.vue')
    await writeFile(aliasOrphanFile, '<template><div>alias orphan</div></template>')
    const aliasKeepFile = join(aliasCompDir, 'AliasKeep.vue')
    await writeFile(aliasKeepFile, '<template><div>alias keep</div></template>')
    const aliasConsumer = join(root, 'AliasConsumer.vue')
    await writeFile(aliasConsumer, '<template><div><LazyAliasOrphan /><LazyAliasKeep /><LazyUserOwned /></div></template>')
    const aliasDtsPath = join(root, 'alias-components.d.ts')

    const importPathTransform = (p: string) => p.replace(aliasCompDir, '@/components')
    const lazyAlias1 = createLazyComponents(aliasCompDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsAlias1 = Components({
      dirs: [aliasCompDir],
      dts: aliasDtsPath,
      importPathTransform,
      resolvers: [userOwnedResolver, lazyAlias1.resolver],
    })
    lazyAlias1.bindComponentsPlugin(componentsAlias1)
    const serverAlias1 = await createServer({
      configFile: false,
      root,
      resolve: {
        alias: {
          'vue': vueEntry,
          '@/components': aliasCompDir,
        },
      },
      plugins: [virtualUserPlugin, vue(), lazyAlias1.plugin, componentsAlias1],
      server: { watch: null },
    })
    servers.push(serverAlias1)

    await serverAlias1.transformRequest(toAtFS(aliasConsumer))
    await vi.waitFor(async () => {
      const aliasDts = await readFile(aliasDtsPath, 'utf-8')
      expect(aliasDts).toContain('@/components/LazyAliasOrphan.vue')
      expect(aliasDts).toContain('virtual:valaxy-lazy-component/AliasKeep')
      expect(aliasDts).toContain('/virtual/user-resolver/LazyUserOwned')
    }, { timeout: 2000 })
    await serverAlias1.close()

    await rm(aliasOrphanFile)
    const lazyAlias2 = createLazyComponents(aliasCompDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsAlias2 = Components({
      dirs: [aliasCompDir],
      dts: aliasDtsPath,
      importPathTransform,
      resolvers: [userOwnedResolver, lazyAlias2.resolver],
    })
    lazyAlias2.bindComponentsPlugin(componentsAlias2)
    const serverAlias2 = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vueEntry } },
      plugins: [virtualUserPlugin, vue(), lazyAlias2.plugin, componentsAlias2],
      server: { watch: null },
    })
    servers.push(serverAlias2)

    await vi.waitFor(async () => {
      const aliasDtsAfter = await readFile(aliasDtsPath, 'utf-8')
      expect(aliasDtsAfter).not.toContain('LazyAliasOrphan')
      expect(aliasDtsAfter).toContain('virtual:valaxy-lazy-component/AliasKeep')
      expect(aliasDtsAfter).toContain('/virtual/user-resolver/LazyUserOwned')
    }, { timeout: 2000 })
    await serverAlias2.close()

    // MUST_FIX 4 (Round 12): Vite alias boundary & non-chaining: `@features` alias must NOT prune `@features-kit/vue/LazyExternal.vue`,
    // and array aliases must not chain `@a -> @b -> compDir`.
    const boundaryDtsPath = join(root, 'boundary-components.d.ts')
    const boundarySeed = [
      '/* eslint-disable */',
      'export {}',
      'declare module \'vue\' {',
      '  export interface GlobalComponents {',
      '    LazyExternal: typeof import(\'@features-kit/vue/LazyExternal.vue\')[\'default\']',
      '    LazyChained: typeof import(\'@a/LazyChained.vue\')[\'default\']',
      '    LazyDirectAlias: typeof import(\'@features/LazyDirectMissing.vue\')[\'default\']',
      '  }',
      '}',
      '',
    ].join('\n')
    await writeFile(boundaryDtsPath, boundarySeed)

    const lazyBoundary = createLazyComponents(aliasCompDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsBoundary = Components({
      dirs: [aliasCompDir],
      dts: boundaryDtsPath,
      resolvers: [userOwnedResolver, lazyBoundary.resolver],
    })
    lazyBoundary.bindComponentsPlugin(componentsBoundary)
    const serverBoundary = await createServer({
      configFile: false,
      root,
      resolve: {
        alias: [
          { find: 'vue', replacement: vueEntry },
          { find: '@features', replacement: aliasCompDir },
          { find: '@a', replacement: '@b' },
          { find: '@b', replacement: aliasCompDir },
        ],
      },
      plugins: [virtualUserPlugin, vue(), lazyBoundary.plugin, componentsBoundary],
      server: { watch: null },
    })
    servers.push(serverBoundary)

    await vi.waitFor(async () => {
      const boundaryDtsAfter = await readFile(boundaryDtsPath, 'utf-8')
      expect(boundaryDtsAfter).not.toContain('LazyDirectAlias')
      expect(boundaryDtsAfter).toContain('@features-kit/vue/LazyExternal.vue')
      expect(boundaryDtsAfter).toContain('@a/LazyChained.vue')
    }, { timeout: 2000 })
    await serverBoundary.close()

    // SHOULD_FIX 2 (Round 12): Custom `globs` outside `dirs` + `importPathTransform` without a Vite alias still prunes deleted Lazy* files on cold startup.
    const realRoot = await realpath(root)
    const globCustomDir = join(realRoot, 'custom-glob-components')
    await mkdir(globCustomDir, { recursive: true })
    const globOrphanFile = join(globCustomDir, 'LazyCustomGlobOrphan.vue')
    await writeFile(globOrphanFile, '<template><div>custom glob orphan</div></template>')
    const globKeepFile = join(globCustomDir, 'CustomGlobKeep.vue')
    await writeFile(globKeepFile, '<template><div>custom glob keep</div></template>')
    const globConsumer = join(realRoot, 'GlobConsumer.vue')
    await writeFile(globConsumer, '<template><div><LazyCustomGlobOrphan /><LazyCustomGlobKeep /><LazyUserOwned /></div></template>')
    const globDtsPath = join(realRoot, 'glob-components.d.ts')

    const globTransform = (p: string) => p.replace(globCustomDir, '@custom-glob')
    const lazyGlob1 = createLazyComponents([aliasCompDir, globCustomDir], {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsGlob1 = Components({
      dirs: [aliasCompDir],
      globs: ['custom-glob-components/*.vue'],
      dts: globDtsPath,
      importPathTransform: globTransform,
      resolvers: [userOwnedResolver, lazyGlob1.resolver],
    })
    lazyGlob1.bindComponentsPlugin(componentsGlob1)
    const serverGlob1 = await createServer({
      configFile: false,
      root: realRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [virtualUserPlugin, vue(), lazyGlob1.plugin, componentsGlob1],
      server: { watch: null },
    })
    servers.push(serverGlob1)

    await serverGlob1.transformRequest(toAtFS(globConsumer)).catch(() => {})
    await vi.waitFor(async () => {
      const globDts = await readFile(globDtsPath, 'utf-8')
      expect(globDts).toContain('@custom-glob/LazyCustomGlobOrphan.vue')
      expect(globDts).toContain('virtual:valaxy-lazy-component/CustomGlobKeep')
      expect(globDts).toContain('/virtual/user-resolver/LazyUserOwned')
    }, { timeout: 2000 })
    await serverGlob1.close()

    await rm(globOrphanFile)
    const lazyGlob2 = createLazyComponents([aliasCompDir, globCustomDir], {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsGlob2 = Components({
      dirs: [aliasCompDir],
      globs: ['custom-glob-components/*.vue'],
      dts: globDtsPath,
      importPathTransform: globTransform,
      resolvers: [userOwnedResolver, lazyGlob2.resolver],
    })
    lazyGlob2.bindComponentsPlugin(componentsGlob2)
    const serverGlob2 = await createServer({
      configFile: false,
      root: realRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [virtualUserPlugin, vue(), lazyGlob2.plugin, componentsGlob2],
      server: { watch: null },
    })
    servers.push(serverGlob2)

    await vi.waitFor(async () => {
      const globDtsAfter = await readFile(globDtsPath, 'utf-8')
      expect(globDtsAfter).not.toContain('LazyCustomGlobOrphan')
      expect(globDtsAfter).toContain('virtual:valaxy-lazy-component/CustomGlobKeep')
      expect(globDtsAfter).toContain('/virtual/user-resolver/LazyUserOwned')
    }, { timeout: 2000 })
    await serverGlob2.close()

    // MUST_FIX 5 (Round 13): Alias with a Vite `customResolver` pointing into a managed directory MUST NOT prune declarations.
    const customResolverDtsPath = join(realRoot, 'custom-resolver-components.d.ts')
    await writeFile(customResolverDtsPath, [
      '/* eslint-disable */',
      'export {}',
      'declare module \'vue\' {',
      '  export interface GlobalComponents {',
      '    LazyVirtualCustom: typeof import(\'@virtual-custom/LazyVirtual.vue\')[\'default\']',
      '    LazyPlainMissing: typeof import(\'@plain-alias/LazyPlainMissing.vue\')[\'default\']',
      '  }',
      '}',
      '',
    ].join('\n'))
    const lazyCustomResolver = createLazyComponents(aliasCompDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsCustomResolver = Components({
      dirs: [aliasCompDir],
      dts: customResolverDtsPath,
      resolvers: [userOwnedResolver, lazyCustomResolver.resolver],
    })
    lazyCustomResolver.bindComponentsPlugin(componentsCustomResolver)
    const serverCustomResolver = await createServer({
      configFile: false,
      root: realRoot,
      resolve: {
        alias: [
          { find: 'vue', replacement: vueEntry },
          {
            find: '@virtual-custom',
            replacement: aliasCompDir,
            customResolver: () => '\0virtual:custom-lazy',
          },
          { find: '@plain-alias', replacement: aliasCompDir },
        ],
      },
      plugins: [virtualUserPlugin, vue(), lazyCustomResolver.plugin, componentsCustomResolver],
      server: { watch: null },
    })
    servers.push(serverCustomResolver)

    await vi.waitFor(async () => {
      const dts = await readFile(customResolverDtsPath, 'utf-8')
      expect(dts).not.toContain('LazyPlainMissing')
      expect(dts).toContain('@virtual-custom/LazyVirtual.vue')
    }, { timeout: 2000 })
    await serverCustomResolver.close()

    // SHOULD_FIX 2 (Round 13): Custom `globs` including `.md` outside `extensions: ['vue']` + `importPathTransform` still prunes deleted files.
    const mdGlobDir = join(realRoot, 'features')
    await mkdir(mdGlobDir, { recursive: true })
    const mdOrphanFile = join(mdGlobDir, 'LazyArticle.md')
    await writeFile(mdOrphanFile, '# Lazy Article')
    const mdKeepFile = join(mdGlobDir, 'KeepDoc.md')
    await writeFile(mdKeepFile, '# Keep Doc')
    const mdDtsPath = join(realRoot, 'md-glob-components.d.ts')
    await writeFile(mdDtsPath, [
      '/* eslint-disable */',
      'export {}',
      'declare module \'vue\' {',
      '  export interface GlobalComponents {',
      '    LazyArticle: typeof import(\'@widgets/LazyArticle.md\')[\'default\']',
      '    KeepDoc: typeof import(\'@widgets/KeepDoc.md\')[\'default\']',
      '  }',
      '}',
      '',
    ].join('\n'))
    await rm(mdOrphanFile)
    const lazyMdGlob = createLazyComponents(aliasCompDir, {
      lazyViewportPath: toAtFS(resolveLazyViewportPath([compDir])),
    })
    const componentsMdGlob = Components({
      dirs: [aliasCompDir],
      extensions: ['vue'],
      globs: ['features/**/*.{vue,md}'],
      dts: mdDtsPath,
      importPathTransform: p => p.replace(mdGlobDir, '@widgets'),
      resolvers: [userOwnedResolver, lazyMdGlob.resolver],
    })
    lazyMdGlob.bindComponentsPlugin(componentsMdGlob)
    const serverMdGlob = await createServer({
      configFile: false,
      root: realRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [virtualUserPlugin, vue(), lazyMdGlob.plugin, componentsMdGlob],
      server: { watch: null },
    })
    servers.push(serverMdGlob)

    await vi.waitFor(async () => {
      const mdDtsAfter = await readFile(mdDtsPath, 'utf-8')
      expect(mdDtsAfter).not.toContain('LazyArticle')
      expect(mdDtsAfter).toContain('@widgets/KeepDoc.md')
    }, { timeout: 2000 })
  }, 30_000)

  it('caches the registry snapshot across alias lookups without calling realpathSync for non-Lazy entries', async () => {
    const root = await fixture()
    const compDir = join(root, 'components')
    const builtInViewport = await writeComponent(compDir, 'ValaxyLazyViewport.vue')
    const sampleTargets = await Promise.all(
      Array.from({ length: 30 }, (_, index) => writeComponent(compDir, `Widget${index}.vue`)),
    )

    let currentNameMap: Record<string, { as: string, from: string }> = {}
    for (let i = 0; i < 500; i += 1) {
      const targetPath = i < sampleTargets.length
        ? sampleTargets[i]
        : `/virtual/unscanned-registry/Component${i}.vue`
      currentNameMap[`Widget${i}`] = {
        as: `Widget${i}`,
        from: targetPath,
      }
    }

    let getNameMapCalls = 0
    const getComponentNameMap = vi.fn(() => {
      getNameMapCalls += 1
      return currentNameMap
    })

    const lazy = createLazyComponents(compDir, { lazyViewportPath: builtInViewport })
    lazy.bindComponentsPlugin({ getComponentNameMap })

    // Resolving 30 Lazy* aliases reuses the cached snapshot built once and invokes ZERO realpathSync calls for non-Lazy entries.
    const spyEntries = vi.spyOn(Object, 'entries')
    const spyRealpath = vi.spyOn(fs, 'realpathSync')
    try {
      for (let i = 0; i < 30; i += 1)
        expect(lazy.resolver.resolve(`LazyWidget${i}`)).toEqual({ from: `${LAZY_COMPONENT_VIRTUAL_PREFIX}Widget${i}` })

      const scannedEntriesCalls = spyEntries.mock.calls.filter(([arg]) => arg === currentNameMap).length
      expect(getNameMapCalls).toBe(30)
      expect(scannedEntriesCalls).toBe(1)
      expect(spyRealpath).toHaveBeenCalledTimes(0)

      // Replacing `getComponentNameMap()` with a new object containing an explicit Lazy* entry resolves canonical paths ONLY for Lazy*.
      const explicitLazyFile = await writeComponent(compDir, 'LazyExplicitOverride.vue')
      currentNameMap = {
        ...currentNameMap,
        LazyExplicitOverride: { as: 'LazyExplicitOverride', from: explicitLazyFile },
      }
      expect(lazy.resolver.resolve('LazyExplicitOverride')).toBeUndefined()
      expect(spyEntries.mock.calls.filter(([arg]) => arg === currentNameMap)).toHaveLength(1)
      expect(spyRealpath).toHaveBeenCalledTimes(1)
    }
    finally {
      spyEntries.mockRestore()
      spyRealpath.mockRestore()
    }
  })

  it('resolves ValaxyLazyViewport overrides through the registered component registry, honors globsExclude, and invalidates wrappers', async () => {
    const root = await realpath(await fixture())
    const compDir = join(root, 'components')
    const nestedDir = join(compDir, 'nested')
    await mkdir(nestedDir, { recursive: true })
    const fallbackViewport = join(root, 'builtin/ValaxyLazyViewport.vue')
    await mkdir(join(root, 'builtin'), { recursive: true })
    await writeFile(fallbackViewport, '<template><div class="builtin-vp" /></template>')
    await writeComponent(compDir, 'WidgetCard.vue')
    // Excluded top-level ValaxyLazyViewport.vue MUST NOT be selected when globsExclude rejects it.
    await writeComponent(compDir, 'ValaxyLazyViewport.vue')

    const lazy = createLazyComponents(compDir, { lazyViewportPath: fallbackViewport })
    const componentsPlugin = Components({
      dirs: [compDir],
      globsExclude: ['**/components/ValaxyLazyViewport.vue'],
      dts: false,
      resolvers: [lazy.resolver],
    })
    lazy.bindComponentsPlugin(componentsPlugin)

    const consumerFile = join(root, 'Consumer.vue')
    await writeFile(consumerFile, '<template><LazyWidgetCard /></template>')

    const vueEntry = createRequire(import.meta.url).resolve('vue')
    const server = await createServer({
      configFile: false,
      root,
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazy.plugin, componentsPlugin],
      server: { watch: null },
    })
    servers.push(server)

    await server.transformRequest(toAtFS(consumerFile))
    const initialVirtual = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}WidgetCard`))!.code
    expect(initialVirtual).toContain('from "/builtin/ValaxyLazyViewport.vue')
    expect(initialVirtual).not.toContain('/components/ValaxyLazyViewport.vue')

    // Adding a registered nested override `components/nested/ValaxyLazyViewport.vue` switches wrappers to it on invalidation.
    const nestedViewport = join(nestedDir, 'ValaxyLazyViewport.vue')
    await writeFile(nestedViewport, '<template><div class="nested-vp" /></template>')
    server.watcher.emit('add', nestedViewport)

    const nestedVirtual = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}WidgetCard`))!.code
    expect(nestedVirtual).toContain('from "/components/nested/ValaxyLazyViewport.vue')

    // Removing the nested override reverts cleanly back to the built-in fallback (still ignoring excluded top-level file).
    await rm(nestedViewport)
    server.watcher.emit('unlink', nestedViewport)

    const revertedVirtual = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}WidgetCard`))!.code
    expect(revertedVirtual).toContain('from "/builtin/ValaxyLazyViewport.vue')
  }, 30_000)

  it('uses component-root-relative covers exclusions and resolves kebab-case or folder-index ValaxyLazyViewport overrides', async () => {
    // SHOULD_FIX 6 (Round 15): Checkout directories containing `covers` in their ancestor path still discover lazy components
    // and trigger HMR, while `components/covers/*` remains excluded; `valaxy-lazy-viewport.vue` and `ValaxyLazyViewport/index.vue`
    // are recognized as viewport overrides (not wrapped as LazyValaxyLazyViewport) and retain preload patching in builds.
    const baseTmp = await realpath(await fixture())
    const checkoutRoot = join(baseTmp, 'covers', 'site')
    const compDir = join(checkoutRoot, 'components')
    await mkdir(compDir, { recursive: true })
    await writeComponent(compDir, 'FooCard.vue', '<template><div class="foo-card" /></template><style scoped>.foo-card { color: red; }</style>')
    await writeComponent(join(compDir, 'covers'), 'SecretCover.vue', '<template><div class="secret-cover" /></template>')
    await writeComponent(compDir, 'valaxy-lazy-viewport.vue', '<template><div class="kebab-vp"><slot /></div></template>')

    const scanned = scanLazyComponents([compDir])
    expect(scanned.has('FooCard')).toBe(true)
    expect(scanned.has('SecretCover')).toBe(false)
    expect(scanned.has('ValaxyLazyViewport')).toBe(false)
    expect(resolveLazyViewportPath([compDir])).toBe(join(compDir, 'valaxy-lazy-viewport.vue'))

    const folderRoot = await realpath(await fixture())
    const folderCompDir = join(folderRoot, 'components')
    await mkdir(join(folderCompDir, 'ValaxyLazyViewport'), { recursive: true })
    await writeComponent(folderCompDir, 'BarCard.vue', '<template><div class="bar-card" /></template>')
    await writeComponent(join(folderCompDir, 'ValaxyLazyViewport'), 'index.vue', '<template><div class="folder-vp"><slot /></div></template>')

    const scannedFolder = scanLazyComponents([folderCompDir])
    expect(scannedFolder.has('BarCard')).toBe(true)
    expect(scannedFolder.has('ValaxyLazyViewport')).toBe(false)
    expect(resolveLazyViewportPath([folderCompDir])).toBe(join(folderCompDir, 'ValaxyLazyViewport/index.vue'))

    const fallbackViewport = join(baseTmp, 'builtin/ValaxyLazyViewport.vue')
    await writeComponent(join(baseTmp, 'builtin'), 'ValaxyLazyViewport.vue', '<template><div class="builtin-vp" /></template>')

    const lazy = createLazyComponents(compDir, { lazyViewportPath: fallbackViewport })
    const componentsPlugin = Components({
      dirs: [compDir],
      globsExclude: ['**/components/covers/**'],
      dts: false,
      resolvers: [lazy.resolver],
    })
    lazy.bindComponentsPlugin(componentsPlugin)

    const consumerFile = join(checkoutRoot, 'Consumer.vue')
    await writeFile(consumerFile, '<template><div><LazyFooCard /></div></template>')
    const mainEntry = join(checkoutRoot, 'main.js')
    await writeFile(mainEntry, 'import { createApp } from "vue"; import Consumer from "./Consumer.vue"; export default () => createApp(Consumer);')

    const vueEntry = createRequire(import.meta.url).resolve('vue')
    const server = await createServer({
      configFile: false,
      root: checkoutRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazy.plugin, componentsPlugin],
      server: { watch: null },
    })
    servers.push(server)

    await server.transformRequest(toAtFS(consumerFile))
    const fooWrapperCode = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}FooCard`))!.code
    expect(fooWrapperCode).toContain('from "/components/valaxy-lazy-viewport.vue')
    expect(lazy.resolver.resolve('LazySecretCover')).toBeUndefined()
    expect(lazy.resolver.resolve('LazyValaxyLazyViewport')).toBeUndefined()

    // Adding a new component under the `covers` ancestor directory invalidates HMR cleanly.
    const addedComp = await writeComponent(compDir, 'AddedCard.vue', '<template><div class="added-card" /></template>')
    server.watcher.emit('add', addedComp)
    expect(lazy.resolver.resolve('LazyAddedCard')).toEqual({ from: `${LAZY_COMPONENT_VIRTUAL_PREFIX}AddedCard` })

    // Swapping to `ValaxyLazyViewport/index.vue` inside a higher-priority dir also resolves cleanly without shadowing as LazyValaxyLazyViewport.
    await rm(join(compDir, 'valaxy-lazy-viewport.vue'))
    const indexVp = await writeComponent(join(compDir, 'ValaxyLazyViewport'), 'index.vue', '<template><div class="index-vp"><slot /></div></template>')
    server.watcher.emit('unlink', join(compDir, 'valaxy-lazy-viewport.vue'))
    server.watcher.emit('add', indexVp)
    const updatedWrapperCode = (await server.transformRequest(`${LAZY_COMPONENT_VIRTUAL_PREFIX}FooCard`))!.code
    expect(updatedWrapperCode).toContain('from "/components/ValaxyLazyViewport/index.vue')
    expect(lazy.resolver.resolve('LazyValaxyLazyViewport')).toBeUndefined()

    // Production build with `ValaxyLazyViewport/index.vue` retains preload patching (token resolves to `true`).
    const lazyBuild = createLazyComponents(compDir, { lazyViewportPath: fallbackViewport })
    const componentsBuildPlugin = Components({
      dirs: [compDir],
      globsExclude: ['**/components/covers/**'],
      dts: false,
      resolvers: [lazyBuild.resolver],
    })
    lazyBuild.bindComponentsPlugin(componentsBuildPlugin)
    const outDir = join(checkoutRoot, 'dist')
    const buildOutput = await viteBuild({
      configFile: false,
      root: checkoutRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyBuild.plugin, componentsBuildPlugin],
      build: {
        outDir,
        rollupOptions: {
          input: mainEntry,
          preserveEntrySignatures: 'allow-extension',
        },
      },
    })
    const outputs = Array.isArray(buildOutput) ? buildOutput : [buildOutput]
    const allChunksText = outputs
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(allChunksText).toContain('__valaxyLazyCssRetryTokens__')
    expect(allChunksText).not.toContain('__VALAXY_LAZY_PRELOAD_')

    // SHOULD_FIX 6 (Round 16): Unrelated `examples/valaxy-lazy-viewport.vue` outside component roots
    // must NOT activate the production preload patch when zero lazy wrappers are used.
    const noLazyRoot = await realpath(await fixture())
    const noLazyCompDir = join(noLazyRoot, 'components')
    await mkdir(join(noLazyRoot, 'examples'), { recursive: true })
    await mkdir(noLazyCompDir, { recursive: true })
    const unrelatedVp = await writeComponent(
      join(noLazyRoot, 'examples'),
      'valaxy-lazy-viewport.vue',
      '<template><div class="unrelated-vp"><button @click="loadExtra">Load</button></div></template><script setup>function loadExtra() { return import("./extra.js") }</script>',
    )
    await writeFile(join(noLazyRoot, 'examples/extra.js'), 'export const x = 1;')
    const noLazyMain = join(noLazyRoot, 'main.js')
    await writeFile(noLazyMain, `import { createApp } from "vue"; import Unrelated from ${JSON.stringify(unrelatedVp)}; export default () => createApp(Unrelated);`)
    const lazyNoUsage = createLazyComponents(noLazyCompDir, { lazyViewportPath: fallbackViewport })
    const componentsNoUsage = Components({ dirs: [noLazyCompDir], dts: false, resolvers: [lazyNoUsage.resolver] })
    lazyNoUsage.bindComponentsPlugin(componentsNoUsage)
    const noLazyOut = await viteBuild({
      configFile: false,
      root: noLazyRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyNoUsage.plugin, componentsNoUsage],
      build: {
        outDir: join(noLazyRoot, 'dist'),
        rollupOptions: { input: noLazyMain },
      },
    })
    const noLazyOutputs = Array.isArray(noLazyOut) ? noLazyOut : [noLazyOut]
    const noLazyChunks = noLazyOutputs
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(noLazyChunks).not.toContain('__valaxyLazyCssRetryTokens__')
    expect(noLazyChunks).not.toContain('__VALAXY_LAZY_PRELOAD_')

    // SHOULD_FIX 6 (Round 17): Importing the real ValaxyLazyViewport.vue?raw with zero wrappers
    // OR building with Valaxy's default `cssCodeSplit: false` must NOT activate the preload helper patch.
    const realViewportPath = resolveLazyViewportPath([join(process.cwd(), 'packages/valaxy/client/components')])
    const rawVpRoot = await realpath(await fixture())
    await mkdir(join(rawVpRoot, 'components'), { recursive: true })
    await writeFile(join(rawVpRoot, 'style.css'), '.raw-vp { color: green; }')
    await writeFile(join(rawVpRoot, 'extra.js'), 'import "./style.css"; export const ok = 1;')
    await writeFile(
      join(rawVpRoot, 'RawConsumer.vue'),
      `<template><div>raw</div></template><script setup>import rawSrc from ${JSON.stringify(`${realViewportPath}?raw`)}; function load() { return import('./extra.js'); } globalThis.__rawLen = rawSrc.length; void load;</script>`,
    )
    await writeFile(join(rawVpRoot, 'main.js'), 'import RawConsumer from "./RawConsumer.vue"; export default RawConsumer;')
    const lazyRawVp = createLazyComponents(join(rawVpRoot, 'components'), { lazyViewportPath: realViewportPath })
    const rawVpBuild = await viteBuild({
      configFile: false,
      root: rawVpRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyRawVp.plugin],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: { input: join(rawVpRoot, 'main.js') },
      },
    })
    const rawVpChunks = (Array.isArray(rawVpBuild) ? rawVpBuild : [rawVpBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(rawVpChunks).not.toContain('__valaxyLazyCssRetryTokens__')
    expect(rawVpChunks).not.toContain('__VALAXY_LAZY_PRELOAD_')

    // Default `cssCodeSplit: false` (Valaxy default) with a styled `<LazyWidget />` does not activate or emit preload patch helpers.
    const noSplitRoot = await realpath(await fixture())
    const noSplitCompDir = join(noSplitRoot, 'components')
    await mkdir(noSplitCompDir, { recursive: true })
    await writeComponent(noSplitCompDir, 'StyledWidget.vue', '<template><div class="styled-w">Styled</div></template><style>.styled-w{color:red}</style>')
    await writeFile(join(noSplitRoot, 'NoSplitConsumer.vue'), '<template><LazyStyledWidget /></template>')
    await writeFile(join(noSplitRoot, 'main.js'), 'import NoSplitConsumer from "./NoSplitConsumer.vue"; export default NoSplitConsumer;')
    const lazyNoSplit = createLazyComponents(noSplitCompDir, { lazyViewportPath: fallbackViewport })
    const componentsNoSplit = Components({ dirs: [noSplitCompDir], dts: false, resolvers: [lazyNoSplit.resolver] })
    lazyNoSplit.bindComponentsPlugin(componentsNoSplit)
    const noSplitBuild = await viteBuild({
      configFile: false,
      root: noSplitRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyNoSplit.plugin, componentsNoSplit],
      build: {
        write: false,
        cssCodeSplit: false,
        rollupOptions: { input: join(noSplitRoot, 'main.js') },
      },
    })
    const noSplitChunks = (Array.isArray(noSplitBuild) ? noSplitBuild : [noSplitBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(noSplitChunks).not.toContain('__valaxyLazyCssRetryTokens__')

    // SHOULD_FIX 3 (Round 18): `cssCodeSplit: true` with only `?inline` CSS imports skips preload helper patching.
    const inlineCssRoot = await realpath(await fixture())
    const inlineCssCompDir = join(inlineCssRoot, 'components')
    await mkdir(inlineCssCompDir, { recursive: true })
    await writeFile(join(inlineCssRoot, 'inline-only.css'), '.inline-only { color: green; }')
    await writeComponent(
      inlineCssCompDir,
      'InlineCssWidget.vue',
      `<script setup>import cssText from '../inline-only.css?inline'\nvoid cssText</script><template><div class="inline-css-w">InlineCss</div></template>`,
    )
    await writeFile(join(inlineCssRoot, 'InlineCssConsumer.vue'), '<template><LazyInlineCssWidget /></template>')
    await writeFile(join(inlineCssRoot, 'main.js'), 'import InlineCssConsumer from "./InlineCssConsumer.vue"; export default InlineCssConsumer;')
    const lazyInlineCss = createLazyComponents(inlineCssCompDir, { lazyViewportPath: fallbackViewport })
    const componentsInlineCss = Components({ dirs: [inlineCssCompDir], dts: false, resolvers: [lazyInlineCss.resolver] })
    lazyInlineCss.bindComponentsPlugin(componentsInlineCss)
    const inlineCssBuild = await viteBuild({
      configFile: false,
      root: inlineCssRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyInlineCss.plugin, componentsInlineCss],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: { input: join(inlineCssRoot, 'main.js') },
      },
    })
    const inlineCssChunks = (Array.isArray(inlineCssBuild) ? inlineCssBuild : [inlineCssBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(inlineCssChunks).not.toContain('__valaxyLazyCssRetryTokens__')

    // SHOULD_FIX 1 (Round 19 / R18 S3): Two-entry build with shared static CSS and CSS-free dynamic import keeps preload unpatched,
    // and only enables the patch for a whitespace-only stylesheet if Vite emits it.
    const twoEntryRoot = await realpath(await fixture())
    const twoEntryCompDir = join(twoEntryRoot, 'components')
    await mkdir(twoEntryCompDir, { recursive: true })
    await writeFile(join(twoEntryRoot, 'shared.css'), '.shared-static { color: blue; }')
    await writeComponent(twoEntryCompDir, 'PlainAsync.vue', '<template><div class="plain-async">Plain</div></template>')
    await writeFile(join(twoEntryRoot, 'entryA.js'), 'import "./shared.css"; import { h } from "vue"; import LazyPlainAsync from "virtual:valaxy-lazy-component/PlainAsync"; export default () => h(LazyPlainAsync);')
    await writeFile(join(twoEntryRoot, 'entryB.js'), 'import "./shared.css"; export const b = 2;')
    const lazyTwoEntry = createLazyComponents(twoEntryCompDir, { lazyViewportPath: fallbackViewport })
    const componentsTwoEntry = Components({ dirs: [twoEntryCompDir], dts: false, resolvers: [lazyTwoEntry.resolver] })
    lazyTwoEntry.bindComponentsPlugin(componentsTwoEntry)
    const twoEntryBuild = await viteBuild({
      configFile: false,
      root: twoEntryRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyTwoEntry.plugin, componentsTwoEntry],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: { input: { a: join(twoEntryRoot, 'entryA.js'), b: join(twoEntryRoot, 'entryB.js') } },
      },
    })
    const twoEntryChunks = (Array.isArray(twoEntryBuild) ? twoEntryBuild : [twoEntryBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(twoEntryChunks).not.toContain('__valaxyLazyCssRetryTokens__')

    const oneByteCssRoot = await realpath(await fixture())
    const oneByteCssCompDir = join(oneByteCssRoot, 'components')
    await mkdir(oneByteCssCompDir, { recursive: true })
    await writeFile(join(oneByteCssRoot, 'tiny.css'), '\n')
    await writeComponent(oneByteCssCompDir, 'OneByteAsync.vue', '<script setup>import "../tiny.css"</script><template><div>1B</div></template>')
    await writeFile(join(oneByteCssRoot, 'OneByteConsumer.vue'), '<template><LazyOneByteAsync /></template>')
    await writeFile(join(oneByteCssRoot, 'main.js'), 'import OneByteConsumer from "./OneByteConsumer.vue"; export default OneByteConsumer;')
    const lazyOneByteCss = createLazyComponents(oneByteCssCompDir, { lazyViewportPath: fallbackViewport })
    const componentsOneByteCss = Components({ dirs: [oneByteCssCompDir], dts: false, resolvers: [lazyOneByteCss.resolver] })
    lazyOneByteCss.bindComponentsPlugin(componentsOneByteCss)
    const oneByteBuild = await viteBuild({
      configFile: false,
      root: oneByteCssRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyOneByteCss.plugin, componentsOneByteCss],
      build: {
        write: false,
        cssCodeSplit: true,
        cssMinify: false,
        rollupOptions: { input: join(oneByteCssRoot, 'main.js') },
      },
    })
    const oneByteOutputs = (Array.isArray(oneByteBuild) ? oneByteBuild : [oneByteBuild])
      .flatMap(o => 'output' in o ? o.output : [])
    const oneByteChunks = oneByteOutputs
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    const emitsCss = oneByteOutputs.some(item => item.type === 'asset' && item.fileName.endsWith('.css'))
    expect(oneByteChunks.includes('__valaxyLazyCssRetryTokens__')).toBe(emitsCss)

    // SHOULD_FIX 1 (Round 20 / R19 S1): Widget sharing a styled module with its importer AND an initially empty CSS
    // populated by PostCSS/custom transform both still emit CSS preload recovery when Vite emits CSS in `__vite__mapDeps`.
    const sharedStyledRoot = await realpath(await fixture())
    const sharedStyledCompDir = join(sharedStyledRoot, 'components')
    await mkdir(sharedStyledCompDir, { recursive: true })
    await writeFile(join(sharedStyledRoot, 'shared-box.css'), '.shared-box { color: purple; }')
    await writeFile(join(sharedStyledRoot, 'helper-box.js'), 'import "./shared-box.css"; export const box = 1;')
    await writeComponent(sharedStyledCompDir, 'SharedBoxWidget.vue', '<script setup>import { box } from "../helper-box.js"\nvoid box</script><template><div>SharedBox</div></template>')
    await writeFile(join(sharedStyledRoot, 'SharedBoxConsumer.vue'), '<script setup>import { box } from "./helper-box.js"\nvoid box</script><template><LazySharedBoxWidget /></template>')
    await writeFile(join(sharedStyledRoot, 'entryA.js'), 'import SharedBoxConsumer from "./SharedBoxConsumer.vue"; export default SharedBoxConsumer;')
    await writeFile(join(sharedStyledRoot, 'entryB.js'), 'export const b = 1;')
    const lazySharedStyled = createLazyComponents(sharedStyledCompDir, { lazyViewportPath: fallbackViewport })
    const componentsSharedStyled = Components({ dirs: [sharedStyledCompDir], dts: false, resolvers: [lazySharedStyled.resolver] })
    lazySharedStyled.bindComponentsPlugin(componentsSharedStyled)
    const sharedStyledBuild = await viteBuild({
      configFile: false,
      root: sharedStyledRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazySharedStyled.plugin, componentsSharedStyled],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: {
          input: { a: join(sharedStyledRoot, 'entryA.js'), b: join(sharedStyledRoot, 'entryB.js') },
          output: {
            manualChunks(id) {
              if (id.includes('helper-box.js') || id.includes('shared-box.css'))
                return 'shared-box-chunk'
            },
          },
        },
      },
    })
    const sharedStyledChunks = (Array.isArray(sharedStyledBuild) ? sharedStyledBuild : [sharedStyledBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    if (/\.css["'`]/.test(sharedStyledChunks))
      expect(sharedStyledChunks).toContain('__valaxyLazyCssRetryTokens__')

    const postcssPopulatedRoot = await realpath(await fixture())
    const postcssPopulatedCompDir = join(postcssPopulatedRoot, 'components')
    await mkdir(postcssPopulatedCompDir, { recursive: true })
    await writeFile(join(postcssPopulatedRoot, 'empty-start.css'), '')
    await writeComponent(postcssPopulatedCompDir, 'PostcssWidget.vue', '<script setup>import "../empty-start.css"</script><template><div>Postcss</div></template>')
    await writeFile(join(postcssPopulatedRoot, 'PostcssConsumer.vue'), '<template><LazyPostcssWidget /></template>')
    await writeFile(join(postcssPopulatedRoot, 'main.js'), 'import PostcssConsumer from "./PostcssConsumer.vue"; export default PostcssConsumer;')
    const lazyPostcss = createLazyComponents(postcssPopulatedCompDir, { lazyViewportPath: fallbackViewport })
    const componentsPostcss = Components({ dirs: [postcssPopulatedCompDir], dts: false, resolvers: [lazyPostcss.resolver] })
    lazyPostcss.bindComponentsPlugin(componentsPostcss)
    const populateEmptyCssPlugin = {
      name: 'populate-empty-css',
      transform(code: string, id: string) {
        if (id.endsWith('empty-start.css') && code === '')
          return { code: '.postcss-populated { color: teal; }', map: null }
      },
    }
    const postcssBuild = await viteBuild({
      configFile: false,
      root: postcssPopulatedRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [populateEmptyCssPlugin, vue(), lazyPostcss.plugin, componentsPostcss],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: { input: join(postcssPopulatedRoot, 'main.js') },
      },
    })
    const postcssChunks = (Array.isArray(postcssBuild) ? postcssBuild : [postcssBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(postcssChunks).toContain('__valaxyLazyCssRetryTokens__')

    // Round 21 S1 + deterministic hashes & source maps:
    // (a) `assetsDir: '[media]'` still enables CSS preload recovery;
    const bracketAssetsRoot = await realpath(await fixture())
    const bracketCompDir = join(bracketAssetsRoot, 'components')
    await mkdir(bracketCompDir, { recursive: true })
    await writeFile(join(bracketAssetsRoot, 'bracket.css'), '.bracket-widget { color: navy; }')
    await writeComponent(bracketCompDir, 'BracketWidget.vue', '<script setup>import "../bracket.css"</script><template><div>BracketWidget</div></template>')
    await writeFile(join(bracketAssetsRoot, 'BracketConsumer.vue'), '<template><LazyBracketWidget /></template>')
    await writeFile(join(bracketAssetsRoot, 'main.js'), 'import BracketConsumer from "./BracketConsumer.vue"; export default BracketConsumer;')
    const lazyBracket = createLazyComponents(bracketCompDir, { lazyViewportPath: fallbackViewport })
    const componentsBracket = Components({ dirs: [bracketCompDir], dts: false, resolvers: [lazyBracket.resolver] })
    lazyBracket.bindComponentsPlugin(componentsBracket)
    const bracketBuild = await viteBuild({
      configFile: false,
      root: bracketAssetsRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyBracket.plugin, componentsBracket],
      build: {
        write: false,
        assetsDir: '[media]',
        cssCodeSplit: true,
        rollupOptions: { input: join(bracketAssetsRoot, 'main.js') },
      },
    })
    const bracketChunks = (Array.isArray(bracketBuild) ? bracketBuild : [bracketBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(bracketChunks).toContain('__valaxyLazyCssRetryTokens__')

    // (b) JS-only build containing `m.f=["sample.css"]` in a string literal does NOT ship CSS preload recovery;
    //     two identical builds emit deterministic filenames/bytes, and source maps remain valid after rewriting.
    const jsLiteralRoot = await realpath(await fixture())
    const jsLiteralCompDir = join(jsLiteralRoot, 'components')
    await mkdir(jsLiteralCompDir, { recursive: true })
    await writeComponent(jsLiteralCompDir, 'PureWidget.vue', '<template><div>PureWidget</div></template>')
    await writeFile(join(jsLiteralRoot, 'PureConsumer.vue'), '<template><LazyPureWidget /></template>')
    const mainJsPath = join(jsLiteralRoot, 'main.js')
    await writeFile(mainJsPath, [
      'import PureConsumer from "./PureConsumer.vue";',
      'export const docExample = \'m.f=["sample.css"]\';',
      'export function runCheck() { return docExample + ":" + typeof PureConsumer; }',
    ].join('\n'))
    const buildJsOnly = async () => {
      const lazyPure = createLazyComponents(jsLiteralCompDir, { lazyViewportPath: fallbackViewport })
      const compPure = Components({ dirs: [jsLiteralCompDir], dts: false, resolvers: [lazyPure.resolver] })
      lazyPure.bindComponentsPlugin(compPure)
      const res = await viteBuild({
        configFile: false,
        root: jsLiteralRoot,
        logLevel: 'silent',
        resolve: { alias: { vue: vueEntry } },
        plugins: [vue(), lazyPure.plugin, compPure],
        build: {
          write: false,
          sourcemap: true,
          cssCodeSplit: true,
          rollupOptions: {
            input: mainJsPath,
            preserveEntrySignatures: 'allow-extension',
          },
        },
      })
      return (Array.isArray(res) ? res : [res]).flatMap(o => 'output' in o ? o.output : [])
    }
    const outputs1 = await buildJsOnly()
    const outputs2 = await buildJsOnly()
    const entry1 = outputs1.find(item => item.type === 'chunk' && item.isEntry) as Extract<typeof outputs1[number], { type: 'chunk' }>
    const entry2 = outputs2.find(item => item.type === 'chunk' && item.isEntry) as Extract<typeof outputs2[number], { type: 'chunk' }>
    const allChunks1 = outputs1.map(item => item.type === 'chunk' ? item.code : '').join('\n')
    expect(allChunks1).not.toContain('__valaxyLazyCssRetryTokens__')
    expect(entry1.fileName).toBe(entry2.fileName)
    expect(entry1.code).toBe(entry2.code)
    expect(entry1.map).toBeTruthy()
    expect(entry1.map!.sources.some(src => src?.endsWith('main.js'))).toBe(true)
    const runCheckLineIdx = entry1.code.split('\n').findIndex(line => line.includes('docExample'))
    expect(runCheckLineIdx).toBeGreaterThanOrEqual(0)
    const mappingLines = entry1.map!.mappings.split(';')
    expect(mappingLines[runCheckLineIdx]?.length ?? 0).toBeGreaterThan(0)

    // Round 22: (a) Relative `base: './'` builds with dynamic CSS enable recovery AND change the preload chunk hash vs JS-only builds;
    // (b) Static-CSS builds containing `window.catalog.f = ["assets/site.css"]` stay JS-only;
    // (c) `output.sourcemapFileNames` updates the custom emitted map asset accurately.
    const staticCssRoot = await realpath(await fixture())
    const staticCssCompDir = join(staticCssRoot, 'components')
    await mkdir(staticCssCompDir, { recursive: true })
    await writeFile(join(staticCssRoot, 'site.css'), '.site-header { color: black; }')
    await writeComponent(staticCssCompDir, 'NoCssWidget.vue', '<template><div>NoCss</div></template>')
    await writeFile(join(staticCssRoot, 'StaticConsumer.vue'), '<template><LazyNoCssWidget /></template>')
    await writeFile(join(staticCssRoot, 'main.js'), [
      'import "./site.css";',
      'import StaticConsumer from "./StaticConsumer.vue";',
      'globalThis.catalog = { f: ["assets/site.css"] };',
      'export const appComponent = StaticConsumer;',
      'export function pingStatic() { return typeof StaticConsumer; }',
    ].join('\n'))

    const lazyStaticCss = createLazyComponents(staticCssCompDir, { lazyViewportPath: fallbackViewport })
    const compStaticCss = Components({ dirs: [staticCssCompDir], dts: false, resolvers: [lazyStaticCss.resolver] })
    lazyStaticCss.bindComponentsPlugin(compStaticCss)
    const staticCssRes = await viteBuild({
      configFile: false,
      root: staticCssRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyStaticCss.plugin, compStaticCss],
      build: {
        write: false,
        sourcemap: true,
        cssCodeSplit: true,
        rollupOptions: {
          input: join(staticCssRoot, 'main.js'),
          preserveEntrySignatures: 'allow-extension',
        },
      },
    })
    const staticOutputs = (Array.isArray(staticCssRes) ? staticCssRes : [staticCssRes]).flatMap(o => 'output' in o ? o.output : [])
    const staticChunks = staticOutputs.filter((item): item is Extract<typeof staticOutputs[number], { type: 'chunk' }> => item.type === 'chunk')
    const staticMainChunk = staticChunks.find(c => c.isEntry)
    expect(staticMainChunk).toBeTruthy()
    expect(staticChunks.map(c => c.code).join('\n')).not.toContain('__valaxyLazyCssRetryTokens__')

    const isAssetItem = (item: typeof staticOutputs[number]): item is Extract<typeof staticOutputs[number], { type: 'asset' }> => item.type === 'asset'
    const defaultMapAsset = staticOutputs.find((item): item is Extract<typeof staticOutputs[number], { type: 'asset' }> => isAssetItem(item) && item.fileName === (staticMainChunk!.sourcemapFileName ?? ''))
    expect(defaultMapAsset).toBeTruthy()
    const parsedDefaultMap = JSON.parse(typeof defaultMapAsset!.source === 'string' ? defaultMapAsset!.source : new TextDecoder().decode(defaultMapAsset!.source)) as { mappings?: string, sources?: string[], names?: string[] }
    const catalogLineIdx = staticMainChunk!.code.split('\n').findIndex(line => line.includes('globalThis.catalog'))
    expect(catalogLineIdx).toBeGreaterThanOrEqual(0)
    const catalogExprIdx = staticMainChunk!.code.split('\n')[catalogLineIdx].indexOf('globalThis.catalog')
    expect(catalogExprIdx).toBeGreaterThanOrEqual(0)
    const catalogCol = catalogExprIdx + 'globalThis.'.length
    const mainSourceIdx = (parsedDefaultMap.sources ?? []).findIndex(s => s.endsWith('main.js'))
    expect(mainSourceIdx).toBeGreaterThanOrEqual(0)
    const vlqChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const vlqState = [0, 0, 0, 0, 0]
    let effectiveMapping: { srcIdx: number, origLine: number, origCol: number } | null = null
    const allLines = (parsedDefaultMap.mappings ?? '').split(';')
    for (let l = 0; l <= catalogLineIdx && l < allLines.length; l += 1) {
      let genCol = 0
      const segs = allLines[l] ? allLines[l].split(',') : []
      for (const seg of segs) {
        if (!seg)
          continue
        const vals: number[] = []
        let pos = 0
        while (pos < seg.length) {
          let res = 0
          let shift = 0
          let cont = true
          while (cont && pos < seg.length) {
            const d = vlqChars.indexOf(seg[pos++])
            cont = (d & 32) !== 0
            res += (d & 31) << shift
            shift += 5
          }
          vals.push((res & 1) ? -(res >> 1) : (res >> 1))
        }
        genCol += vals[0]
        if (vals.length >= 4) {
          vlqState[1] += vals[1]
          vlqState[2] += vals[2]
          vlqState[3] += vals[3]
          if (vals.length >= 5)
            vlqState[4] += vals[4]
        }
        if (l === catalogLineIdx && genCol <= catalogCol) {
          effectiveMapping = vals.length >= 4
            ? { srcIdx: vlqState[1], origLine: vlqState[2], origCol: vlqState[3] }
            : null
        }
      }
    }
    expect(effectiveMapping).toEqual({
      srcIdx: mainSourceIdx,
      origLine: 2,
      origCol: 'globalThis.'.length,
    })

    // Custom `sourcemapFileNames` keeps emitted map filenames intact alongside lazy preload finalization.
    const customMapRes = await viteBuild({
      configFile: false,
      root: staticCssRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyStaticCss.plugin, compStaticCss],
      build: {
        write: false,
        sourcemap: true,
        cssCodeSplit: true,
        rollupOptions: {
          input: join(staticCssRoot, 'main.js'),
          preserveEntrySignatures: 'allow-extension',
          output: {
            sourcemapFileNames: 'maps/[name]-[hash].mapping',
          },
        },
      },
    })
    const customMapOutputs = (Array.isArray(customMapRes) ? customMapRes : [customMapRes]).flatMap(o => 'output' in o ? o.output : [])
    const customMainChunk = customMapOutputs.find((item): item is Extract<typeof customMapOutputs[number], { type: 'chunk' }> => item.type === 'chunk' && item.isEntry)
    expect(customMainChunk?.sourcemapFileName).toMatch(/^maps\/main-[\w-]+\.mapping$/)
    const customMapAsset = customMapOutputs.find(item => item.type === 'asset' && item.fileName === customMainChunk!.sourcemapFileName) as Extract<typeof customMapOutputs[number], { type: 'asset' }> | undefined
    expect(customMapAsset).toBeTruthy()
    const parsedCustomMap = JSON.parse(typeof customMapAsset!.source === 'string' ? customMapAsset!.source : new TextDecoder().decode(customMapAsset!.source)) as { sources?: string[] }
    expect((parsedCustomMap.sources ?? []).some(s => s.endsWith('main.js'))).toBe(true)

    const preloadSplitRes = await viteBuild({
      configFile: false,
      root: staticCssRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyStaticCss.plugin, compStaticCss],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: {
          input: join(staticCssRoot, 'main.js'),
          output: {
            manualChunks(id) {
              if (id.includes('vite/preload-helper'))
                return 'preload'
            },
          },
        },
      },
    })
    const preloadSplitChunks = (Array.isArray(preloadSplitRes) ? preloadSplitRes : [preloadSplitRes])
      .flatMap(o => 'output' in o ? o.output : [])
      .filter((item): item is Extract<typeof staticOutputs[number], { type: 'chunk' }> => item.type === 'chunk')
    const staticPreloadChunk = preloadSplitChunks.find(c => c.fileName.includes('preload'))
    expect(staticPreloadChunk).toBeTruthy()

    const relCssRoot = await realpath(await fixture())
    const relCssCompDir = join(relCssRoot, 'components')
    await mkdir(relCssCompDir, { recursive: true })
    await writeFile(join(relCssRoot, 'rel.css'), '.rel-widget { color: teal; }')
    await writeComponent(relCssCompDir, 'RelWidget.vue', '<script setup>import "../rel.css"</script><template><div>RelWidget</div></template>')
    await writeFile(join(relCssRoot, 'RelConsumer.vue'), '<template><LazyRelWidget /></template>')
    await writeFile(join(relCssRoot, 'main.js'), 'import RelConsumer from "./RelConsumer.vue"; export default RelConsumer;')
    const lazyRelCss = createLazyComponents(relCssCompDir, { lazyViewportPath: fallbackViewport })
    const compRelCss = Components({ dirs: [relCssCompDir], dts: false, resolvers: [lazyRelCss.resolver] })
    lazyRelCss.bindComponentsPlugin(compRelCss)
    // Fixed-base control at default `'/'`: CSS-bearing build emits a different preload chunk hash than JS-only `staticCssRoot`.
    const fixedBaseCssRes = await viteBuild({
      configFile: false,
      root: relCssRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyRelCss.plugin, compRelCss],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: {
          input: join(relCssRoot, 'main.js'),
          output: {
            manualChunks(id) {
              if (id.includes('vite/preload-helper'))
                return 'preload'
            },
          },
        },
      },
    })
    const fixedBaseChunks = (Array.isArray(fixedBaseCssRes) ? fixedBaseCssRes : [fixedBaseCssRes])
      .flatMap(o => 'output' in o ? o.output : [])
      .filter((item): item is Extract<typeof staticOutputs[number], { type: 'chunk' }> => item.type === 'chunk')
    const fixedBasePreloadChunk = fixedBaseChunks.find(c => c.fileName.includes('preload'))
    expect(fixedBasePreloadChunk).toBeTruthy()
    expect(fixedBaseChunks.map(c => c.code).join('\n')).toContain('__valaxyLazyCssRetryTokens__')
    expect(fixedBasePreloadChunk!.fileName).not.toBe(staticPreloadChunk!.fileName)

    const relCssRes = await viteBuild({
      configFile: false,
      root: relCssRoot,
      base: './',
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyRelCss.plugin, compRelCss],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: {
          input: join(relCssRoot, 'main.js'),
          output: {
            manualChunks(id) {
              if (id.includes('vite/preload-helper'))
                return 'preload'
            },
          },
        },
      },
    })
    const relOutputs = (Array.isArray(relCssRes) ? relCssRes : [relCssRes]).flatMap(o => 'output' in o ? o.output : [])
    const relChunks = relOutputs.filter((item): item is Extract<typeof relOutputs[number], { type: 'chunk' }> => item.type === 'chunk')
    const relPreloadChunk = relChunks.find(c => c.fileName.includes('preload'))
    expect(relPreloadChunk).toBeTruthy()
    expect(relChunks.map(c => c.code).join('\n')).toContain('__valaxyLazyCssRetryTokens__')

    // R23 #8: Multi-entry where entry A dynamically imports entry B (with CSS populated by a plugin registered AFTER lazy.plugin).
    const multiEntryLateRoot = await realpath(await fixture())
    const multiEntryLateCompDir = join(multiEntryLateRoot, 'components')
    await mkdir(multiEntryLateCompDir, { recursive: true })
    await writeFile(join(multiEntryLateRoot, 'late-entry.css'), '')
    await writeComponent(multiEntryLateCompDir, 'DynTarget.vue', '<template><div>Dyn</div></template>')
    await writeFile(join(multiEntryLateRoot, 'entryA.js'), 'export { default as DynTarget } from "virtual:valaxy-lazy-component/DynTarget"; export const loadEntryB = () => import("./entryB.js");')
    await writeFile(join(multiEntryLateRoot, 'entryB.js'), 'import "./late-entry.css"; export const b = 1;')
    const lazyLateEntry = createLazyComponents(multiEntryLateCompDir, { lazyViewportPath: fallbackViewport })
    const compLateEntry = Components({ dirs: [multiEntryLateCompDir], dts: false, resolvers: [lazyLateEntry.resolver] })
    lazyLateEntry.bindComponentsPlugin(compLateEntry)
    const latePopulatorAfter = {
      name: 'populate-late-css-after',
      transform(code: string, id: string) {
        if (id.endsWith('late-entry.css') && code === '')
          return { code: '.late-after { color: crimson; }', map: null }
      },
    }
    const multiEntryLateBuild = await viteBuild({
      configFile: false,
      root: multiEntryLateRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyLateEntry.plugin, compLateEntry, latePopulatorAfter],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: {
          preserveEntrySignatures: 'allow-extension',
          input: { a: join(multiEntryLateRoot, 'entryA.js'), b: join(multiEntryLateRoot, 'entryB.js') },
        },
      },
    })
    const multiEntryLateCode = (Array.isArray(multiEntryLateBuild) ? multiEntryLateBuild : [multiEntryLateBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(multiEntryLateCode).toContain('__valaxyLazyCssRetryTokens__')

    // R24 #7: Late post-order renderChunk importedCss added after lazy.plugin still activates __valaxyLazyCssRetryTokens__.
    const lateRenderRoot = await realpath(await fixture())
    const lateRenderCompDir = join(lateRenderRoot, 'components')
    await mkdir(lateRenderCompDir, { recursive: true })
    await writeComponent(lateRenderCompDir, 'DynLatePost.vue', '<template><div>DynLatePost</div></template>')
    await writeFile(join(lateRenderRoot, 'entryA.js'), 'export { default as DynLatePost } from "virtual:valaxy-lazy-component/DynLatePost"; export const loadEntryB = () => import("./entryB.js");')
    await writeFile(join(lateRenderRoot, 'entryB.js'), 'export const b = 2;')
    const lazyLateRender = createLazyComponents(lateRenderCompDir, { lazyViewportPath: fallbackViewport })
    const compLateRender = Components({ dirs: [lateRenderCompDir], dts: false, resolvers: [lazyLateRender.resolver] })
    lazyLateRender.bindComponentsPlugin(compLateRender)
    const lateRenderPostPlugin = {
      name: 'inject-late-render-chunk-css',
      enforce: 'post' as const,
      renderChunk: {
        order: 'post' as const,
        handler(_code: string, chunk: { name?: string, viteMetadata?: { importedCss: Set<string> } }) {
          if (chunk.name === 'b')
            chunk.viteMetadata?.importedCss.add('assets/late-post-injected.css')
          return null
        },
      },
    }
    const lateRenderBuild = await viteBuild({
      configFile: false,
      root: lateRenderRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyLateRender.plugin, compLateRender, lateRenderPostPlugin],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: {
          preserveEntrySignatures: 'allow-extension',
          input: { a: join(lateRenderRoot, 'entryA.js'), b: join(lateRenderRoot, 'entryB.js') },
        },
      },
    })
    const lateRenderCode = (Array.isArray(lateRenderBuild) ? lateRenderBuild : [lateRenderBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(lateRenderCode).toContain('__valaxyLazyCssRetryTokens__')

    // R25 #4: Async post-order renderChunk importedCss added on chunk B after chunk A finishes still activates __valaxyLazyCssRetryTokens__.
    const lazyAsyncLateRender = createLazyComponents(lateRenderCompDir, { lazyViewportPath: fallbackViewport })
    const compAsyncLateRender = Components({ dirs: [lateRenderCompDir], dts: false, resolvers: [lazyAsyncLateRender.resolver] })
    lazyAsyncLateRender.bindComponentsPlugin(compAsyncLateRender)
    const asyncLateRenderPostPlugin = {
      name: 'inject-async-late-render-chunk-css',
      enforce: 'post' as const,
      renderChunk: {
        order: 'post' as const,
        async handler(_code: string, chunk: { name?: string, viteMetadata?: { importedCss: Set<string> } }) {
          if (chunk.name === 'b') {
            await new Promise(resolve => setTimeout(resolve, 25))
            chunk.viteMetadata?.importedCss.add('assets/async-late-injected.css')
          }
          return null
        },
      },
    }
    const asyncLateRenderBuild = await viteBuild({
      configFile: false,
      root: lateRenderRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyAsyncLateRender.plugin, compAsyncLateRender, asyncLateRenderPostPlugin],
      build: {
        write: false,
        cssCodeSplit: true,
        rollupOptions: {
          preserveEntrySignatures: 'allow-extension',
          input: { a: join(lateRenderRoot, 'entryA.js'), b: join(lateRenderRoot, 'entryB.js') },
        },
      },
    })
    const asyncLateRenderCode = (Array.isArray(asyncLateRenderBuild) ? asyncLateRenderBuild : [asyncLateRenderBuild])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(asyncLateRenderCode).toContain('__valaxyLazyCssRetryTokens__')

    // R26 #4: Concurrent builds sharing one lazyComponents plugin instance isolate output barriers without deadlocking.
    const lazyConcurrentEnv = createLazyComponents(lateRenderCompDir, { lazyViewportPath: fallbackViewport })
    const compConcurrent = Components({ dirs: [lateRenderCompDir], dts: false, resolvers: [lazyConcurrentEnv.resolver] })
    lazyConcurrentEnv.bindComponentsPlugin(compConcurrent)
    let releaseEnv1B!: () => void
    const env1BGate = new Promise<void>((resolve) => {
      releaseEnv1B = resolve
    })
    let notifyEnv1Wait!: () => void
    const env1Waiting = new Promise<void>((resolve) => {
      notifyEnv1Wait = resolve
    })
    const [concBuild1, concBuild2] = await Promise.all([
      viteBuild({
        configFile: false,
        root: lateRenderRoot,
        logLevel: 'silent',
        resolve: { alias: { vue: vueEntry } },
        plugins: [
          vue(),
          lazyConcurrentEnv.plugin,
          compConcurrent,
          {
            name: 'env1-async-css',
            enforce: 'post' as const,
            renderChunk: {
              order: 'post' as const,
              async handler(_code: string, chunk: { name?: string, viteMetadata?: { importedCss: Set<string> } }) {
                if (chunk.name === 'b') {
                  notifyEnv1Wait()
                  await env1BGate
                  chunk.viteMetadata?.importedCss.add('assets/concurrent-env1.css')
                }
                return null
              },
            },
          },
        ],
        build: {
          write: false,
          cssCodeSplit: true,
          rollupOptions: {
            preserveEntrySignatures: 'allow-extension',
            input: { a: join(lateRenderRoot, 'entryA.js'), b: join(lateRenderRoot, 'entryB.js') },
          },
        },
      }),
      (async () => {
        await env1Waiting
        const res = await viteBuild({
          configFile: false,
          root: lateRenderRoot,
          logLevel: 'silent',
          resolve: { alias: { vue: vueEntry } },
          plugins: [vue(), lazyConcurrentEnv.plugin, compConcurrent],
          build: {
            write: false,
            cssCodeSplit: true,
            rollupOptions: {
              preserveEntrySignatures: 'allow-extension',
              input: { a: join(lateRenderRoot, 'entryA.js'), b: join(lateRenderRoot, 'entryB.js') },
            },
          },
        })
        releaseEnv1B()
        return res
      })(),
    ])
    const concBuild1Code = (Array.isArray(concBuild1) ? concBuild1 : [concBuild1])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    const concBuild2Code = (Array.isArray(concBuild2) ? concBuild2 : [concBuild2])
      .flatMap(o => 'output' in o ? o.output : [])
      .map(item => item.type === 'chunk' ? item.code : '')
      .join('\n')
    expect(concBuild1Code).toContain('__valaxyLazyCssRetryTokens__')
    expect(concBuild2Code.length).toBeGreaterThan(0)

    // R24 #6 + R25 #6: dtsTsx + readonly surviving declarations & escaped non-identifier quoted keys emit parseable TS globals.
    const tsxRoot = await realpath(await fixture())
    const tsxCompDir = join(tsxRoot, 'components')
    await mkdir(tsxCompDir, { recursive: true })
    await writeComponent(tsxCompDir, 'KeepTsx.vue', '<template><div>KeepTsx</div></template>')
    await writeFile(join(tsxRoot, 'TsxConsumer.vue'), '<template><LazyKeepTsx /></template>')
    const tsxDtsPath = join(tsxRoot, 'components.d.ts')
    await writeFile(tsxDtsPath, [
      'export {}',
      'declare module \'vue\' {',
      '  export interface GlobalComponents {',
      '    readonly Manual: typeof import(\'/virtual/manual.vue\')[\'default\']',
      '    readonly "My Chart": typeof import(\'/virtual/my-chart.vue\')[\'default\']',
      '    readonly "Other\\x20Chart": typeof import(\'/virtual/other-x20-chart.vue\')[\'default\']',
      '    readonly "My\\u0020Tab": typeof import(\'/virtual/my-u20-tab.vue\')[\'default\']',
      '  }',
      '}',
    ].join('\n'))
    const lazyTsx = createLazyComponents(tsxCompDir, { lazyViewportPath: fallbackViewport })
    const compTsx = Components({ dirs: [tsxCompDir], dts: tsxDtsPath, dtsTsx: true, resolvers: [lazyTsx.resolver] })
    lazyTsx.bindComponentsPlugin(compTsx)
    const serverTsx = await createServer({
      configFile: false,
      root: tsxRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyTsx.plugin, compTsx],
      server: { watch: null },
    })
    servers.push(serverTsx)
    await serverTsx.transformRequest('/TsxConsumer.vue')
    await vi.waitFor(async () => {
      const dtsText = await readFile(tsxDtsPath, 'utf-8')
      expect(dtsText).toContain('readonly Manual:')
      expect(dtsText).toContain('"My Chart":')
      expect(dtsText).toContain('"Other\\x20Chart":')
      expect(dtsText).toContain('"My\\u0020Tab":')
      expect(dtsText).toContain('const Manual:')
      expect(dtsText).not.toContain('const readonly Manual:')
      expect(dtsText).not.toContain('const \'My Chart\':')
      expect(dtsText).not.toContain('const "My Chart":')
      expect(dtsText).not.toContain('const Otherx20Chart:')
      expect(dtsText).not.toContain('const Myu0020Tab:')
      const tsSource = ts.createSourceFile('components.d.ts', dtsText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
      const parseDiagnostics = (tsSource as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []
      expect(parseDiagnostics).toHaveLength(0)
    }, { timeout: 2000 })

    // SHOULD_FIX 5 (Round 16 & Round 17): Watchers subscribe to static roots of external component globs
    // (including parenthesized alternations) so adding the first external component triggers HMR without restarting.
    const extBase = await realpath(await fixture())
    const extAppRoot = join(extBase, 'app')
    const extLocalCompDir = join(extAppRoot, 'components')
    const extSiblingDir = join(extBase, 'external-widgets')
    const extAltRoot = join(extBase, 'alt-widgets')
    const extAltGroupDir = join(extAltRoot, 'alpha')
    await mkdir(extLocalCompDir, { recursive: true })
    await mkdir(extSiblingDir, { recursive: true })
    await mkdir(extAltGroupDir, { recursive: true })
    const watchedAdds: string[] = []
    const lazyExt = createLazyComponents(extLocalCompDir, { lazyViewportPath: fallbackViewport })
    const componentsExt = Components({
      dirs: [extLocalCompDir],
      globs: ['components/**/*.vue', '../external-widgets/**/*.vue', '../alt-widgets/(alpha|beta)/*.vue'],
      dts: false,
      resolvers: [lazyExt.resolver],
    })
    lazyExt.bindComponentsPlugin(componentsExt)
    const extServer = await createServer({
      configFile: false,
      root: extAppRoot,
      resolve: { alias: { vue: vueEntry } },
      plugins: [
        {
          name: 'spy-watcher-add',
          configureServer(s) {
            const origAdd = s.watcher.add.bind(s.watcher)
            s.watcher.add = ((paths: string | readonly string[]) => {
              const list = Array.isArray(paths) ? paths : [paths]
              watchedAdds.push(...list.map(String))
              return origAdd(paths)
            }) as typeof s.watcher.add
          },
        },
        vue(),
        lazyExt.plugin,
        componentsExt,
      ],
      server: { watch: { ignoreInitial: true } },
    })
    servers.push(extServer)
    expect(watchedAdds.includes(extSiblingDir)).toBe(true)
    expect(watchedAdds.includes(extAltRoot)).toBe(true)
    expect(watchedAdds.some(p => p.includes('(alpha|beta)'))).toBe(false)
    await vi.waitFor(() => {
      const watchedKeys = new Set(Object.keys(extServer.watcher.getWatched()).map(key => key.replace(/\\/g, '/')))
      expect(watchedKeys.has(extSiblingDir.replace(/\\/g, '/'))).toBe(true)
      expect(watchedKeys.has(extAltGroupDir.replace(/\\/g, '/'))).toBe(true)
    }, { timeout: 5000 })
    await new Promise(resolve => setTimeout(resolve, 150))

    const firstExtWidget = await writeComponent(extSiblingDir, 'FirstExternalWidget.vue', '<template><div class="ext-widget" /></template>')
    const altExtWidget = await writeComponent(extAltGroupDir, 'AltGroupWidget.vue', '<template><div class="alt-widget" /></template>')
    await vi.waitFor(() => {
      expect(lazyExt.resolver.resolve('LazyFirstExternalWidget')).toEqual({
        from: `${LAZY_COMPONENT_VIRTUAL_PREFIX}FirstExternalWidget`,
      })
      expect(lazyExt.resolver.resolve('LazyAltGroupWidget')).toEqual({
        from: `${LAZY_COMPONENT_VIRTUAL_PREFIX}AltGroupWidget`,
      })
    }, { timeout: 5000 })
    void firstExtWidget
    void altExtWidget

    // MUST_FIX 5 (Round 17): Honor `components.excludeNames` for generated `<Lazy*>` wrappers.
    const excludeLazy = createLazyComponents(extLocalCompDir, { lazyViewportPath: fallbackViewport })
    const excludeComponents = Components({
      dirs: [extLocalCompDir],
      dts: false,
      excludeNames: /^Lazy/,
      resolvers: [excludeLazy.resolver],
    })
    excludeLazy.bindComponentsPlugin(excludeComponents)
    await writeComponent(extLocalCompDir, 'ExcludedCard.vue', '<template><div /></template>')
    excludeLazy.resolver.resolve('LazyExcludedCard')
    expect(excludeLazy.resolver.resolve('LazyExcludedCard')).toBeUndefined()

    // MUST_FIX 3 (Round 18): String-regex arrays in `excludeNames` are also honored consistently.
    const excludeArrayLazy = createLazyComponents(extLocalCompDir, { lazyViewportPath: fallbackViewport })
    const excludeArrayComponents = Components({
      dirs: [extLocalCompDir],
      dts: false,
      excludeNames: ['^Lazy'],
      resolvers: [excludeArrayLazy.resolver],
    })
    excludeArrayLazy.bindComponentsPlugin(excludeArrayComponents)
    expect(excludeArrayLazy.resolver.resolve('LazyExcludedCard')).toBeUndefined()

    // MUST_FIX 1 (Round 16) & MUST_FIX 2 (Round 17): Shared production chunks emit `.then(...)` export selectors;
    // executing the real built `ValaxyLazyViewport.vue` production chunks recovers and renders BOTH WidgetA & WidgetB after retry.
    const sharedRoot = await realpath(await fixture())
    const sharedCompDir = join(sharedRoot, 'components')
    await mkdir(sharedCompDir, { recursive: true })
    await writeComponent(sharedCompDir, 'WidgetA.vue', '<template><div class="shared-widget-a">WidgetA</div></template>')
    await writeComponent(sharedCompDir, 'WidgetB.vue', '<template><div class="shared-widget-b">WidgetB</div></template>')
    const sharedConsumer = join(sharedRoot, 'SharedConsumer.vue')
    await writeFile(sharedConsumer, '<template><div><LazyWidgetA /><LazyWidgetB /></div></template>')
    const sharedMain = join(sharedRoot, 'main.js')
    await writeFile(sharedMain, 'import SharedConsumer from "./SharedConsumer.vue"; export default SharedConsumer;')
    const lazyShared = createLazyComponents(sharedCompDir, { lazyViewportPath: realViewportPath })
    const componentsShared = Components({ dirs: [sharedCompDir], dts: false, resolvers: [lazyShared.resolver] })
    lazyShared.bindComponentsPlugin(componentsShared)
    const sharedBuild = await viteBuild({
      configFile: false,
      root: sharedRoot,
      base: 'https://www.yunyoujun.cn/',
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntry } },
      plugins: [vue(), lazyShared.plugin, componentsShared],
      build: {
        write: false,
        outDir: join(sharedRoot, 'dist'),
        rollupOptions: {
          input: sharedMain,
          external: ['vue', 'vue-i18n'],
          preserveEntrySignatures: 'allow-extension',
          output: {
            manualChunks(id) {
              if (id.includes('export-helper'))
                return 'export-helper'
              if (id.endsWith('WidgetA.vue') || id.endsWith('WidgetB.vue'))
                return 'shared-widgets'
            },
          },
        },
      },
    })
    const sharedOutputs = Array.isArray(sharedBuild) ? sharedBuild : [sharedBuild]
    const sharedChunks = sharedOutputs
      .flatMap(o => 'output' in o ? o.output : [])
      .filter((item): item is Extract<typeof item, { type: 'chunk' }> => item.type === 'chunk')
    const sharedEntryChunk = sharedChunks.find(c => c.isEntry)!
    expect(sharedEntryChunk.code).toContain('.then(')

    const targetOrigin = 'https://www.yunyoujun.cn'
    const baseChunk = `${targetOrigin}/assets/main.js`
    expect(resolveDynamicImportExportSelector(() => {})).toEqual({})
    const arrowTarget = resolveDynamicImportTarget(runInThisContext('(() => import("./widgets.js").then(n => n.n))') as () => unknown, baseChunk, targetOrigin)
    expect(arrowTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'n' })
    const blockArrowTarget = resolveDynamicImportTarget(runInThisContext('(() => import("./widgets.js").then((m) => { return m["WidgetA"]; }))') as () => unknown, baseChunk, targetOrigin)
    expect(blockArrowTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'WidgetA' })
    const fnExprTarget = resolveDynamicImportTarget(runInThisContext('(() => import("./widgets.js").then(function(m) { return m.WidgetB }))') as () => unknown, baseChunk, targetOrigin)
    expect(fnExprTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'WidgetB' })
    const destructTarget = resolveDynamicImportTarget(runInThisContext('(() => import("./widgets.js").then(({ WidgetA: a }) => a))') as () => unknown, baseChunk, targetOrigin)
    expect(destructTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'WidgetA' })
    const asyncMemberTarget = resolveDynamicImportTarget(runInThisContext('(async () => (await import("./widgets.js")).WidgetB)') as () => unknown, baseChunk, targetOrigin)
    expect(asyncMemberTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'WidgetB' })
    const asyncBlockVarTarget = resolveDynamicImportTarget(runInThisContext('(async () => { const m = await import("./widgets.js"); return m.WidgetB })') as () => unknown, baseChunk, targetOrigin)
    expect(asyncBlockVarTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'WidgetB' })
    const asyncDestructTarget = resolveDynamicImportTarget(runInThisContext('(async () => { const { WidgetB } = await import("./widgets.js"); return WidgetB })') as () => unknown, baseChunk, targetOrigin)
    expect(asyncDestructTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'WidgetB' })
    const unsupportedTarget = resolveDynamicImportTarget(runInThisContext('(() => import("./widgets.js").then(m => ({ ...m.WidgetA })))') as () => unknown, baseChunk, targetOrigin)
    expect(unsupportedTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    const unsupportedSpreadAsyncTarget = resolveDynamicImportTarget(runInThisContext('(async () => ({ ...(await import("./widgets.js")).WidgetB }))') as () => unknown, baseChunk, targetOrigin)
    expect(unsupportedSpreadAsyncTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    const unsupportedGuardTarget = resolveDynamicImportTarget(runInThisContext('(() => globalThis.guard() && import("./widgets.js").then(n => n.n))') as () => unknown, baseChunk, targetOrigin)
    expect(unsupportedGuardTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })

    // MUST_FIX 2 (Round 18): Token-based parser rejects custom wrapper calls, allows Vite `__vitePreload`, and ignores commented imports.
    const customSingleArgWrapper = resolveDynamicImportTarget(runInThisContext('(() => selectB(() => import("./widgets.js")))') as () => unknown, baseChunk, targetOrigin)
    expect(customSingleArgWrapper).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    const customMultiArgWrapper = resolveDynamicImportTarget(runInThisContext('(() => selectB(() => import("./widgets.js"), "B"))') as () => unknown, baseChunk, targetOrigin)
    expect(customMultiArgWrapper).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    const customStringArrayWrapper = resolveDynamicImportTarget(runInThisContext('(() => selectWidget(() => import("./widgets.js"), ["WidgetB"]))') as () => unknown, baseChunk, targetOrigin)
    expect(customStringArrayWrapper).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    const customEmptyArrayWrapper = resolveDynamicImportTarget(runInThisContext('(() => selectWidget(() => import("./widgets.js"), []))') as () => unknown, baseChunk, targetOrigin)
    expect(customEmptyArrayWrapper).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    const customThreeArgMetaWrapper = resolveDynamicImportTarget(
      await import(`data:text/javascript;charset=utf-8,${encodeURIComponent('const selectWidget = () => {}; export const loader = () => selectWidget(() => import("./widgets.js"), [], import.meta.url);')}`).then(m => (m as { loader: () => unknown }).loader),
      baseChunk,
      targetOrigin,
    )
    expect(customThreeArgMetaWrapper).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    expect(resolveDynamicImportTarget(() => import('widgets' as string), baseChunk, targetOrigin)).toBeNull()
    const vitePreloadMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent('const __vitePreload = () => {}; const __vite__mapDeps = () => []; export const loader = () => __vitePreload(() => import("./widgets.js").then(e => e.n), __vite__mapDeps([0]), import.meta.url);')}`) as { loader: () => unknown }
    expect(resolveDynamicImportTarget(vitePreloadMod.loader, baseChunk, targetOrigin)).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, unsupportedTransform: true })
    Object.assign(vitePreloadMod.loader, { [Symbol.for('valaxy.lazy.loader')]: true })
    const vitePreloadTarget = resolveDynamicImportTarget(vitePreloadMod.loader, baseChunk, targetOrigin)
    expect(vitePreloadTarget).toEqual({ entryUrl: `${targetOrigin}/assets/widgets.js`, exportName: 'n' })
    const commentedImportTarget = resolveDynamicImportTarget(runInThisContext('(() => { /* import("./previous.js"); */ return import("./real.js"); })') as () => unknown, baseChunk, targetOrigin)
    expect(commentedImportTarget).toEqual({ entryUrl: `${targetOrigin}/assets/real.js` })
  }, 30_000)

  it('extracts canonical same-origin module URLs and rejects cross-origin or non-module URLs', () => {
    const origin = 'https://www.yunyoujun.cn'
    assert.equal(
      extractSameOriginModuleUrl(
        new TypeError('Failed to fetch dynamically imported module: https://www.yunyoujun.cn/assets/Chunk.abc.js?lazy-retry=2.'),
        origin,
      ),
      'https://www.yunyoujun.cn/assets/Chunk.abc.js',
    )
    assert.equal(
      extractSameOriginModuleUrl(
        'Failed to fetch https://cdn.example.com/assets/Chunk.abc.js',
        origin,
      ),
      null,
    )
    assert.equal(
      extractSameOriginModuleUrl(
        'Failed to fetch https://www.yunyoujun.cn/assets/style.css',
        origin,
      ),
      null,
    )
  })

  it('parses only top-level static ESM import and re-export specifiers throughout the module', () => {
    const code = [
      '"use strict";',
      '// leading comment with fake import "ignored.js"',
      'import{D as e}from"./framework.q8nsrfq1.js";',
      'const banner = 1;',
      'const tpl = `nested $' + '{`a $' + '{1}`} import "./ignored-tpl.js"`;',
      'const re = /import "ignored-regex.js"/g;',
      'if (banner) /import "ignored-if-regex.js"/g.test("x");',
      'import "./after-if-regex.js";',
      'export default {} / 2; import "./after-default-obj-div.js"; const defaultDivTail = 6 / 2;',
      'const objDef = { default: 1 }; objDef.default',
      '{ console.log(1) } /import "ignored-obj-default-regex.js"/.test("x"); import "./after-obj-default-regex.js";',
      'objDef.default / 2; import "./after-member-default-div.js"; const memberDefaultTail = 6 / 2;',
      'const ternaryCls = banner ? 1 : class {} / 2; import "./after-ternary-cls-div.js"; const ternaryClsTail = 6 / 2;',
      'const ternaryObj = banner ? objDef.default : {} / 2; import "./after-ternary-obj-div.js"; const ternaryObjTail = 6 / 2;',
      'const exprFnBlock = function() { label: { break label } /import "ignored-expr-fn-label.js"/.test("x"); } / 2; import "./after-expr-fn-label.js"; const exprFnLabelTail = 6 / 2;',
      'class PrivHolder { #class = 1; #default = 2; m() { const r = this.#default / 2; this.#class',
      '{ console.log(1) } /import "ignored-private-class-regex.js"/.test("x"); return r; } } import "./after-private-class.js";',
      'switch (banner) { case 1: { console.log(1) } /import "ignored-switch-case-regex.js"/.test("x"); break; default: { console.log(2) } /import "ignored-switch-default-regex.js"/.test("x"); } import "./after-switch-blocks.js";',
      'const fnExprDiv = function() {} / 2; import "./after-fn-expr-div.js"; const fnDivTail = 6 / 2;',
      'const asyncFnExprDiv = async function() {} / 2; import "./after-async-fn-expr-div.js"; const asyncFnDivTail = 6 / 2;',
      'const clsExprDiv = class {} / 2; import "./after-cls-expr-div.js"; const clsDivTail = 6 / 2;',
      'function fnDecl() {} /import "ignored-fn-decl-regex.js"/.test("x"); import "./after-fn-decl-regex.js";',
      'class ClsDecl {} /import "ignored-cls-decl-regex.js"/.test("x"); import "./after-cls-decl-regex.js";',
      'const kwProps = { function: 1, class: 2 }',
      'if (banner) {} /import "ignored-kw-props-regex.js"/.test("x"); import "./after-kw-props.js";',
      'async function loop(xs: AsyncIterable<string>) { for await (const x of xs) /import "ignored-for-await-regex.js" }/.test(x); }',
      'import "./after-for-await-regex.js";',
      'const of = 4; of / 2; import "./after-of-ident-div.js"; const ofTail = 6 / 2;',
      'for (const item of /import "ignored-for-of-regex.js"/g) {} import "./after-for-of-regex.js";',
      'for (let of = 4; of / 2; ) { break; } import "./after-cstyle-for-of.js"; const cForTail = 6 / 2;',
      'function retBlock() { return',
      '{ console.log(1) } /import "ignored-return-asi-regex.js"/.test("x"); } import "./after-return-asi-block.js";',
      'function* yieldBlock() { yield',
      '{ console.log(1) } /import "ignored-yield-asi-regex.js"/.test("x"); } import "./after-yield-asi-block.js";',
      '// line comment ended by U+2028\u2028import "./after-u2028-comment.js";',
      '// line comment ended by U+2029\u2029import "./after-u2029-comment.js";',
      'const objForOf = {}; for (objForOf.key of /import "ignored-member-for-of.js" [(]/) {} import "./after-member-for-of.js";',
      'const objForOfLet = {}; for (objForOfLet.let of /import "ignored-member-let-for-of.js" [(]/.source) {} import "./after-member-let-for-of.js";',
      'const objForOfConst = {}; for (objForOfConst.const of /import "ignored-member-const-for-of.js" [(]/.source) {} import "./after-member-const-for-of.js";',
      'const objForOfAstral = {}; for (objForOfAstral.𐐀 of /import "ignored-member-astral-for-of.js" [(]/.source) {} import "./after-member-astral-for-of.js";',
      'const oEsc = { i\\u006dport: () => {} }; oEsc.i\\u006dport("./ignored-escaped-member-import.js"); import "./after-escaped-member-import.js";',
      'import 𐐀 from "./after-astral-ident.js";',
      'import { x as \\u0078 } from "./after-escaped-ident.js";',
      'import \\u{10400}, { \\u0061 as 𐐁 } from "./after-escaped-astral-ident.js";',
      'export * as \\u006e from "./after-escaped-reexport.js";',
      'export * as "quoted-name" from "./after-asi-quoted-ns-a.js"\n/import "ignored-asi-quoted-ns-regex.js" [(]/.test("(")\nimport "./after-asi-quoted-ns-b.js"',
      'export * as export from "./after-asi-export-as-export-a.js"\n/import "ignored-asi-export-as-export-regex.js" [(]/.test("(")\nimport "./after-asi-export-as-export-b.js"',
      'export * as import from "./after-asi-export-as-import-a.js"\n/import "ignored-asi-export-as-import-regex.js" [(]/.test("(")\nimport "./after-asi-export-as-import-b.js"',
      'export * as class from "./after-asi-export-as-class-a.js"\n/import "ignored-asi-export-as-class-regex.js" [(]/.test("(")\nimport "./after-asi-export-as-class-b.js"',
      'const compactTernary = banner?.3:{} / 2; import "./after-compact-ternary-div.js"; const compactTernaryTail = 6 / 2;',
      'noop()\nfunction afterCallFn() {}\n/[(]/.test("(")\nimport "./after-asi-call-fn-regex.js"',
      'noop()\nclass AfterCallClass {}\n/[(]/.test("(")\nimport "./after-asi-call-class-regex.js"',
      'noop()\nasync function afterCallAsyncFn() {}\n/[(]/.test("(")\nimport "./after-asi-call-async-fn-regex.js"',
      '[1]\nfunction afterBracketFn() {}\n/[(]/.test("(")\nimport "./after-asi-bracket-fn-regex.js"',
      'import "./after-asi-import-a.js"\n/import "ignored-asi-import-regex.js" [(]/.test("(")\nimport "./after-asi-import-b.js"',
      'export { banner } from "./after-asi-reexport-a.js"\n/import "ignored-asi-reexport-regex.js" [(]/.test("(")\nimport "./after-asi-reexport-b.js"',
      'export * from "./after-asi-star-a.js"\n/import "ignored-asi-star-regex.js" [(]/.test("(")\nimport "./after-asi-star-b.js"',
      'for (;;) { break\n/import "ignored-break-regex.js" [(]/.test("(") }\nimport "./after-break-regex.js"',
      'for (;;) { continue\n/import "ignored-continue-regex.js" [(]/.test("(") }\nimport "./after-continue-regex.js"',
      'lblBreak: for (;;) { break lblBreak\n/import "ignored-break-label-regex.js" [(]/.test("(") }\nimport "./after-break-label-regex.js"',
      'lblCont: for (;;) { continue lblCont\n/import "ignored-continue-label-regex.js" [(]/.test("(") }\nimport "./after-continue-label-regex.js"',
      'debugger\n/import "ignored-debugger-regex.js" [(]/.test("(")\nimport "./after-debugger-regex.js"',
      'for (;;) { break\nbanner / 2 }\nimport "./after-break-newline-div.js"; const brkDivTail = 6 / 2;',
      'export const expVal = 1\nconst fromNotDecl = 1; fromNotDecl\n"x" / 2; import "./after-normal-str-div.js"; const strDivTail = 6 / 2;',
      'const sepTrue = true\u2028import "./after-u2028-ident.js";',
      'const sepFalse = false\u2029import "./after-u2029-ident.js";',
      'const ratio = { a: 1 } / 2; import "./after-obj-div.js"; const objDivTail = 6 / 2;',
      'function run() { const obj = {}; return import("./dynamic.js"); }',
      'export { banner }',
      'const checker = { from: (x: string) => x };',
      'checker.from("./ignored-dot-from.js");',
      'import "./o\'connor.js";',
      'import "./\\u0064ep.js";',
      'import from from "./from-ident.js";',
      'import def, { "a-b" as c } from "./combo.js";',
      'export { a as b } from "./reexport.js";',
      'export * as ns from "../shared/ns.mjs";',
    ].join('\n')

    const specifiers = extractStaticModuleSpecifiers(code)
    assert.deepEqual(
      specifiers.map(item => item.value),
      [
        './framework.q8nsrfq1.js',
        './after-if-regex.js',
        './after-default-obj-div.js',
        './after-obj-default-regex.js',
        './after-member-default-div.js',
        './after-ternary-cls-div.js',
        './after-ternary-obj-div.js',
        './after-expr-fn-label.js',
        './after-private-class.js',
        './after-switch-blocks.js',
        './after-fn-expr-div.js',
        './after-async-fn-expr-div.js',
        './after-cls-expr-div.js',
        './after-fn-decl-regex.js',
        './after-cls-decl-regex.js',
        './after-kw-props.js',
        './after-for-await-regex.js',
        './after-of-ident-div.js',
        './after-for-of-regex.js',
        './after-cstyle-for-of.js',
        './after-return-asi-block.js',
        './after-yield-asi-block.js',
        './after-u2028-comment.js',
        './after-u2029-comment.js',
        './after-member-for-of.js',
        './after-member-let-for-of.js',
        './after-member-const-for-of.js',
        './after-member-astral-for-of.js',
        './after-escaped-member-import.js',
        './after-astral-ident.js',
        './after-escaped-ident.js',
        './after-escaped-astral-ident.js',
        './after-escaped-reexport.js',
        './after-asi-quoted-ns-a.js',
        './after-asi-quoted-ns-b.js',
        './after-asi-export-as-export-a.js',
        './after-asi-export-as-export-b.js',
        './after-asi-export-as-import-a.js',
        './after-asi-export-as-import-b.js',
        './after-asi-export-as-class-a.js',
        './after-asi-export-as-class-b.js',
        './after-compact-ternary-div.js',
        './after-asi-call-fn-regex.js',
        './after-asi-call-class-regex.js',
        './after-asi-call-async-fn-regex.js',
        './after-asi-bracket-fn-regex.js',
        './after-asi-import-a.js',
        './after-asi-import-b.js',
        './after-asi-reexport-a.js',
        './after-asi-reexport-b.js',
        './after-asi-star-a.js',
        './after-asi-star-b.js',
        './after-break-regex.js',
        './after-continue-regex.js',
        './after-break-label-regex.js',
        './after-continue-label-regex.js',
        './after-debugger-regex.js',
        './after-break-newline-div.js',
        './after-normal-str-div.js',
        './after-u2028-ident.js',
        './after-u2029-ident.js',
        './after-obj-div.js',
        './o\'connor.js',
        './dep.js',
        './from-ident.js',
        './combo.js',
        './reexport.js',
        '../shared/ns.mjs',
      ],
    )
  })

  it('retries entry modules and blocks unsafe import.meta or dynamic import semantics in Blob recovery (Node >=22.12)', async () => {
    const origin = 'https://www.yunyoujun.cn'
    const OrigBlob = globalThis.Blob
    class TextBlob extends OrigBlob {
      textValue: string
      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        super(parts, options)
        this.textValue = parts.map(part => String(part)).join('')
      }
    }
    globalThis.Blob = TextBlob
    try {
      const entryMetaUrl = `${origin}/assets/MetaWidget.js`
      const childMetaUrl = `${origin}/assets/MetaChild.js`
      const blobCreated: string[] = []
      const blobRevoked: string[] = []

      // Fast-path HTTP retry succeeds even when the module uses import.meta.url and dynamic import().
      const httpImports = new Map<string, unknown>([
        [`${entryMetaUrl}?lazy-retry=1`, { ok: true, resolvedUrl: `${entryMetaUrl}?lazy-retry=1` }],
      ])
      const fastMod = await importModuleWithRetry(entryMetaUrl, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        importModule: async (url) => {
          const mod = httpImports.get(url)
          if (!mod)
            throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
          return mod
        },
        fetchFn: async () => {
          throw new Error('Blob fallback should not run when fast-path succeeds')
        },
      }) as { ok: boolean }
      expect(fastMod.ok).toBe(true)

      // Falling back to Blob recovery must fail fast when module source uses import.meta.url or dynamic import().
      for (const unsafeBody of [
        'export const asset = new URL("./logo.png", import.meta.url).href;',
        'export const loadMore = () => import("./details.js");',
        'let of = 1, promise; for (typeof of / (promise = import("./details.js")) / 1; false;) {} export { promise };',
        'let of = 1; export async function run() { for (await of / (import("./details.js")) / 1; false;) {} }',
      ]) {
        const unsafeUrl = `${origin}/assets/Unsafe-${blobCreated.length}.js`
        await assert.rejects(
          () => importModuleWithRetry(unsafeUrl, 1, {
            origin,
            recoveredMap: new Map(),
            inFlightRecoveries: new Map(),
            importModule: async (url) => {
              if (url.startsWith(`${origin}/`))
                throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
              return { ok: true }
            },
            fetchFn: async () => new Response(unsafeBody, { status: 200, headers: { 'content-type': 'text/javascript' } }),
            createObjectURL: (blob) => {
              const id = `blob:${blobCreated.length}:${(blob as TextBlob).textValue}`
              blobCreated.push(id)
              return id
            },
            revokeObjectURL: url => blobRevoked.push(url),
          }),
          /Cannot preserve original module URL semantics via Blob recovery/,
        )
      }

      // Mentioning import.meta or import() inside comments, strings, or property access still recovers via Blob.
      const safeSources = new Map<string, string>([
        [`${childMetaUrl}?lazy-retry=1`, 'export const safe = "// import.meta.url import(\'./x.js\')"; const obj = { import: { meta: 1 } };'],
        [`${origin}/assets/SafeBlobEntry.js?lazy-retry=1`, 'import { safe } from "./MetaChild.js"; export { safe };'],
      ])
      const blobRegistry = new Map<string, string>()
      const mockImport = async (url: string): Promise<{ safe: string }> => {
        const code = blobRegistry.get(url)
        if (code !== undefined) {
          for (const spec of extractStaticModuleSpecifiers(code))
            await mockImport(spec.value)
          return { safe: code }
        }
        throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
      }
      const safeMod = await importModuleWithRetry(`${origin}/assets/SafeBlobEntry.js`, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        importModule: mockImport,
        fetchFn: async (url) => {
          const text = safeSources.get(url)
          if (!text)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(text, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        createObjectURL: (blob) => {
          const id = `blob:${blobCreated.length}`
          blobCreated.push(id)
          blobRegistry.set(id, (blob as TextBlob).textValue)
          return id
        },
        revokeObjectURL: url => blobRevoked.push(url),
      }) as { safe: string }
      expect(safeMod.safe).toContain('blob:')
      expect(blobRevoked).toEqual(blobCreated)
    }
    finally {
      globalThis.Blob = OrigBlob
    }
  })

  it.runIf(typeof nativeRegisterHooks === 'function')('recovers from transient entry and transitive ESM failures via native module linking without duplicating singletons', async () => {
    if (!nativeRegisterHooks)
      return

    const origin = 'https://www.yunyoujun.cn'
    const toDataUrl = (code: string, tag: string) =>
      `data:text/javascript;charset=utf-8,${encodeURIComponent(`// ${tag}\n${code}`)}`

    const httpSources = new Map<string, string>()
    const hooks = nativeRegisterHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier.startsWith(`${origin}/`))
          return { shortCircuit: true, url: specifier }
        if (specifier === 'https://cdn.example.invalid/lib.js')
          return { shortCircuit: true, url: specifier }
        if (specifier === 'bare-control-pkg')
          return { shortCircuit: true, url: 'https://cdn.example.invalid/bare-control-pkg.js' }
        if (specifier === '//cdn.example.invalid/chunk.js')
          return { shortCircuit: true, url: 'https://cdn.example.invalid/chunk.js' }
        if (
          (specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/'))
          && context.parentURL?.startsWith(`${origin}/`)
        ) {
          return { shortCircuit: true, url: new URL(specifier, context.parentURL).href }
        }
        return nextResolve(specifier, context)
      },
      load(url, context, nextLoad) {
        if (url.startsWith(`${origin}/`) || url.startsWith('https://cdn.example.invalid/')) {
          const source = httpSources.get(url)
          if (source !== undefined)
            return { shortCircuit: true, format: 'module', source }
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        }
        return nextLoad(url, context)
      },
    })

    const OrigBlob = globalThis.Blob
    const blobTextSymbol = Symbol('blobText')
    class MemoryBlob extends OrigBlob {
      [blobTextSymbol]: string
      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        super(parts, options)
        this[blobTextSymbol] = parts.map(part => String(part)).join('')
      }
    }

    globalThis.Blob = MemoryBlob
    try {
      let blobCounter = 0
      const makeBlobHelpers = () => {
        const created: string[] = []
        const revoked: string[] = []
        return {
          created,
          revoked,
          createObjectURL(blob: Blob) {
            blobCounter += 1
            const text = (blob as MemoryBlob)[blobTextSymbol] ?? ''
            const url = toDataUrl(text, `blob-${blobCounter}`)
            created.push(url)
            return url
          },
          revokeObjectURL(url: string) {
            revoked.push(url)
          },
        }
      }

      // 1. Entry fast-path retry succeeds cleanly without Blob fallback
      const fastEntryUrl = `${origin}/assets/FastEntry.js`
      httpSources.set(`${fastEntryUrl}?lazy-retry=1`, 'export default { name: "EntryFast" };')
      let fetchCalled = false
      const fastMod = await importModuleWithRetry(fastEntryUrl, 1, {
        origin,
        importModule: url => import(url),
        fetchFn: async () => {
          fetchCalled = true
          throw new Error('Should not fetch')
        },
      }) as { default: { name: string } }
      assert.equal(fastMod.default.name, 'EntryFast')
      assert.equal(fetchCalled, false)

      // 2. Native ESM sequential recovery preserves live `let` bindings, `__mod` export,
      // single evaluation, canonical singletons, and revokes every created Blob URL
      const frameworkUrl = `${origin}/assets/framework.js`
      const sharedUrl = `${origin}/assets/ValaxyGuideFrame.js`
      const leafUrl = `${origin}/assets/LeafDep.js`
      const entryAUrl = `${origin}/assets/EntryA.js`
      const entryBUrl = `${origin}/assets/EntryB.js`

      const sharedEvalKey = '__testNativeSharedEvalCount__'
      const scope = globalThis as Record<string, unknown>
      scope[sharedEvalKey] = 0

      httpSources.set(frameworkUrl, 'export function h() { return "vnode"; }')
      httpSources.set(`${leafUrl}?lazy-retry=1`, 'export const leafValue = 42;')
      const sharedSource = `import { leafValue } from "./LeafDep.js"; globalThis[${JSON.stringify(sharedEvalKey)}] += 1; export let count = leafValue; export const __mod = "ok"; export function inc() { count += 1; return count; }`
      const entryASource = 'import { h } from "./framework.js";import { count, inc, __mod } from "./ValaxyGuideFrame.js";export function readA() { return { h: h(), count, __mod }; } export { inc };'
      const entryBSource = 'import { h } from "./framework.js";import { count, __mod } from "./ValaxyGuideFrame.js";export function readB() { return { h: h(), count, __mod }; }'
      httpSources.set(`${sharedUrl}?lazy-retry=1`, sharedSource)
      httpSources.set(`${entryAUrl}?lazy-retry=1`, entryASource)
      httpSources.set(`${entryBUrl}?lazy-retry=1`, entryBSource)

      const importedUrls: string[] = []
      const recoveredMap = new Map<string, string>()
      const inFlightRecoveries = new Map<string, Promise<string>>()
      const blobsSeq = makeBlobHelpers()

      const seqDeps = {
        origin,
        recoveredMap,
        inFlightRecoveries,
        createObjectURL: blobsSeq.createObjectURL,
        revokeObjectURL: blobsSeq.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: async (url: string) => {
          importedUrls.push(url)
          return await import(url)
        },
      }

      const modA = await importModuleWithRetry(entryAUrl, 1, seqDeps) as {
        readA: () => { h: string, count: number, __mod: string }
        inc: () => number
      }
      const modB = await importModuleWithRetry(entryBUrl, 1, seqDeps) as {
        readB: () => { h: string, count: number, __mod: string }
      }

      assert.equal(scope[sharedEvalKey], 1)
      assert.deepEqual(modA.readA(), { h: 'vnode', count: 42, __mod: 'ok' })
      assert.deepEqual(modB.readB(), { h: 'vnode', count: 42, __mod: 'ok' })
      modA.inc()
      assert.equal(modA.readA().count, 43)
      assert.equal(modB.readB().count, 43)
      assert.deepEqual(blobsSeq.revoked, blobsSeq.created)
      assert.equal(importedUrls.includes(`${frameworkUrl}?lazy-retry=1`), false)

      // 3. Concurrent callers evaluate shared parent once and share live bindings
      const concurrentEvalKey = '__testNativeConcurrentEvalCount__'
      scope[concurrentEvalKey] = 0
      const entryCUrl = `${origin}/assets/EntryC.js`
      const entryDUrl = `${origin}/assets/EntryD.js`
      const concParentUrl = `${origin}/assets/ConcParent.js`
      const concLeafUrl = `${origin}/assets/ConcLeaf.js`

      httpSources.set(`${concLeafUrl}?lazy-retry=1`, 'export const v = 10;')
      httpSources.set(`${concParentUrl}?lazy-retry=1`, `import { v } from "./ConcLeaf.js"; globalThis[${JSON.stringify(concurrentEvalKey)}] += 1; export let val = v; export function bump() { val += 5; }`)
      httpSources.set(`${entryCUrl}?lazy-retry=1`, 'import { val, bump } from "./ConcParent.js"; export { val, bump };')
      httpSources.set(`${entryDUrl}?lazy-retry=1`, 'import { val } from "./ConcParent.js"; export function readD() { return val; }')

      const concSharedRecovered = new Map<string, string>()
      const concSharedInFlight = new Map<string, Promise<string>>()
      const blobsConcShared = makeBlobHelpers()
      const concSharedDeps = {
        origin,
        recoveredMap: concSharedRecovered,
        inFlightRecoveries: concSharedInFlight,
        createObjectURL: blobsConcShared.createObjectURL,
        revokeObjectURL: blobsConcShared.revokeObjectURL,
        fetchFn: async (url: string) => new Response(httpSources.get(url)!, { status: 200, headers: { 'content-type': 'text/javascript' } }),
        importModule: (url: string) => import(url),
      }
      const [sharedC, sharedD] = await Promise.all([
        importModuleWithRetry(entryCUrl, 1, concSharedDeps),
        importModuleWithRetry(entryDUrl, 1, concSharedDeps),
      ]) as [
        { val: number, bump: () => void },
        { readD: () => number },
      ]
      assert.equal(scope[concurrentEvalKey], 1)
      assert.equal(sharedC.val, 10)
      assert.equal(sharedD.readD(), 10)
      sharedC.bump()
      assert.equal(sharedD.readD(), 15)
      assert.deepEqual(blobsConcShared.revoked.sort(), [...blobsConcShared.created].sort())

      // 4. Waiting callers recover cleanly once without duplicate evaluation after initial shared failure
      const flakyEvalKey = '__testNativeFlakyEvalCount__'
      scope[flakyEvalKey] = 0
      const entryFlaky1 = `${origin}/assets/EntryF1.js`
      const entryFlaky2 = `${origin}/assets/EntryF2.js`
      const entryFlaky3 = `${origin}/assets/EntryF3.js`
      const sharedFlakyUrl = `${origin}/assets/SharedFlaky.js`
      const leafFlakyUrl = `${origin}/assets/LeafFlaky.js`
      httpSources.set(`${leafFlakyUrl}?lazy-retry=1`, 'export const ok = 7;')

      const blobsFlaky = makeBlobHelpers()
      const flakyRecovered = new Map<string, string>()
      const flakyInFlight = new Map<string, Promise<string>>()
      let flakyFetches = 0
      let releaseFirstFlakyFail!: () => void
      const firstFlakyFailGate = new Promise<void>((resolve) => {
        releaseFirstFlakyFail = resolve
      })

      const flakyDeps = {
        origin,
        recoveredMap: flakyRecovered,
        inFlightRecoveries: flakyInFlight,
        createObjectURL: blobsFlaky.createObjectURL,
        revokeObjectURL: blobsFlaky.revokeObjectURL,
        fetchFn: async (url: string) => {
          if (url === `${sharedFlakyUrl}?lazy-retry=1`) {
            flakyFetches += 1
            if (flakyFetches === 1) {
              await firstFlakyFailGate
              return new Response('Service Unavailable', { status: 503, headers: { 'content-type': 'text/plain' } })
            }
            return new Response(
              `import { ok } from "./LeafFlaky.js"; globalThis[${JSON.stringify(flakyEvalKey)}] += 1; export const value = ok;`,
              { status: 200, headers: { 'content-type': 'text/javascript' } },
            )
          }
          const stored = httpSources.get(url)
          if (stored !== undefined)
            return new Response(stored, { status: 200, headers: { 'content-type': 'text/javascript' } })
          if (url.endsWith('lazy-retry=1')) {
            return new Response(
              'import { value } from "./SharedFlaky.js"; export const result = value;',
              { status: 200, headers: { 'content-type': 'text/javascript' } },
            )
          }
          return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
        },
        importModule: (url: string) => import(url),
      }

      async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          return await Promise.race([
            promise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error(label)), ms)
            }),
          ])
        }
        finally {
          if (timer !== undefined)
            clearTimeout(timer)
        }
      }

      let ownerSetCount = 0
      let resolveOwnerStarted!: () => void
      const ownerStarted = new Promise<void>((resolve) => {
        resolveOwnerStarted = resolve
      })
      let waiterReadCount = 0
      let resolveWaitersAttached!: () => void
      const waitersAttached = new Promise<void>((resolve) => {
        resolveWaitersAttached = resolve
      })

      const origFlakySet = flakyInFlight.set.bind(flakyInFlight)
      flakyInFlight.set = (key: string, promise: Promise<string>) => {
        const res = origFlakySet(key, promise)
        if (key === sharedFlakyUrl && ownerSetCount === 0) {
          ownerSetCount = 1
          resolveOwnerStarted()
        }
        return res
      }

      const origFlakyGet = flakyInFlight.get.bind(flakyInFlight)
      flakyInFlight.get = (key: string) => {
        const res = origFlakyGet(key)
        if (key === sharedFlakyUrl && ownerSetCount === 1 && res) {
          waiterReadCount += 1
          if (waiterReadCount === 2)
            resolveWaitersAttached()
        }
        return res
      }

      const p1 = importModuleWithRetry(entryFlaky1, 1, flakyDeps)
      await withTimeout(ownerStarted, 2000, 'Timed out waiting for recovery owner')

      const p2 = importModuleWithRetry(entryFlaky2, 1, flakyDeps)
      const p3 = importModuleWithRetry(entryFlaky3, 1, flakyDeps)
      await withTimeout(waitersAttached, 2000, 'Timed out waiting for both waiters')
      await Promise.resolve()
      ownerSetCount = 2
      releaseFirstFlakyFail()

      const [r1, r2, r3] = await Promise.allSettled([p1, p2, p3])
      assert.equal(r1.status, 'rejected')
      assert.equal(r2.status, 'fulfilled')
      assert.equal(r3.status, 'fulfilled')
      assert.equal((r2.value as { result: number }).result, 7)
      assert.equal((r3.value as { result: number }).result, 7)
      assert.equal(scope[flakyEvalKey], 1)
      assert.deepEqual(blobsFlaky.revoked.sort(), [...blobsFlaky.created].sort())

      // 4aa. Concurrent acyclic opposite-order graph (A->X,Y and B->Y,X) breaks lock inversion without deadlocking.
      const xEvalKey = '__testNativeDeadlockXEval__'
      const yEvalKey = '__testNativeDeadlockYEval__'
      scope[xEvalKey] = 0
      scope[yEvalKey] = 0
      const entryXY1 = `${origin}/assets/DeadlockEntryXY1.js`
      const entryYX2 = `${origin}/assets/DeadlockEntryYX2.js`
      const deadlockXUrl = `${origin}/assets/DeadlockX.js`
      const deadlockYUrl = `${origin}/assets/DeadlockY.js`
      httpSources.set(`${entryXY1}?lazy-retry=1`, 'import { x } from "./DeadlockX.js"; import { y } from "./DeadlockY.js"; export { x, y };')
      httpSources.set(`${entryYX2}?lazy-retry=1`, 'import { y } from "./DeadlockY.js"; import { x } from "./DeadlockX.js"; export { x, y };')
      const deadlockXSource = `globalThis[${JSON.stringify(xEvalKey)}] += 1; export const x = 11;`
      const deadlockYSource = `globalThis[${JSON.stringify(yEvalKey)}] += 1; export const y = 22;`

      let resolveXyPass1!: () => void
      let resolveYxPass1!: () => void
      const xyPass1Done = new Promise<void>((r) => {
        resolveXyPass1 = r
      })
      const yxPass1Done = new Promise<void>((r) => {
        resolveYxPass1 = r
      })

      let xFetchCount = 0
      let yFetchCount = 0
      let resolveXStarted!: () => void
      let resolveYStarted!: () => void
      let releaseXFetch!: () => void
      let releaseYFetch!: () => void
      const xStarted = new Promise<void>((r) => {
        resolveXStarted = r
      })
      const yStarted = new Promise<void>((r) => {
        resolveYStarted = r
      })
      const xGate = new Promise<void>((r) => {
        releaseXFetch = r
      })
      const yGate = new Promise<void>((r) => {
        releaseYFetch = r
      })

      const deadlockRecovered = new Map<string, string>()
      const deadlockInFlight = new Map<string, Promise<string>>()
      const blobsDeadlock = makeBlobHelpers()
      const deadlockDeps = {
        origin,
        recoveredMap: deadlockRecovered,
        inFlightRecoveries: deadlockInFlight,
        createObjectURL: blobsDeadlock.createObjectURL,
        revokeObjectURL: blobsDeadlock.revokeObjectURL,
        fetchFn: async (url: string) => {
          if (url === `${deadlockXUrl}?lazy-retry=1`) {
            xFetchCount += 1
            if (xFetchCount === 1) {
              resolveXStarted()
              await xGate
            }
            return new Response(deadlockXSource, { status: 200, headers: { 'content-type': 'text/javascript' } })
          }
          if (url === `${deadlockYUrl}?lazy-retry=1`) {
            yFetchCount += 1
            if (yFetchCount === 1) {
              resolveYStarted()
              await yGate
            }
            return new Response(deadlockYSource, { status: 200, headers: { 'content-type': 'text/javascript' } })
          }
          const stored = httpSources.get(url)
          if (stored !== undefined)
            return new Response(stored, { status: 200, headers: { 'content-type': 'text/javascript' } })
          return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
        },
        importModule: async (url: string) => {
          try {
            return await import(url)
          }
          catch (err) {
            const msg = String(err ?? '')
            if (msg.includes('DeadlockX.js') && !msg.includes('lazy-retry')) {
              resolveXyPass1()
              await yxPass1Done
            }
            else if (msg.includes('DeadlockY.js') && !msg.includes('lazy-retry')) {
              resolveYxPass1()
              await xyPass1Done
            }
            throw err
          }
        },
      }

      const dP1 = importModuleWithRetry(entryXY1, 1, deadlockDeps)
      const dP2 = importModuleWithRetry(entryYX2, 1, deadlockDeps)
      await withTimeout(Promise.all([xStarted, yStarted]), 2000, 'Timed out waiting for DeadlockX and DeadlockY fetch reservations')
      assert.equal(deadlockInFlight.has(deadlockXUrl) && deadlockInFlight.has(deadlockYUrl), true)
      releaseXFetch()
      releaseYFetch()

      const [dRes1, dRes2] = await withTimeout(
        Promise.all([dP1, dP2]),
        2000,
        'Concurrent opposite-order acyclic ESM recovery deadlocked',
      ) as [{ x: number, y: number }, { x: number, y: number }]
      assert.deepEqual({ ...dRes1 }, { x: 11, y: 22 })
      assert.deepEqual({ ...dRes2 }, { x: 11, y: 22 })
      assert.equal(scope[xEvalKey], 1)
      assert.equal(scope[yEvalKey], 1)
      assert.equal(deadlockInFlight.size, 0)
      assert.deepEqual(blobsDeadlock.revoked.sort(), [...blobsDeadlock.created].sort())

      // 4b. Rewriting specifiers containing apostrophes produces valid JS string literals
      const entryApostropheUrl = `${origin}/assets/EntryApostrophe.js`
      const oconnorUrl = `${origin}/assets/o'connor.js`
      httpSources.set(`${oconnorUrl}?lazy-retry=1`, 'export const greeting = "hello";')
      httpSources.set(`${entryApostropheUrl}?lazy-retry=1`, 'import { greeting } from \'./o\\\'connor.js\'; export { greeting };')
      const apostropheBlobs = makeBlobHelpers()
      const modApostrophe = await importModuleWithRetry(entryApostropheUrl, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        createObjectURL: apostropheBlobs.createObjectURL,
        revokeObjectURL: apostropheBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: url => import(url),
      }) as { greeting: string }
      assert.equal(modApostrophe.greeting, 'hello')
      assert.deepEqual(apostropheBlobs.revoked.sort(), [...apostropheBlobs.created].sort())

      // 4c. Healthy cyclic dependencies resolve natively with live bindings; poisoned cyclic graphs fail fast cleanly
      const entryHealthyCycUrl = `${origin}/assets/EntryHealthyCyc.js`
      const healthyBrokenDepUrl = `${origin}/assets/HealthyBrokenEntryDep.js`
      const healthyCycAUrl = `${origin}/assets/HealthyCycA.js`
      const healthyCycBUrl = `${origin}/assets/HealthyCycB.js`
      httpSources.set(`${healthyBrokenDepUrl}?lazy-retry=1`, 'export const depTag = "recovered";')
      httpSources.set(healthyCycAUrl, 'import { b, incB } from "./HealthyCycB.js"; export const a = 10; export function readPair() { return { a, b, sum: a + b }; } export { incB };')
      httpSources.set(healthyCycBUrl, 'import { a } from "./HealthyCycA.js"; export let b = 5; export function incB() { b += a; return b; }')
      httpSources.set(`${entryHealthyCycUrl}?lazy-retry=1`, 'import { depTag } from "./HealthyBrokenEntryDep.js"; import { readPair, incB } from "./HealthyCycA.js"; export { depTag, readPair, incB };')

      const healthyCycBlobs = makeBlobHelpers()
      const healthyCycInFlight = new Map<string, Promise<string>>()
      const healthyCycMod = await withTimeout(
        importModuleWithRetry(entryHealthyCycUrl, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: healthyCycInFlight,
          createObjectURL: healthyCycBlobs.createObjectURL,
          revokeObjectURL: healthyCycBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: (url: string) => import(url),
        }),
        2000,
        'Healthy cyclic dependency recovery timed out',
      ) as { depTag: string, readPair: () => { a: number, b: number, sum: number }, incB: () => number }
      assert.equal(healthyCycMod.depTag, 'recovered')
      assert.deepEqual(healthyCycMod.readPair(), { a: 10, b: 5, sum: 15 })
      assert.equal(healthyCycMod.incB(), 15)
      assert.deepEqual(healthyCycMod.readPair(), { a: 10, b: 15, sum: 25 })
      assert.equal(healthyCycInFlight.size, 0)
      assert.deepEqual(healthyCycBlobs.revoked.sort(), [...healthyCycBlobs.created].sort())

      const entryCycSeq = `${origin}/assets/EntryCycSeq.js`
      const seqCycBrokenDep = `${origin}/assets/SeqCycBroken.js`
      const seqCycBrokenLeaf = `${origin}/assets/SeqCycBrokenLeaf.js`
      const seqCycAUrl = `${origin}/assets/SeqCycA.js`
      const seqCycBUrl = `${origin}/assets/SeqCycB.js`
      httpSources.set(`${seqCycBrokenLeaf}?lazy-retry=1`, 'export const seqLeaf = 1;')
      httpSources.set(`${seqCycBrokenDep}?lazy-retry=1`, 'import { seqLeaf } from "./SeqCycBrokenLeaf.js"; export const seqTag = seqLeaf;')
      httpSources.set(`${entryCycSeq}?lazy-retry=1`, 'import { seqTag } from "./SeqCycBroken.js"; import { a } from "./SeqCycA.js"; export { seqTag, a };')
      httpSources.set(`${seqCycAUrl}?lazy-retry=1`, 'import { b } from "./SeqCycB.js"; export const a = 1; export { b };')
      httpSources.set(`${seqCycBUrl}?lazy-retry=1`, 'import { a } from "./SeqCycA.js"; export const b = 2; export { a };')

      const seqCycBlobs = makeBlobHelpers()
      const seqCycRecovered = new Map<string, string>()
      const seqCycInFlight = new Map<string, Promise<string>>()
      await assert.rejects(
        () => importModuleWithRetry(entryCycSeq, 1, {
          origin,
          recoveredMap: seqCycRecovered,
          inFlightRecoveries: seqCycInFlight,
          createObjectURL: seqCycBlobs.createObjectURL,
          revokeObjectURL: seqCycBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: (url: string) => import(url),
        }),
        /Cannot recover cyclic static ESM dependency/,
      )
      assert.ok(seqCycBlobs.created.length > 0)
      assert.equal(seqCycRecovered.has(seqCycAUrl), false)
      assert.equal(seqCycRecovered.has(seqCycBUrl), false)
      assert.equal(seqCycRecovered.has(entryCycSeq), false)
      assert.equal(seqCycInFlight.size, 0)
      assert.deepEqual(seqCycBlobs.revoked.sort(), [...seqCycBlobs.created].sort())

      const entryCyc1 = `${origin}/assets/EntryCyc1.js`
      const entryCyc2 = `${origin}/assets/EntryCyc2.js`
      const cycAUrl = `${origin}/assets/CycA.js`
      const cycBUrl = `${origin}/assets/CycB.js`
      httpSources.set(`${entryCyc1}?lazy-retry=1`, 'import { a } from "./CycA.js"; export { a };')
      httpSources.set(`${entryCyc2}?lazy-retry=1`, 'import { b } from "./CycB.js"; export { b };')
      httpSources.set(`${cycAUrl}?lazy-retry=1`, 'import { b } from "./CycB.js"; export const a = 1; export { b };')
      httpSources.set(`${cycBUrl}?lazy-retry=1`, 'import { a } from "./CycA.js"; export const b = 2; export { a };')

      const cycBlobs = makeBlobHelpers()
      const cycRecovered = new Map<string, string>()
      const cycInFlight = new Map<string, Promise<string>>()
      let releaseCycleGate!: () => void
      const cycleGate = new Promise<void>((resolve) => {
        releaseCycleGate = resolve
      })
      let cycleInFlightCount = 0
      let resolveCyclePairReady!: () => void
      const cyclePairReady = new Promise<void>((resolve) => {
        resolveCyclePairReady = resolve
      })
      const origCycSet = cycInFlight.set.bind(cycInFlight)
      cycInFlight.set = (key: string, promise: Promise<string>) => {
        const res = origCycSet(key, promise)
        if (key === cycAUrl || key === cycBUrl) {
          cycleInFlightCount += 1
          if (cycleInFlightCount >= 2)
            resolveCyclePairReady()
        }
        return res
      }

      const cycDeps = {
        origin,
        recoveredMap: cycRecovered,
        inFlightRecoveries: cycInFlight,
        createObjectURL: cycBlobs.createObjectURL,
        revokeObjectURL: cycBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          if (url === `${cycAUrl}?lazy-retry=1` || url === `${cycBUrl}?lazy-retry=1`)
            await withTimeout(cycleGate, 2000, 'Cycle gate timeout')
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: (url: string) => import(url),
      }

      const cycP1 = importModuleWithRetry(entryCyc1, 1, cycDeps)
      const cycP2 = importModuleWithRetry(entryCyc2, 1, cycDeps)
      await withTimeout(cyclePairReady, 2000, 'Cycle owners did not start')
      releaseCycleGate()

      const cycleSettled = await withTimeout(
        Promise.allSettled([cycP1, cycP2]),
        2000,
        'Concurrent cyclic recovery deadlocked',
      )
      assert.equal(cycleSettled.length, 2)
      for (const settled of cycleSettled) {
        assert.equal(settled.status, 'rejected')
        if (settled.status === 'rejected')
          assert.match(String(settled.reason), /Cannot recover cyclic static ESM dependency/)
      }
      assert.equal(cycInFlight.size, 0)
      assert.deepEqual(cycBlobs.revoked.sort(), [...cycBlobs.created].sort())

      // 4d. Concurrent entry retries share a single Blob recovery and cache the entry namespace
      const entrySharedUrl = `${origin}/assets/EntryShared.js`
      const childSharedUrl = `${origin}/assets/ChildShared.js`
      const sharedEntryKey = '__valaxyLazyTestSharedEntryEval__'
      const sharedChildKey = '__valaxyLazyTestSharedChildEval__'
      scope[sharedEntryKey] = 0
      scope[sharedChildKey] = 0
      let sharedEntryFetches = 0

      let releaseSharedFetch!: () => void
      const sharedFetchGate = new Promise<void>((resolve) => {
        releaseSharedFetch = resolve
      })
      let resolveSharedFetchStarted!: () => void
      const sharedFetchStarted = new Promise<void>((resolve) => {
        resolveSharedFetchStarted = resolve
      })

      httpSources.set(
        `${entrySharedUrl}?lazy-retry=1`,
        `import { val } from "./ChildShared.js"; globalThis.${sharedEntryKey} += 1; export const entryVal = val + 10;`,
      )
      httpSources.set(
        `${childSharedUrl}?lazy-retry=1`,
        `globalThis.${sharedChildKey} += 1; export const val = 32;`,
      )

      const sharedEntryBlobs = makeBlobHelpers()
      const sharedEntryDeps = {
        origin,
        recoveredMap: new Map<string, string>(),
        inFlightRecoveries: new Map<string, Promise<string>>(),
        createObjectURL: sharedEntryBlobs.createObjectURL,
        revokeObjectURL: sharedEntryBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          if (url.startsWith(`${entrySharedUrl}?lazy-retry=`)) {
            sharedEntryFetches += 1
            if (sharedEntryFetches === 1) {
              resolveSharedFetchStarted()
              await withTimeout(sharedFetchGate, 2000, 'Timed out waiting to release shared entry fetch')
            }
          }
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: (url: string) => import(url),
      }

      const sharedP1 = importModuleWithRetry(entrySharedUrl, 1, sharedEntryDeps)
      await withTimeout(sharedFetchStarted, 2000, 'Shared entry fetch did not start')
      const sharedP2 = importModuleWithRetry(entrySharedUrl, 1, sharedEntryDeps)
      releaseSharedFetch()

      const [sharedM1, sharedM2] = await withTimeout(
        Promise.all([sharedP1, sharedP2]),
        2000,
        'Concurrent shared entry recovery timed out',
      ) as Array<{ entryVal: number }>
      const sharedM3 = await withTimeout(
        importModuleWithRetry(entrySharedUrl, 2, sharedEntryDeps),
        2000,
        'Cached entry retry timed out',
      ) as { entryVal: number }

      assert.equal(sharedM1.entryVal, 42)
      assert.strictEqual(sharedM1, sharedM2)
      assert.strictEqual(sharedM2, sharedM3)
      assert.equal(sharedEntryFetches, 1)
      assert.equal(scope[sharedEntryKey], 1)
      assert.equal(scope[sharedChildKey], 1)
      assert.deepEqual(sharedEntryBlobs.revoked.sort(), [...sharedEntryBlobs.created].sort())

      // 5. Rejects non-JS/HTML fallback responses cleanly and revokes Blobs even when Blob evaluation rejects
      const htmlRevoked: string[] = []
      await assert.rejects(
        () => importModuleWithRetry(`${origin}/assets/MissingHtml.js`, 2, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          createObjectURL: () => 'data:text/javascript,export default 1',
          revokeObjectURL: url => htmlRevoked.push(url),
          fetchFn: async () => new Response('<html>404</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
          importModule: url => import(url),
        }),
        /Unexpected module content-type/,
      )
      assert.deepEqual(htmlRevoked, [])

      const evalBoomEntryUrl = `${origin}/assets/BoomEntry.js`
      const evalErrBlobs = makeBlobHelpers()
      await assert.rejects(
        () => importModuleWithRetry(evalBoomEntryUrl, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          createObjectURL: evalErrBlobs.createObjectURL,
          revokeObjectURL: evalErrBlobs.revokeObjectURL,
          fetchFn: async () => new Response('throw new Error("eval boom");', {
            status: 200,
            headers: { 'content-type': 'text/javascript' },
          }),
          importModule: url => import(url),
        }),
        /eval boom/,
      )
      assert.equal(evalErrBlobs.created.length, 1)
      assert.deepEqual(evalErrBlobs.revoked, evalErrBlobs.created)

      // MUST_FIX 4: Ordinary evaluation exceptions when retrying busted entry URLs must NOT trigger Blob re-execution.
      const evalNoReplayUrl = `${origin}/assets/NoReplayEval.js`
      const evalNoReplayKey = '__valaxyLazyNoReplayEvalCount__'
      scope[evalNoReplayKey] = 0
      httpSources.set(
        `${evalNoReplayUrl}?lazy-retry=1`,
        `globalThis.${evalNoReplayKey} += 1; throw new Error("App runtime evaluation failure 404");`,
      )
      const noReplayBlobs = makeBlobHelpers()
      let fetchCalledForEvalErr = false
      await assert.rejects(
        () => importModuleWithRetry(evalNoReplayUrl, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          createObjectURL: noReplayBlobs.createObjectURL,
          revokeObjectURL: noReplayBlobs.revokeObjectURL,
          fetchFn: async () => {
            fetchCalledForEvalErr = true
            return new Response(`globalThis.${evalNoReplayKey} += 1;`, {
              status: 200,
              headers: { 'content-type': 'text/javascript' },
            })
          },
          importModule: url => import(url),
        }),
        /App runtime evaluation failure 404/,
      )
      assert.equal(scope[evalNoReplayKey], 1)
      assert.equal(fetchCalledForEvalErr, false)
      assert.equal(noReplayBlobs.created.length, 0)
      delete scope[evalNoReplayKey]

      // MUST_FIX 4 (Round 11): Generic API TypeError('Failed to fetch') and application errors mentioning HTTP/503 must NOT enter Blob recovery.
      for (const appErr of [
        new TypeError('Failed to fetch'),
        new Error('HTTP error 503 from config API'),
      ]) {
        let bareAppFetchCalled = false
        const bareAppBlobs = makeBlobHelpers()
        await assert.rejects(
          () => importModuleWithRetry(`${origin}/assets/BareAppErr-${appErr.message.length}.js`, 1, {
            origin,
            recoveredMap: new Map(),
            inFlightRecoveries: new Map(),
            createObjectURL: bareAppBlobs.createObjectURL,
            revokeObjectURL: bareAppBlobs.revokeObjectURL,
            fetchFn: async () => {
              bareAppFetchCalled = true
              return new Response('export const x = 1;', { status: 200, headers: { 'content-type': 'text/javascript' } })
            },
            importModule: async () => {
              throw appErr
            },
          }),
          err => err === appErr,
        )
        assert.equal(bareAppFetchCalled, false)
        assert.equal(bareAppBlobs.created.length, 0)
      }

      // 6. Extensionless same-origin static re-exports recover cleanly, and broken re-exports never execute leaf side effects.
      const extensionlessEntryUrl = `${origin}/assets/EntryExtensionless.js`
      const extensionlessLeafUrl = `${origin}/api/extensionless-leaf`
      httpSources.set(`${extensionlessLeafUrl}?lazy-retry=1`, 'export const leafValue = 99;')
      httpSources.set(`${extensionlessEntryUrl}?lazy-retry=1`, 'export { leafValue } from "../api/extensionless-leaf";')
      const extensionlessBlobs = makeBlobHelpers()
      const extensionlessMod = await importModuleWithRetry(extensionlessEntryUrl, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        createObjectURL: extensionlessBlobs.createObjectURL,
        revokeObjectURL: extensionlessBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: url => import(url),
      }) as { leafValue: number }
      assert.equal(extensionlessMod.leafValue, 99)
      assert.deepEqual(extensionlessBlobs.revoked.sort(), [...extensionlessBlobs.created].sort())

      const sideEffectKey = '__valaxyLazyTestMissingExportLeafRuns__'
      scope[sideEffectKey] = 0
      const poisonedLeafUrl = `${origin}/assets/PoisonedSideEffectLeaf.js`
      const missingExportEntryUrl = `${origin}/assets/MissingExportEntry.js`
      await assert.rejects(() => import(poisonedLeafUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${poisonedLeafUrl}?lazy-retry=1`, `globalThis.${sideEffectKey} += 1; export const present = 1;`)
      httpSources.set(`${missingExportEntryUrl}?lazy-retry=1`, 'export { missing } from "./PoisonedSideEffectLeaf.js";')
      const missingExportBlobs = makeBlobHelpers()
      const missingExportRecovered = new Map<string, string>()
      await assert.rejects(
        () => importModuleWithRetry(missingExportEntryUrl, 1, {
          origin,
          recoveredMap: missingExportRecovered,
          inFlightRecoveries: new Map(),
          createObjectURL: missingExportBlobs.createObjectURL,
          revokeObjectURL: missingExportBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: url => import(url),
        }),
        /does not provide an export|SyntaxError/,
      )
      assert.equal(scope[sideEffectKey], 0)
      assert.equal(missingExportRecovered.size, 0)
      assert.deepEqual(missingExportBlobs.revoked.sort(), [...missingExportBlobs.created].sort())

      // Healthy canonical leaf imported with missing export must also fail link BEFORE executing side effects.
      const healthySideEffectKey = '__valaxyLazyTestHealthyLeafMissingExportRuns__'
      scope[healthySideEffectKey] = 0
      const healthyNoEffectLeafUrl = `${origin}/assets/HealthyNoEffectLeaf.js`
      const triggerBlobSiblingUrl = `${origin}/assets/TriggerBlobSibling.js`
      const entryHealthyMissingUrl = `${origin}/assets/EntryHealthyMissing.js`
      httpSources.set(healthyNoEffectLeafUrl, `globalThis.${healthySideEffectKey} += 1; export const present = 1;`)
      httpSources.set(`${healthyNoEffectLeafUrl}?lazy-retry=1`, `globalThis.${healthySideEffectKey} += 1; export const present = 1;`)
      await assert.rejects(() => import(triggerBlobSiblingUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${triggerBlobSiblingUrl}?lazy-retry=1`, 'export const siblingOk = 2;')
      httpSources.set(
        `${entryHealthyMissingUrl}?lazy-retry=1`,
        'import { siblingOk } from "./TriggerBlobSibling.js"; export { missing } from "./HealthyNoEffectLeaf.js"; export { siblingOk };',
      )
      const healthyMissingBlobs = makeBlobHelpers()
      const healthyMissingRecovered = new Map<string, string>()
      await assert.rejects(
        () => importModuleWithRetry(entryHealthyMissingUrl, 1, {
          origin,
          recoveredMap: healthyMissingRecovered,
          inFlightRecoveries: new Map(),
          createObjectURL: healthyMissingBlobs.createObjectURL,
          revokeObjectURL: healthyMissingBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: url => import(url),
        }),
        /does not provide an export|SyntaxError/,
      )
      assert.equal(scope[healthySideEffectKey], 0)
      assert.equal(healthyMissingRecovered.size, 0)
      assert.deepEqual(healthyMissingBlobs.revoked.sort(), [...healthyMissingBlobs.created].sort())

      // MUST_FIX 3 (Round 19): Import-map SRI metadata is verified during Blob recovery and cache-busted bypass is suppressed.
      const sriDepUrl = `${origin}/assets/SriDep.js`
      const sriEntryUrl = `${origin}/assets/SriEntry.js`
      const sriDepSource = 'export const secret = 77;'
      const sriEntrySource = 'import { secret } from "./SriDep.js"; export const ans = secret + 1;'
      const sriDepDigest = `sha256-${createHash('sha256').update(sriDepSource).digest('base64')}`
      const sriEntryDigest = `sha256-${createHash('sha256').update(sriEntrySource).digest('base64')}`
      httpSources.set(`${sriDepUrl}?lazy-retry=1`, sriDepSource)
      httpSources.set(`${sriEntryUrl}?lazy-retry=1`, sriEntrySource)

      const sriDoc = {
        baseURI: `${origin}/`,
        getElementsByTagName(tag: string) {
          if (tag === 'script') {
            return [{
              type: 'importmap',
              getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
              textContent: JSON.stringify({
                integrity: {
                  './assets/SriDep.js': sriDepDigest,
                  './assets/SriEntry.js': sriEntryDigest,
                },
              }),
            }] as unknown as HTMLCollectionOf<HTMLScriptElement>
          }
          return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      } as unknown as Document

      const sriImportedUrls: string[] = []
      const sriBlobs = makeBlobHelpers()
      const sriOkMod = await importModuleWithRetry(sriEntryUrl, 1, {
        origin,
        doc: sriDoc,
        integrityMap: {
          [sriEntryUrl]: sriEntryDigest,
          [sriDepUrl]: sriDepDigest,
        },
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        initialFailedDepUrls: [sriDepUrl],
        createObjectURL: sriBlobs.createObjectURL,
        revokeObjectURL: sriBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: async (url: string) => {
          sriImportedUrls.push(url)
          return await import(url)
        },
      }) as { ans: number }
      assert.equal(sriOkMod.ans, 78)
      assert.equal(sriImportedUrls.some(url => url.includes('lazy-retry=')), false)

      httpSources.set(`${sriEntryUrl}?lazy-retry=2`, sriEntrySource)
      httpSources.set(`${sriDepUrl}?lazy-retry=2`, 'globalThis.__tamperedDepRan = true; export const secret = 999;')
      const tamperedBlobs = makeBlobHelpers()
      await assert.rejects(
        () => importModuleWithRetry(sriEntryUrl, 2, {
          origin,
          doc: sriDoc,
          integrityMap: {
            [sriEntryUrl]: sriEntryDigest,
            [sriDepUrl]: sriDepDigest,
          },
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          initialFailedDepUrls: [sriDepUrl],
          createObjectURL: tamperedBlobs.createObjectURL,
          revokeObjectURL: tamperedBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: async url => await import(url),
        }),
        /integrity/i,
      )
      assert.equal(scope.__tamperedDepRan, undefined)

      // MUST_FIX 1 (Round 20 & Round 21): Captured import-map SRI survives `<script type="importmap">` removal when backed by authoritative integrityMap,
      // while unknown policy in a DOM document without authoritative integrityMap refuses cache-busted/Blob recovery (`RecoveryFallbackToCanonicalError`).
      let removedScriptAttached = true
      const removedScriptEl = {
        type: 'importmap',
        getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
        textContent: JSON.stringify({
          integrity: {
            './assets/SriDep.js': sriDepDigest,
            './assets/SriEntry.js': sriEntryDigest,
          },
        }),
      }
      const sriRemovedDoc = {
        baseURI: `${origin}/`,
        getElementsByTagName(tag: string) {
          if (tag === 'script' && removedScriptAttached)
            return [removedScriptEl] as unknown as HTMLCollectionOf<HTMLScriptElement>
          return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      } as unknown as Document

      captureDocumentImportMapState(sriRemovedDoc, origin)
      removedScriptAttached = false
      let unknownPolicyImports = 0
      await assert.rejects(
        () => importModuleWithRetry(sriEntryUrl, 3, {
          origin,
          doc: sriRemovedDoc,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          initialFailedDepUrls: [sriDepUrl],
          importModule: async () => {
            unknownPolicyImports += 1
            return {}
          },
        }),
        /Cannot verify module integrity policy/i,
      )

      // R21 M1: Completed AND in-flight recoveries validate integrity hashes across entry & deps before reuse.
      const sriSharedEntry = `${origin}/assets/SriSharedEntry.js`
      const sriSharedDep = `${origin}/assets/SriSharedDep.js`
      const sriDepSrc = 'export const val = "sri-dep-ok";'
      const sriEntrySrc = 'import { val } from "./SriSharedDep.js"; export const res = val;'
      const sriDepHash = `sha256-${createHash('sha256').update(sriDepSrc).digest('base64')}`
      const sriEntryHash = `sha256-${createHash('sha256').update(sriEntrySrc).digest('base64')}`
      const sriWrongHash = `sha256-${createHash('sha256').update('wrong-payload').digest('base64')}`
      httpSources.set(`${sriSharedEntry}?lazy-retry=1`, sriEntrySrc)
      httpSources.set(`${sriSharedDep}?lazy-retry=1`, sriDepSrc)
      await assert.rejects(() => import(sriSharedDep), /Failed to fetch dynamically imported module/)
      const sharedPolicyRecovered = new Map<string, string>()
      const sharedPolicyInFlight = new Map<string, Promise<string>>()
      const policyBlobs = makeBlobHelpers()
      const basePolicyDeps = {
        origin,
        recoveredMap: sharedPolicyRecovered,
        inFlightRecoveries: sharedPolicyInFlight,
        terminalErrors: new Map<string, unknown>(),
        initialFailedDepUrls: [sriSharedDep],
        createObjectURL: policyBlobs.createObjectURL,
        revokeObjectURL: policyBlobs.revokeObjectURL,
        importModule: async (url: string) => await import(url),
      }
      let releaseConcurrentDep!: () => void
      const concurrentDepGate = new Promise<void>((res) => {
        releaseConcurrentDep = res
      })
      const policyModA = importModuleWithRetry(sriSharedEntry, 1, {
        ...basePolicyDeps,
        integrityMap: { [sriSharedEntry]: sriEntryHash, [sriSharedDep]: sriDepHash },
        fetchFn: async (url: string) => {
          if (url.startsWith(`${sriSharedDep}?`))
            await concurrentDepGate
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
      })
      const policyModB = importModuleWithRetry(sriSharedEntry, 1, {
        ...basePolicyDeps,
        integrityMap: { [sriSharedEntry]: sriEntryHash, [sriSharedDep]: sriWrongHash },
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
      })
      releaseConcurrentDep()
      assert.equal((await policyModA as { res: string }).res, 'sri-dep-ok')
      await assert.rejects(() => policyModB, /Subresource integrity check failed/i)
      // Sequential second caller with mismatched entry or dep hash is ALSO rejected instead of hitting cache.
      await assert.rejects(
        () => importModuleWithRetry(sriSharedEntry, 1, {
          ...basePolicyDeps,
          integrityMap: { [sriSharedEntry]: sriEntryHash, [sriSharedDep]: sriWrongHash },
          fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
        }),
        /Subresource integrity check failed/i,
      )
      assert.equal(unknownPolicyImports, 0)

      httpSources.set(`${sriEntryUrl}?lazy-retry=3`, sriEntrySource)
      httpSources.set(`${sriDepUrl}?lazy-retry=3`, sriDepSource)
      const removedBlobs = makeBlobHelpers()
      const removedMod = await importModuleWithRetry(sriEntryUrl, 3, {
        origin,
        doc: sriRemovedDoc,
        integrityMap: {
          [sriEntryUrl]: sriEntryDigest,
          [sriDepUrl]: sriDepDigest,
        },
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        initialFailedDepUrls: [sriDepUrl],
        createObjectURL: removedBlobs.createObjectURL,
        revokeObjectURL: removedBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: async url => await import(url),
      }) as { ans: number }
      assert.equal(removedMod.ans, 78)

      const driftedDoc = {
        baseURI: `${origin}/`,
        getElementsByTagName(tag: string) {
          if (tag === 'script') {
            return [{
              type: 'importmap',
              getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
              textContent: JSON.stringify({ integrity: { './assets/Drift.js': 'sha256-aaaa' } }),
            }] as unknown as HTMLCollectionOf<HTMLScriptElement>
          }
          return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      } as unknown as Document
      captureDocumentImportMapState(driftedDoc, origin)
      ;(driftedDoc as { baseURI: string }).baseURI = `${origin}/posts/after-push/`
      await assert.rejects(
        () => importModuleWithRetry(`${origin}/assets/Other.js`, 1, {
          origin,
          doc: {
            baseURI: `${origin}/`,
            ...(() => {
              let phase = 0
              return {
                getElementsByTagName(tag: string) {
                  if (tag === 'script' && phase > 0) {
                    return [{
                      type: 'importmap',
                      getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
                      textContent: JSON.stringify({ integrity: { './DriftRelative.js': sriEntryDigest } }),
                    }] as unknown as HTMLCollectionOf<HTMLScriptElement>
                  }
                  return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
                },
                advance() {
                  phase = 1
                },
              }
            })(),
          } as unknown as Document,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          importModule: async () => {
            throw new Error('Should not run unchecked import')
          },
        }),
        /Failed|Should not run unchecked import|integrity/i,
      )
      // Base drift between initial capture and later relative integrity script fails closed cleanly:
      const driftDocState = {
        baseURI: `${origin}/`,
        scripts: [] as unknown[],
        getElementsByTagName(tag: string) {
          return (tag === 'script' ? this.scripts : []) as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      }
      captureDocumentImportMapState(driftDocState as unknown as Document, origin)
      driftDocState.baseURI = `${origin}/posts/new-base/`
      driftDocState.scripts = [{
        type: 'importmap',
        getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
        textContent: JSON.stringify({ integrity: { './RelativeTarget.js': sriEntryDigest } }),
      }]
      await assert.rejects(
        () => importModuleWithRetry(`${origin}/assets/Other2.js`, 1, {
          origin,
          doc: driftDocState as unknown as Document,
          integrityMap: {},
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          importModule: async () => ({}),
        }),
        /Cannot verify module integrity policy/i,
      )

      // MUST_FIX 4 (Round 20 & Round 21): Different entries importing the same recovered failing dependency do NOT replay its initializer,
      // even when the initializer throws a `SyntaxError` at top level.
      const sharedFailKey = '__valaxyLazySharedFailDepRuns__'
      scope[sharedFailKey] = 0
      const sharedFailDepUrl = `${origin}/assets/SharedEvalFailDep.js`
      const entrySharedDepAUrl = `${origin}/assets/EntrySharedFailA.js`
      const entrySharedDepBUrl = `${origin}/assets/EntrySharedFailB.js`
      await assert.rejects(() => import(sharedFailDepUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${sharedFailDepUrl}?lazy-retry=1`, `globalThis.${sharedFailKey} += 1; throw new Error("shared dep eval boom"); export const x = 1;`)
      httpSources.set(`${entrySharedDepAUrl}?lazy-retry=1`, 'import { x } from "./SharedEvalFailDep.js"; export const a = x;')
      httpSources.set(`${entrySharedDepBUrl}?lazy-retry=1`, 'import { x } from "./SharedEvalFailDep.js"; export const b = x;')
      const sharedEvalRecovered = new Map<string, string>()
      const sharedEvalInFlight = new Map<string, Promise<string>>()
      const sharedEvalTerminal = new Map<string, unknown>()
      const sharedEvalBlobs = makeBlobHelpers()
      const sharedEvalDeps = {
        origin,
        recoveredMap: sharedEvalRecovered,
        inFlightRecoveries: sharedEvalInFlight,
        terminalErrors: sharedEvalTerminal,
        initialFailedDepUrls: [sharedFailDepUrl],
        createObjectURL: sharedEvalBlobs.createObjectURL,
        revokeObjectURL: sharedEvalBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: async (url: string) => await import(url),
      }
      await assert.rejects(() => importModuleWithRetry(entrySharedDepAUrl, 1, sharedEvalDeps), /shared dep eval boom/)
      assert.equal(scope[sharedFailKey], 1)
      await assert.rejects(() => importModuleWithRetry(entrySharedDepAUrl, 2, sharedEvalDeps), /shared dep eval boom/)
      await assert.rejects(() => importModuleWithRetry(entrySharedDepBUrl, 1, sharedEvalDeps), /shared dep eval boom/)
      assert.equal(scope[sharedFailKey], 1)

      const syntaxFailKey = '__valaxyLazySharedSyntaxFailRuns__'
      scope[syntaxFailKey] = 0
      const syntaxFailDepUrl = `${origin}/assets/SharedSyntaxEvalFailDep.js`
      const entrySyntaxDepAUrl = `${origin}/assets/EntrySyntaxFailA.js`
      const entrySyntaxDepBUrl = `${origin}/assets/EntrySyntaxFailB.js`
      await assert.rejects(() => import(syntaxFailDepUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${syntaxFailDepUrl}?lazy-retry=1`, `globalThis.${syntaxFailKey} += 1; throw new SyntaxError("shared dep syntax boom"); export const x = 1;`)
      httpSources.set(`${entrySyntaxDepAUrl}?lazy-retry=1`, 'import { x } from "./SharedSyntaxEvalFailDep.js"; export const a = x;')
      httpSources.set(`${entrySyntaxDepBUrl}?lazy-retry=1`, 'import { x } from "./SharedSyntaxEvalFailDep.js"; export const b = x;')
      const syntaxEvalDeps = {
        ...sharedEvalDeps,
        recoveredMap: new Map<string, string>(),
        inFlightRecoveries: new Map<string, Promise<string>>(),
        terminalErrors: new Map<string, unknown>(),
        initialFailedDepUrls: [syntaxFailDepUrl],
      }
      await assert.rejects(() => importModuleWithRetry(entrySyntaxDepAUrl, 1, syntaxEvalDeps), /shared dep syntax boom/)
      assert.equal(scope[syntaxFailKey], 1)
      await assert.rejects(() => importModuleWithRetry(entrySyntaxDepBUrl, 1, syntaxEvalDeps), /shared dep syntax boom/)
      assert.equal(scope[syntaxFailKey], 1)

      // R21 M4: When a sibling throws while a TLA dependency wrapper is still awaiting its child TLA,
      // the waiting wrapper keeps its identity so retrying from a second entry runs it only once.
      const tlaSlowKey = '__valaxyLazyTlaSlowGate__'
      const tlaParentRunsKey = '__valaxyLazyTlaParentRuns__'
      scope[tlaParentRunsKey] = 0
      let releaseTlaSlow!: () => void
      scope[tlaSlowKey] = new Promise<void>((res) => {
        releaseTlaSlow = res
      })
      const tlaSlowChildUrl = `${origin}/assets/TlaSlowChild.js`
      const tlaWaitingParentUrl = `${origin}/assets/TlaWaitingParent.js`
      const tlaThrowSiblingUrl = `${origin}/assets/TlaThrowSibling.js`
      const tlaEntryAUrl = `${origin}/assets/TlaEntryA.js`
      const tlaEntryBUrl = `${origin}/assets/TlaEntryB.js`
      await assert.rejects(() => import(tlaWaitingParentUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${tlaSlowChildUrl}?lazy-retry=1`, `await globalThis.${tlaSlowKey}; export const v = 7;`)
      httpSources.set(`${tlaWaitingParentUrl}?lazy-retry=1`, `import { v } from "./TlaSlowChild.js"; globalThis.${tlaParentRunsKey} += 1; export const val = v;`)
      httpSources.set(`${tlaThrowSiblingUrl}?lazy-retry=1`, 'throw new Error("tla sibling boom"); export const s = 1;')
      httpSources.set(`${tlaEntryAUrl}?lazy-retry=1`, 'import { val } from "./TlaWaitingParent.js"; import { s } from "./TlaThrowSibling.js"; export const a = val + s;')
      httpSources.set(`${tlaEntryBUrl}?lazy-retry=1`, 'import { val } from "./TlaWaitingParent.js"; export const b = val;')
      const tlaDeps = {
        ...sharedEvalDeps,
        recoveredMap: new Map<string, string>(),
        inFlightRecoveries: new Map<string, Promise<string>>(),
        terminalErrors: new Map<string, unknown>(),
        initialFailedDepUrls: [tlaWaitingParentUrl],
      }
      await assert.rejects(() => importModuleWithRetry(tlaEntryAUrl, 1, tlaDeps), /tla sibling boom/)
      releaseTlaSlow()
      await new Promise(resolve => setTimeout(resolve, 25))
      assert.equal(scope[tlaParentRunsKey], 1)
      const tlaBMod = await importModuleWithRetry(tlaEntryBUrl, 1, tlaDeps) as { b: number }
      assert.equal(tlaBMod.b, 7)
      assert.equal(scope[tlaParentRunsKey], 1)

      // R21 M5 + R23 #4: `resolveEntryUrlWithImportMap` returns `null` for blocked, cross-origin,
      // invalid import-map addresses, or omitted `loaderBaseUrl` with scoped import maps.
      const importMapBlockedDoc = {
        getElementsByTagName: (tag: string) => tag.toLowerCase() === 'script'
          ? [{
              type: 'importmap',
              textContent: JSON.stringify({
                imports: {
                  [`${origin}/assets/blocked-entry.js`]: null,
                  [`${origin}/assets/cdn-entry.js`]: 'https://cdn.example.com/cdn-entry.js',
                  [`${origin}/assets/invalid-addr-entry.js`]: 'bare-invalid-address',
                },
                scopes: {
                  [`${origin}/sub/`]: {
                    [`${origin}/assets/widgets.js`]: `${origin}/assets/widgets-scoped.js`,
                  },
                },
              }),
            }]
          : [],
      } as unknown as Document
      assert.equal(resolveEntryUrlWithImportMap(`${origin}/assets/blocked-entry.js`, origin, origin, importMapBlockedDoc), null)
      assert.equal(resolveEntryUrlWithImportMap(`${origin}/assets/cdn-entry.js`, origin, origin, importMapBlockedDoc), null)
      assert.equal(resolveEntryUrlWithImportMap(`${origin}/assets/invalid-addr-entry.js`, origin, origin, importMapBlockedDoc), null)
      assert.equal(resolveEntryUrlWithImportMap(`${origin}/assets/widgets.js`, undefined, origin, importMapBlockedDoc), null)

      // R23 #1: Native retry of entry does NOT satisfy a stricter caller with dependency SRI hashes;
      // healthy canonical dependency with SRI hash is verified by bytes; concurrent policies isolate rejections.
      const r23M1Entry = `${origin}/assets/R23M1Entry.js`
      const r23M1Dep = `${origin}/assets/R23M1Dep.js`
      const r23M1DepSrc = 'export const v = "r23-m1-ok";'
      const r23M1DepHash = `sha256-${createHash('sha256').update(r23M1DepSrc).digest('base64')}`
      const r23M1Recovered = new Map<string, string>()
      const r23M1InFlight = new Map<string, Promise<string>>()
      httpSources.set(`${r23M1Entry}?lazy-retry=1`, 'import { v } from "./R23M1Dep.js"; export const res = v;')
      httpSources.set(`${r23M1Dep}?lazy-retry=1`, 'export const v = "tampered-dep";')
      const r23Blobs = makeBlobHelpers()
      await assert.doesNotReject(() => importModuleWithRetry(r23M1Entry, 1, {
        origin,
        recoveredMap: r23M1Recovered,
        inFlightRecoveries: r23M1InFlight,
        createObjectURL: r23Blobs.createObjectURL,
        revokeObjectURL: r23Blobs.revokeObjectURL,
        fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
        importModule: async (url: string) => {
          if (url === `${r23M1Entry}?lazy-retry=1`)
            return { res: 'native-unverified' }
          throw new TypeError(`Failed to fetch: ${url}`)
        },
      }))
      await assert.rejects(
        () => importModuleWithRetry(r23M1Entry, 1, {
          origin,
          recoveredMap: r23M1Recovered,
          inFlightRecoveries: r23M1InFlight,
          integrityMap: { [r23M1Entry]: `sha256-${createHash('sha256').update('import { v } from "./R23M1Dep.js"; export const res = v;').digest('base64')}`, [r23M1Dep]: r23M1DepHash },
          createObjectURL: r23Blobs.createObjectURL,
          revokeObjectURL: r23Blobs.revokeObjectURL,
          fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
          importModule: async url => await import(url),
        }),
        /Subresource integrity check failed/i,
      )

      // R24 #5: Redirect SRI check uses original raw bytes with distinct entry SHA-256 vs redirect SHA-384 digests.
      const bomEntry = `${origin}/assets/BomEntry.js`
      const bomRedirected = `${origin}/assets/BomRedirected.js`
      const bomRawBytes = new Uint8Array([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode('export const bomOk = true;')])
      const bomEntrySha256 = `sha256-${createHash('sha256').update(bomRawBytes).digest('base64')}`
      const bomRedirectSha384 = `sha384-${createHash('sha384').update(bomRawBytes).digest('base64')}`
      const bomBlobs = makeBlobHelpers()
      const bomMod = await importModuleWithRetry(bomEntry, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        integrityMap: { [bomEntry]: bomEntrySha256, [bomRedirected]: bomRedirectSha384 },
        createObjectURL: bomBlobs.createObjectURL,
        revokeObjectURL: bomBlobs.revokeObjectURL,
        fetchFn: async () => ({
          ok: true,
          status: 200,
          type: 'basic',
          url: `${bomRedirected}?lazy-retry=1`,
          headers: new Headers({ 'content-type': 'text/javascript' }),
          arrayBuffer: async () => bomRawBytes.buffer,
          text: async () => new TextDecoder().decode(bomRawBytes),
        } as unknown as Response),
        importModule: async url => await import(url),
      }) as { bomOk: boolean }
      assert.equal(bomMod.bomOk, true)
      await assert.rejects(
        () => importModuleWithRetry(bomEntry, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          integrityMap: { [bomEntry]: bomEntrySha256, [bomRedirected]: 'sha384-WrongRedirectDigest' },
          createObjectURL: bomBlobs.createObjectURL,
          revokeObjectURL: bomBlobs.revokeObjectURL,
          fetchFn: async () => ({
            ok: true,
            status: 200,
            type: 'basic',
            url: `${bomRedirected}?lazy-retry=1`,
            headers: new Headers({ 'content-type': 'text/javascript' }),
            arrayBuffer: async () => bomRawBytes.buffer,
            text: async () => new TextDecoder().decode(bomRawBytes),
          } as unknown as Response),
          importModule: async url => await import(url),
        }),
        /Subresource integrity check failed/i,
      )

      // R24 #1 + R25 #1: Transitive `entry -> middle -> leaf` verifies leaf SRI hash; unverified canonical reuse under SRI
      // declines recovery cleanly unless recovered as Blob, while unhashed canonical deps preserve exact Symbol identity.
      const transLeafUrl = `${origin}/assets/TransLeaf.js`
      const transMiddleUrl = `${origin}/assets/TransMiddle.js`
      const transEntryUrl = `${origin}/assets/TransEntry.js`
      const transLeafSrc = 'export const leafVal = "verified-leaf";'
      const transMiddleSrc = 'import { leafVal } from "./TransLeaf.js"; export const midVal = leafVal;'
      const transEntrySrc = 'import { midVal } from "./TransMiddle.js"; export const out = midVal;'
      const transLeafHash = `sha256-${createHash('sha256').update(transLeafSrc).digest('base64')}`
      const transEntryHash = `sha256-${createHash('sha256').update(transEntrySrc).digest('base64')}`
      httpSources.set(`${transEntryUrl}?lazy-retry=1`, transEntrySrc)
      httpSources.set(`${transMiddleUrl}?lazy-retry=1`, transMiddleSrc)
      httpSources.set(`${transLeafUrl}?lazy-retry=1`, 'export const leafVal = "tampered-leaf";')
      await assert.rejects(
        () => importModuleWithRetry(transEntryUrl, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          integrityMap: { [transEntryUrl]: transEntryHash, [transLeafUrl]: transLeafHash },
          createObjectURL: bomBlobs.createObjectURL,
          revokeObjectURL: bomBlobs.revokeObjectURL,
          fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
          importModule: async url => await import(url),
        }),
        /Subresource integrity check failed/i,
      )
      httpSources.set(transMiddleUrl, transMiddleSrc)
      httpSources.set(transLeafUrl, 'export const leafVal = "stale-canonical-deployment";')
      httpSources.set(`${transLeafUrl}?lazy-retry=1`, transLeafSrc)
      // When canonical middle/leaf are not known-poisoned and leaf has a hash, recovery declines rather than fetching/executing unverified stale canonical bytes.
      const transImportedUrls: string[] = []
      await assert.rejects(
        () => importModuleWithRetry(transEntryUrl, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          integrityMap: { [transEntryUrl]: transEntryHash, [transLeafUrl]: transLeafHash },
          createObjectURL: bomBlobs.createObjectURL,
          revokeObjectURL: bomBlobs.revokeObjectURL,
          fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
          importModule: async (url: string) => {
            transImportedUrls.push(url)
            return await import(url)
          },
        }),
        RecoveryFallbackToCanonicalError,
      )
      assert.equal(transImportedUrls.includes(transMiddleUrl) || transImportedUrls.includes(transLeafUrl), false)
      // When leaf failed canonically (`initialFailedDepUrls: [transLeafUrl]`), Blob recovery hashes and executes verified bytes.
      const transValidMod = await importModuleWithRetry(transEntryUrl, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        initialFailedDepUrls: [transLeafUrl],
        integrityMap: { [transEntryUrl]: transEntryHash, [transLeafUrl]: transLeafHash },
        createObjectURL: bomBlobs.createObjectURL,
        revokeObjectURL: bomBlobs.revokeObjectURL,
        fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
        importModule: async url => await import(url),
      }) as { out: string }
      assert.equal(transValidMod.out, 'verified-leaf')

      // Legacy recoveredMap entry without transitive verification is ignored when integrityMap is supplied.
      const legacyOnlyMap = new Map<string, string>([[transEntryUrl, 'data:text/javascript,export%20const%20out%3D%22stale%22%3B']])
      const legacyOverrideMod = await importModuleWithRetry(transEntryUrl, 1, {
        origin,
        recoveredMap: legacyOnlyMap,
        inFlightRecoveries: new Map(),
        initialFailedDepUrls: [transLeafUrl],
        integrityMap: { [transLeafUrl]: transLeafHash },
        createObjectURL: bomBlobs.createObjectURL,
        revokeObjectURL: bomBlobs.revokeObjectURL,
        fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
        importModule: async url => await import(url),
      }) as { out: string }
      assert.equal(legacyOverrideMod.out, 'verified-leaf')

      // Already-loaded canonical dependency: declines when dep itself requires SRI verification,
      // and preserves exact Symbol singleton identity when only entry requires SRI verification.
      const singletonDepUrl = `${origin}/assets/CanonicalSingletonDep.js`
      const singletonEntryUrl = `${origin}/assets/CanonicalSingletonEntry.js`
      const singletonDepSrc = 'export const SHARED = Symbol("canon-singleton");'
      const singletonEntrySrc = 'import { SHARED } from "./CanonicalSingletonDep.js"; export { SHARED };'
      const singletonDepHash = `sha256-${createHash('sha256').update(singletonDepSrc).digest('base64')}`
      const singletonEntryHash = `sha256-${createHash('sha256').update(singletonEntrySrc).digest('base64')}`
      httpSources.set(singletonDepUrl, singletonDepSrc)
      httpSources.set(`${singletonDepUrl}?lazy-retry=1`, singletonDepSrc)
      httpSources.set(`${singletonEntryUrl}?lazy-retry=1`, singletonEntrySrc)
      const directSingletonMod = await import(singletonDepUrl) as { SHARED: symbol }
      await assert.rejects(
        () => importModuleWithRetry(singletonEntryUrl, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          integrityMap: { [singletonEntryUrl]: singletonEntryHash, [singletonDepUrl]: singletonDepHash },
          createObjectURL: bomBlobs.createObjectURL,
          revokeObjectURL: bomBlobs.revokeObjectURL,
          fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
          importModule: async url => await import(url),
        }),
        RecoveryFallbackToCanonicalError,
      )
      const recoveredSingletonMod = await importModuleWithRetry(singletonEntryUrl, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        integrityMap: { [singletonEntryUrl]: singletonEntryHash },
        createObjectURL: bomBlobs.createObjectURL,
        revokeObjectURL: bomBlobs.revokeObjectURL,
        fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
        importModule: async url => await import(url),
      }) as { SHARED: symbol }
      assert.equal(recoveredSingletonMod.SHARED, directSingletonMod.SHARED)

      // R26: Concurrent retries sharing a non-poisoned middle module whose leaf is poisoned recover and initialize the middle singleton once.
      {
        const r26ConcMidRunsKey = '__valaxyLazyR26ConcurrentMidRuns__'
        scope[r26ConcMidRunsKey] = 0
        const r26LeafUrl = `${origin}/assets/R26ConcLeaf.js`
        const r26MidUrl = `${origin}/assets/R26ConcMid.js`
        const r26EntryAUrl = `${origin}/assets/R26ConcEntryA.js`
        const r26EntryBUrl = `${origin}/assets/R26ConcEntryB.js`
        const r26LeafSrc = 'export const LEAF = "r26-conc-leaf";'
        const r26MidSrc = `import { LEAF } from "./R26ConcLeaf.js"; globalThis.${r26ConcMidRunsKey} += 1; export const SHARED = Symbol(LEAF);`
        const r26EntryASrc = 'import { SHARED } from "./R26ConcMid.js"; export { SHARED };'
        const r26EntryBSrc = 'import { SHARED } from "./R26ConcMid.js"; export { SHARED };'
        const r26LeafHash = `sha256-${createHash('sha256').update(r26LeafSrc).digest('base64')}`
        const r26EntryAHash = `sha256-${createHash('sha256').update(r26EntryASrc).digest('base64')}`
        const r26EntryBHash = `sha256-${createHash('sha256').update(r26EntryBSrc).digest('base64')}`
        httpSources.set(`${r26LeafUrl}?lazy-retry=1`, r26LeafSrc)
        httpSources.set(`${r26MidUrl}?lazy-retry=1`, r26MidSrc)
        httpSources.set(`${r26EntryAUrl}?lazy-retry=1`, r26EntryASrc)
        httpSources.set(`${r26EntryBUrl}?lazy-retry=1`, r26EntryBSrc)
        const r26Deps = {
          origin,
          recoveredMap: new Map<string, string>(),
          inFlightRecoveries: new Map<string, Promise<string>>(),
          initialFailedDepUrls: [r26LeafUrl],
          integrityMap: { [r26EntryAUrl]: r26EntryAHash, [r26EntryBUrl]: r26EntryBHash, [r26LeafUrl]: r26LeafHash },
          createObjectURL: bomBlobs.createObjectURL,
          revokeObjectURL: bomBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            if (url.startsWith(`${r26MidUrl}?lazy-retry=`))
              await new Promise(resolve => setTimeout(resolve, 10))
            return new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: async (url: string) => await import(url),
        }
        const [r26ModA, r26ModB] = await Promise.all([
          importModuleWithRetry(r26EntryAUrl, 1, r26Deps) as Promise<{ SHARED: symbol }>,
          importModuleWithRetry(r26EntryBUrl, 1, r26Deps) as Promise<{ SHARED: symbol }>,
        ])
        assert.equal(scope[r26ConcMidRunsKey], 1)
        assert.equal(r26ModA.SHARED, r26ModB.SHARED)
      }

      // R24 #2a: Reversed duplicate relative vs absolute keys produce distinct policy keys aligned with resolveModuleIntegrityPolicy.
      const mapOrderA = { '/assets/OrderDup.js': 'sha256-First', [`${origin}/assets/OrderDup.js`]: 'sha256-Second' }
      const mapOrderB = { [`${origin}/assets/OrderDup.js`]: 'sha256-Second', '/assets/OrderDup.js': 'sha256-First' }
      assert.equal(resolveModuleIntegrityPolicy(`${origin}/assets/OrderDup.js`, undefined, origin, mapOrderA).integrity, 'sha256-First')
      assert.equal(resolveModuleIntegrityPolicy(`${origin}/assets/OrderDup.js`, undefined, origin, mapOrderB).integrity, 'sha256-Second')
      assert.notEqual(
        getEffectiveIntegrityPolicyKey(mapOrderA, undefined, origin),
        getEffectiveIntegrityPolicyKey(mapOrderB, undefined, origin),
      )

      // R24 #3 + R25 #3: Real Node ESM missing-export link SyntaxError stays retryable while unavailable probe fails closed for throwing initializers.
      const nativeLinkDepUrl = `${origin}/assets/NativeLinkDep.js`
      const nativeLinkMissingUrl = `${origin}/assets/NativeLinkRetryEntry.js`
      const nativeLinkTerminal = new Map<string, unknown>()
      httpSources.set(nativeLinkDepUrl, 'export const presentExport = 1;')
      httpSources.set(`${nativeLinkMissingUrl}?lazy-retry=1`, 'import { missingExport } from "./NativeLinkDep.js"; export const ok = missingExport;')
      let nativeLinkErr: unknown
      await assert.rejects(
        async () => {
          try {
            return await importModuleWithRetry(nativeLinkMissingUrl, 1, {
              origin,
              recoveredMap: new Map(),
              inFlightRecoveries: new Map(),
              terminalErrors: nativeLinkTerminal,
              createObjectURL: bomBlobs.createObjectURL,
              revokeObjectURL: bomBlobs.revokeObjectURL,
              importModule: async url => await import(url),
              fetchFn: async (url: string) => new Response(httpSources.get(url) ?? '', { status: 200, headers: { 'content-type': 'text/javascript' } }),
            })
          }
          catch (err) {
            nativeLinkErr = err
            throw err
          }
        },
        SyntaxError,
      )
      assert.equal(isRetryableLinkError(nativeLinkErr), true)
      assert.equal(nativeLinkTerminal.has(nativeLinkMissingUrl), false)
      httpSources.set(`${nativeLinkMissingUrl}?lazy-retry=2`, 'import { presentExport } from "./NativeLinkDep.js"; export const ok = presentExport === 1;')
      const nativeRecovered = await importModuleWithRetry(nativeLinkMissingUrl, 2, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        terminalErrors: nativeLinkTerminal,
        createObjectURL: bomBlobs.createObjectURL,
        revokeObjectURL: bomBlobs.revokeObjectURL,
        importModule: async url => await import(url),
      }) as { ok: boolean }
      assert.equal(nativeRecovered.ok, true)

      const probeUnavailRunsKey = '__valaxyLazyR25ProbeUnavailableRuns__'
      scope[probeUnavailRunsKey] = 0
      const probeUnavailUrl = `${origin}/assets/ProbeUnavailableInitBoom.js`
      const probeUnavailTerminal = new Map<string, unknown>()
      httpSources.set(`${probeUnavailUrl}?lazy-retry=1`, `globalThis.${probeUnavailRunsKey} += 1; throw new SyntaxError("runtime init boom"); export const x = 1;`)
      httpSources.set(`${probeUnavailUrl}?lazy-retry=2`, `globalThis.${probeUnavailRunsKey} += 1; throw new SyntaxError("runtime init boom"); export const x = 1;`)
      const probeUnavailOpts = {
        origin,
        recoveredMap: new Map<string, string>(),
        inFlightRecoveries: new Map<string, Promise<string>>(),
        terminalErrors: probeUnavailTerminal,
        createObjectURL: undefined,
        importModule: async (url: string) => await import(url),
      }
      await assert.rejects(() => importModuleWithRetry(probeUnavailUrl, 1, probeUnavailOpts), /runtime init boom/)
      assert.equal(scope[probeUnavailRunsKey], 1)
      await assert.rejects(() => importModuleWithRetry(probeUnavailUrl, 2, probeUnavailOpts), /runtime init boom/)
      assert.equal(scope[probeUnavailRunsKey], 1)

      // R24 #4: Prefix import-map backtracking (`pkg/../feature.js`) is blocked per WHATWG URL containment.
      const prefixDoc = {
        baseURI: `${origin}/`,
        getElementsByTagName(tag: string) {
          if (tag === 'script') {
            return [{
              type: 'importmap',
              getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
              textContent: JSON.stringify({
                imports: {
                  'pkg/': '/vendor/pkg/',
                },
              }),
            }] as unknown as HTMLCollectionOf<HTMLScriptElement>
          }
          return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      } as unknown as Document
      const prefixSnapshot = captureDocumentImportMapState(prefixDoc, origin)!
      assert.deepEqual(resolveImportMapBareSpecifier('pkg/../feature.js', `${origin}/assets/app.js`, prefixSnapshot), {
        resolved: null,
        matched: true,
      })
      assert.deepEqual(resolveImportMapBareSpecifier('pkg/sub/../feature.js', `${origin}/assets/app.js`, prefixSnapshot), {
        resolved: `${origin}/vendor/pkg/feature.js`,
        matched: true,
      })

      // R23 #3: Canonical sibling throwing runtime `SyntaxError` while poisoned wrapper awaits healthy canonical TLA dep
      // still preserves the waiting wrapper's identity (runs once across entries).
      const canTlaSlowKey = '__valaxyLazyCanTlaSlowGate__'
      const canTlaParentRunsKey = '__valaxyLazyCanTlaParentRuns__'
      scope[canTlaParentRunsKey] = 0
      let releaseCanTlaSlow!: () => void
      scope[canTlaSlowKey] = new Promise<void>((res) => {
        releaseCanTlaSlow = res
      })
      const canTlaChildUrl = `${origin}/assets/CanTlaSlowChild.js`
      const canTlaWrapperUrl = `${origin}/assets/CanTlaWaitingParent.js`
      const canTlaThrowSiblingUrl = `${origin}/assets/CanTlaThrowSibling.js`
      const canTlaEntryAUrl = `${origin}/assets/CanTlaEntryA.js`
      const canTlaEntryBUrl = `${origin}/assets/CanTlaEntryB.js`
      httpSources.set(canTlaChildUrl, `await globalThis.${canTlaSlowKey}; export const v = 9;`)
      httpSources.set(`${canTlaChildUrl}?lazy-retry=1`, `await globalThis.${canTlaSlowKey}; export const v = 9;`)
      await assert.rejects(() => import(canTlaWrapperUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${canTlaWrapperUrl}?lazy-retry=1`, `import { v } from "./CanTlaSlowChild.js"; globalThis.${canTlaParentRunsKey} += 1; export const val = v;`)
      httpSources.set(canTlaThrowSiblingUrl, 'throw new SyntaxError("canonical sibling syntax boom"); export const s = 1;')
      httpSources.set(`${canTlaThrowSiblingUrl}?lazy-retry=1`, 'throw new SyntaxError("canonical sibling syntax boom"); export const s = 1;')
      httpSources.set(`${canTlaEntryAUrl}?lazy-retry=1`, 'import { val } from "./CanTlaWaitingParent.js"; import { s } from "./CanTlaThrowSibling.js"; export const a = val + s;')
      httpSources.set(`${canTlaEntryBUrl}?lazy-retry=1`, 'import { val } from "./CanTlaWaitingParent.js"; export const b = val;')
      const canTlaDeps = {
        ...sharedEvalDeps,
        recoveredMap: new Map<string, string>(),
        inFlightRecoveries: new Map<string, Promise<string>>(),
        terminalErrors: new Map<string, unknown>(),
        initialFailedDepUrls: [canTlaWrapperUrl],
      }
      await assert.rejects(() => importModuleWithRetry(canTlaEntryAUrl, 1, canTlaDeps), /canonical sibling syntax boom/)
      releaseCanTlaSlow()
      await new Promise(resolve => setTimeout(resolve, 25))
      assert.equal(scope[canTlaParentRunsKey], 1)
      const canTlaBMod = await importModuleWithRetry(canTlaEntryBUrl, 1, canTlaDeps) as { b: number }
      assert.equal(canTlaBMod.b, 9)
      assert.equal(scope[canTlaParentRunsKey], 1)

      // MUST_FIX 5 (Round 20 & Round 21): Bare specifiers preserve scoped import-map resolution in Blob recovery,
      // and chained import-map remapping over healthy canonical dependencies falls back to canonical path cleanly.
      const scopedEntryUrl = `${origin}/assets/scoped/ScopedConsumer.js`
      const scopedDepUrl = `${origin}/assets/scoped/dep-scoped.js`
      const globalDepUrl = `${origin}/assets/dep-global.js`
      httpSources.set(`${scopedEntryUrl}?lazy-retry=1`, 'import { source } from "dep"; export { source };')
      httpSources.set(`${scopedDepUrl}?lazy-retry=1`, 'export const source = "scoped-ok";')
      httpSources.set(`${globalDepUrl}?lazy-retry=1`, 'export const source = "wrong-global";')
      const scopedDoc = {
        baseURI: `${origin}/`,
        getElementsByTagName(tag: string) {
          if (tag === 'script') {
            return [{
              type: 'importmap',
              getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
              textContent: JSON.stringify({
                imports: { dep: './assets/dep-global.js' },
                scopes: {
                  './assets/scoped/': {
                    dep: './assets/scoped/dep-scoped.js',
                  },
                },
              }),
            }] as unknown as HTMLCollectionOf<HTMLScriptElement>
          }
          return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      } as unknown as Document
      const scopedMapBlobs = makeBlobHelpers()
      const scopedMapMod = await importModuleWithRetry(scopedEntryUrl, 1, {
        origin,
        doc: scopedDoc,
        integrityMap: {},
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        initialFailedDepUrls: [scopedDepUrl],
        createObjectURL: scopedMapBlobs.createObjectURL,
        revokeObjectURL: scopedMapBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: async url => await import(url),
      }) as { source: string }
      assert.equal(scopedMapMod.source, 'scoped-ok')

      const exactScopedEntryUrl = `${origin}/assets/scoped/ExactScopedConsumer.js`
      httpSources.set(`${exactScopedEntryUrl}?lazy-retry=1`, 'import { source } from "dep"; export { source };')
      const exactScopedDoc = {
        baseURI: `${origin}/`,
        getElementsByTagName(tag: string) {
          if (tag === 'script') {
            return [{
              type: 'importmap',
              getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
              textContent: JSON.stringify({
                imports: { dep: './assets/dep-global.js' },
                scopes: {
                  './assets/scoped/ExactScopedConsumer.js': {
                    dep: './assets/scoped/dep-scoped.js',
                  },
                },
              }),
            }] as unknown as HTMLCollectionOf<HTMLScriptElement>
          }
          return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      } as unknown as Document
      const exactScopedBlobs = makeBlobHelpers()
      const exactScopedMod = await importModuleWithRetry(exactScopedEntryUrl, 1, {
        origin,
        doc: exactScopedDoc,
        integrityMap: {},
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        createObjectURL: exactScopedBlobs.createObjectURL,
        revokeObjectURL: exactScopedBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: async url => await import(url),
      }) as { source: string }
      assert.equal(exactScopedMod.source, 'scoped-ok')

      // Chained import-map guard (R21 M5): importing bare "dep" mapped `./assets/chain-b.js` when `./assets/chain-b.js -> ./assets/chain-c.js`
      // refuses to rewrite healthy `./chain-b.js` twice.
      const chainEntryUrl = `${origin}/assets/chain-entry.js`
      const chainBUrl = `${origin}/assets/chain-b.js`
      const chainCUrl = `${origin}/assets/chain-c.js`
      httpSources.set(`${chainEntryUrl}?lazy-retry=1`, 'import { val } from "dep"; export { val };')
      httpSources.set(chainBUrl, 'export const val = "V1";')
      httpSources.set(chainCUrl, 'export const val = "V2";')
      const chainedDoc = {
        baseURI: `${origin}/`,
        getElementsByTagName(tag: string) {
          if (tag === 'script') {
            return [{
              type: 'importmap',
              getAttribute: (name: string) => name === 'type' ? 'importmap' : null,
              textContent: JSON.stringify({
                imports: {
                  'dep': './assets/chain-b.js',
                  './assets/chain-b.js': './assets/chain-c.js',
                },
              }),
            }] as unknown as HTMLCollectionOf<HTMLScriptElement>
          }
          return [] as unknown as HTMLCollectionOf<HTMLScriptElement>
        },
      } as unknown as Document
      await assert.rejects(
        () => importModuleWithRetry(chainEntryUrl, 1, {
          origin,
          doc: chainedDoc,
          integrityMap: {},
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          initialFailedDepUrls: [chainBUrl],
          createObjectURL: scopedMapBlobs.createObjectURL,
          revokeObjectURL: scopedMapBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: async url => await import(url),
        }),
        /Cannot prevent chained import-map resolution/i,
      )

      // MUST_FIX 1: Root-specific SyntaxError releases reservations with ReservationReleasedError so peers recover cleanly.
      const sharedDepUrl = `${origin}/assets/SharedReservationDep.js`
      const badDepUrl = `${origin}/assets/BadRootMissingDep.js`
      const rootBadUrl = `${origin}/assets/RootSpecificFailEntry.js`
      const rootGoodUrl = `${origin}/assets/RootHealthyPeerEntry.js`
      await assert.rejects(() => import(sharedDepUrl), /Failed to fetch dynamically imported module/)
      await assert.rejects(() => import(badDepUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${sharedDepUrl}?lazy-retry=1`, 'export const sharedVal = 42;')
      httpSources.set(`${badDepUrl}?lazy-retry=1`, 'export const validExport = 1;')
      httpSources.set(`${rootBadUrl}?lazy-retry=1`, 'import { sharedVal } from "./SharedReservationDep.js"; export { nonExistent } from "./BadRootMissingDep.js"; export { sharedVal };')
      httpSources.set(`${rootGoodUrl}?lazy-retry=1`, 'import { sharedVal } from "./SharedReservationDep.js"; export const total = sharedVal + 1;')

      let releaseBadRootLink!: () => void
      let markBadRootWaiting!: () => void
      const badRootWaitingOnDep = new Promise<void>((resolve) => {
        markBadRootWaiting = resolve
      })
      const badRootDepGate = new Promise<void>((resolve) => {
        releaseBadRootLink = resolve
      })
      const sharedInFlight = new Map<string, Promise<string>>()
      const sharedRecovered = new Map<string, string>()
      const concurrentBlobs = makeBlobHelpers()

      const badRootSettled = importModuleWithRetry(rootBadUrl, 1, {
        origin,
        recoveredMap: sharedRecovered,
        inFlightRecoveries: sharedInFlight,
        createObjectURL: concurrentBlobs.createObjectURL,
        revokeObjectURL: concurrentBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          if (url === `${badDepUrl}?lazy-retry=1`) {
            markBadRootWaiting()
            await badRootDepGate
          }
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: url => import(url),
      }).then(
        value => ({ status: 'fulfilled' as const, value }),
        reason => ({ status: 'rejected' as const, reason }),
      )

      await badRootWaitingOnDep
      assert.equal(sharedInFlight.has(sharedDepUrl), true)

      const goodRootSettled = importModuleWithRetry(rootGoodUrl, 1, {
        origin,
        recoveredMap: sharedRecovered,
        inFlightRecoveries: sharedInFlight,
        createObjectURL: concurrentBlobs.createObjectURL,
        revokeObjectURL: concurrentBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: url => import(url),
      }).then(
        value => ({ status: 'fulfilled' as const, value }),
        reason => ({ status: 'rejected' as const, reason }),
      )

      // Allow goodRoot to enter await pendingRecovery on SharedReservationDep before badRoot fails linking.
      await new Promise(resolve => setTimeout(resolve, 15))
      releaseBadRootLink()

      const [badResult, goodResult] = await Promise.all([badRootSettled, goodRootSettled])
      assert.equal(badResult.status, 'rejected')
      assert.match(String(badResult.reason), /does not provide an export|SyntaxError/)
      assert.equal(goodResult.status, 'fulfilled')
      assert.equal((goodResult.value as { total: number }).total, 43)
      assert.equal(sharedInFlight.size, 0)
      assert.deepEqual(concurrentBlobs.revoked.sort(), [...concurrentBlobs.created].sort())

      // SHOULD_FIX 1: URL-less fallback probes speculative siblings via synthetic link-probe Blobs without evaluating healthy siblings.
      const probeSideEffectKey = '__valaxyLazyProbeHealthySiblingRuns__'
      scope[probeSideEffectKey] = 0
      const probeHealthySiblingUrl = `${origin}/assets/ProbeHealthySibling.js`
      const probeUnrecoverableUrl = `${origin}/assets/ProbeUnrecoverableLeaf.js`
      const probeUrlLessEntry = `${origin}/assets/ProbeUrlLessFailEntry.js`
      httpSources.set(probeHealthySiblingUrl, `globalThis.${probeSideEffectKey} += 1; export const ok = 10;`)
      httpSources.set(`${probeHealthySiblingUrl}?lazy-retry=1`, `globalThis.${probeSideEffectKey} += 1; export const ok = 10;`)
      await assert.rejects(() => import(probeUnrecoverableUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${probeUrlLessEntry}?lazy-retry=1`, 'import { ok } from "./ProbeHealthySibling.js"; import { leaf } from "./ProbeUnrecoverableLeaf.js"; export const sum = ok + leaf;')

      const urlLessBlobs = makeBlobHelpers()
      await assert.rejects(
        () => importModuleWithRetry(probeUrlLessEntry, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: new Map(),
          createObjectURL: urlLessBlobs.createObjectURL,
          revokeObjectURL: urlLessBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: async (url: string) => {
            try {
              return await import(url)
            }
            catch (err) {
              // Simulate runtimes whose dynamic import fetch TypeError omits the failing dependency URL.
              if (err instanceof TypeError || /Failed to fetch dynamically imported module/i.test(String(err)))
                throw new TypeError('Failed to fetch dynamically imported module')
              throw err
            }
          },
        }),
        /Failed to fetch/,
      )
      assert.equal(scope[probeSideEffectKey], 0)
      assert.deepEqual(urlLessBlobs.revoked.sort(), [...urlLessBlobs.created].sort())

      // URL-less error with a transiently poisoned sibling and a missing export must STILL fail linking BEFORE leaf evaluation.
      const probeMissingLeafEffectKey = '__valaxyLazyProbeMissingExportLeafRuns__'
      scope[probeMissingLeafEffectKey] = 0
      const probeRecoverableUrl = `${origin}/assets/ProbeRecoverableSibling.js`
      const probeMissingLeafUrl = `${origin}/assets/ProbeMissingExportLeaf.js`
      const probeMissingEntryUrl = `${origin}/assets/ProbeMissingExportEntry.js`
      await assert.rejects(() => import(probeRecoverableUrl), /Failed to fetch dynamically imported module/)
      httpSources.set(`${probeRecoverableUrl}?lazy-retry=1`, 'export const sibOk = 1;')
      httpSources.set(probeMissingLeafUrl, `globalThis.${probeMissingLeafEffectKey} += 1; export const present = 2;`)
      httpSources.set(`${probeMissingLeafUrl}?lazy-retry=1`, `globalThis.${probeMissingLeafEffectKey} += 1; export const present = 2;`)
      httpSources.set(
        `${probeMissingEntryUrl}?lazy-retry=1`,
        'import { sibOk } from "./ProbeRecoverableSibling.js"; export { missing } from "./ProbeMissingExportLeaf.js"; export { sibOk };',
      )

      const urlLessMissingRecovered = new Map<string, string>()
      const urlLessMissingBlobs = makeBlobHelpers()
      await assert.rejects(
        () => importModuleWithRetry(probeMissingEntryUrl, 1, {
          origin,
          recoveredMap: urlLessMissingRecovered,
          inFlightRecoveries: new Map(),
          createObjectURL: urlLessMissingBlobs.createObjectURL,
          revokeObjectURL: urlLessMissingBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: async (url: string) => {
            try {
              return await import(url)
            }
            catch (err) {
              if (err instanceof TypeError || /Failed to fetch dynamically imported module/i.test(String(err)))
                throw new TypeError('Failed to fetch dynamically imported module')
              throw err
            }
          },
        }),
        /does not provide an export|SyntaxError/,
      )
      assert.equal(scope[probeMissingLeafEffectKey], 0)
      assert.equal(urlLessMissingRecovered.size, 0)
      assert.deepEqual(urlLessMissingBlobs.revoked.sort(), [...urlLessMissingBlobs.created].sort())

      // MUST_FIX 1 (Round 5): 3-way acyclic concurrent retry (`A -> D`, `B -> D, C`, `C -> A`) releases BOTH root and nested reservations cleanly without deadlock.
      const dUrl3 = `${origin}/assets/ThreeWayD.js`
      const aUrl3 = `${origin}/assets/ThreeWayA.js`
      const cUrl3 = `${origin}/assets/ThreeWayC.js`
      const bUrl3 = `${origin}/assets/ThreeWayB.js`
      await assert.rejects(() => import(dUrl3), /Failed to fetch dynamically imported module/)
      await assert.rejects(() => import(aUrl3), /Failed to fetch dynamically imported module/)
      await assert.rejects(() => import(cUrl3), /Failed to fetch dynamically imported module/)
      await assert.rejects(() => import(bUrl3), /Failed to fetch dynamically imported module/)

      httpSources.set(`${dUrl3}?lazy-retry=1`, 'export const dVal = 7;')
      httpSources.set(`${aUrl3}?lazy-retry=1`, 'import { dVal } from "./ThreeWayD.js"; export const aVal = dVal + 1;')
      httpSources.set(`${cUrl3}?lazy-retry=1`, 'import { aVal } from "./ThreeWayA.js"; export const cVal = aVal + 10;')
      httpSources.set(`${bUrl3}?lazy-retry=1`, 'import { dVal } from "./ThreeWayD.js"; import { cVal } from "./ThreeWayC.js"; export const bVal = dVal + cVal;')

      const mkDeferred = () => {
        let resolve!: () => void
        const promise = new Promise<void>((res) => {
          resolve = res
        })
        return { promise, resolve }
      }
      const startedD = mkDeferred()
      const releaseD = mkDeferred()
      const startedC = mkDeferred()
      const releaseC = mkDeferred()
      const startedA = mkDeferred()
      const releaseA = mkDeferred()
      let heldOnceD = false
      let heldOnceC = false
      let heldOnceA = false

      const threeWayInFlight = new Map<string, Promise<string>>()
      const threeWayRecovered = new Map<string, string>()
      const threeWayBlobs = makeBlobHelpers()
      const runThreeWay = (entryUrl: string) => importModuleWithRetry(entryUrl, 1, {
        origin,
        recoveredMap: threeWayRecovered,
        inFlightRecoveries: threeWayInFlight,
        createObjectURL: threeWayBlobs.createObjectURL,
        revokeObjectURL: threeWayBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          if (url === `${dUrl3}?lazy-retry=1` && !heldOnceD) {
            heldOnceD = true
            startedD.resolve()
            await releaseD.promise
          }
          if (url === `${cUrl3}?lazy-retry=1` && !heldOnceC) {
            heldOnceC = true
            startedC.resolve()
            await releaseC.promise
          }
          if (url === `${aUrl3}?lazy-retry=1` && !heldOnceA) {
            heldOnceA = true
            startedA.resolve()
            await releaseA.promise
          }
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: url => import(url),
      })

      const bThree = runThreeWay(bUrl3)
      await startedD.promise
      const cThree = runThreeWay(cUrl3)
      await startedC.promise
      const aThree = runThreeWay(aUrl3)
      await startedA.promise

      releaseD.resolve()
      await new Promise(resolve => setTimeout(resolve, 10))
      releaseC.resolve()
      await new Promise(resolve => setTimeout(resolve, 10))
      releaseA.resolve()

      const threeOutcome = await Promise.race([
        Promise.all([aThree, bThree, cThree]),
        new Promise<'timeout'>(resolve => setTimeout(resolve, 3000, 'timeout')),
      ])
      assert.notEqual(threeOutcome, 'timeout')
      const [modThreeA, modThreeB, modThreeC] = threeOutcome as Array<{ aVal?: number, bVal?: number, cVal?: number }>
      assert.equal(modThreeA.aVal, 8)
      assert.equal(modThreeC.cVal, 18)
      assert.equal(modThreeB.bVal, 25)
      assert.equal(threeWayInFlight.size, 0)
      assert.deepEqual(threeWayBlobs.revoked.sort(), [...threeWayBlobs.created].sort())

      // MUST_FIX 2 (Round 6) + SHOULD_FIX 1 / NIT (Round 7): Absolute same-origin and protocol-relative same-origin dependency URLs
      // are rewritten for retry recovery, cross-origin absolute and bare specifiers stay verbatim, and protocol-relative cross-origin fails explicitly.
      const absDepUrl = `${origin}/assets/AbsSameOriginDep.js`
      const protoDepUrl = `${origin}/assets/ProtoSameOriginDep.js`
      const absEntryUrl = `${origin}/assets/AbsSameOriginEntry.js`
      const crossOriginLibUrl = 'https://cdn.example.invalid/lib.js'
      const bareControlUrl = 'https://cdn.example.invalid/bare-control-pkg.js'
      httpSources.set(crossOriginLibUrl, 'export const extVal = 3;')
      httpSources.set(bareControlUrl, 'export const bareVal = 5;')

      await assert.rejects(() => import(absDepUrl), /Failed to fetch dynamically imported module/)
      await assert.rejects(() => import(protoDepUrl), /Failed to fetch dynamically imported module/)
      await assert.rejects(() => import(absEntryUrl), /Failed to fetch dynamically imported module/)

      httpSources.set(`${absDepUrl}?lazy-retry=1`, 'export const absVal = 42;')
      httpSources.set(`${protoDepUrl}?lazy-retry=1`, 'export const protoVal = 7;')
      const originHost = new URL(origin).host
      httpSources.set(
        `${absEntryUrl}?lazy-retry=1`,
        [
          `import { absVal } from "${origin}/assets/AbsSameOriginDep.js";`,
          `import { protoVal } from "//${originHost}/assets/ProtoSameOriginDep.js";`,
          `import { extVal } from "${crossOriginLibUrl}";`,
          'import { bareVal } from "bare-control-pkg";',
          'export const result = absVal; export const protoResult = protoVal; export const extResult = extVal; export const bareResult = bareVal;',
        ].join(' '),
      )

      const absInFlight = new Map<string, Promise<string>>()
      const absBlobs = makeBlobHelpers()
      const modAbs = await importModuleWithRetry(absEntryUrl, 1, {
        origin,
        recoveredMap: new Map(),
        inFlightRecoveries: absInFlight,
        createObjectURL: absBlobs.createObjectURL,
        revokeObjectURL: absBlobs.revokeObjectURL,
        fetchFn: async (url: string) => {
          const body = httpSources.get(url)
          if (!body)
            return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
          return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
        },
        importModule: url => import(url),
      }) as { result?: number, protoResult?: number, extResult?: number, bareResult?: number }
      assert.equal(modAbs.result, 42)
      assert.equal(modAbs.protoResult, 7)
      assert.equal(modAbs.extResult, 3)
      assert.equal(modAbs.bareResult, 5)
      assert.equal(absInFlight.size, 0)
      assert.deepEqual(absBlobs.revoked.sort(), [...absBlobs.created].sort())
      const entryBlobSource = decodeURIComponent(absBlobs.created.at(-1) ?? '')
      assert.match(entryBlobSource, /"https:\/\/cdn\.example\.invalid\/lib\.js"/)
      assert.match(entryBlobSource, /"bare-control-pkg"/)

      // Cross-origin protocol-relative `//host/chunk.js` cannot resolve inside a `blob:` URL and MUST reject explicitly.
      const protoCrossEntryUrl = `${origin}/assets/ProtoCrossOriginEntry.js`
      httpSources.set(`${protoCrossEntryUrl}?lazy-retry=1`, 'import { x } from "//cdn.example.invalid/chunk.js"; export const out = x;')
      const protoCrossInFlight = new Map<string, Promise<string>>()
      const protoCrossBlobs = makeBlobHelpers()
      await assert.rejects(
        () => importModuleWithRetry(protoCrossEntryUrl, 1, {
          origin,
          recoveredMap: new Map(),
          inFlightRecoveries: protoCrossInFlight,
          createObjectURL: protoCrossBlobs.createObjectURL,
          revokeObjectURL: protoCrossBlobs.revokeObjectURL,
          fetchFn: async (url: string) => {
            const body = httpSources.get(url)
            if (!body)
              return new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } })
            return new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } })
          },
          importModule: url => import(url),
        }),
        /Cannot resolve protocol-relative cross-origin ESM dependency/,
      )
      assert.equal(protoCrossInFlight.size, 0)
      assert.deepEqual(protoCrossBlobs.revoked.sort(), [...protoCrossBlobs.created].sort())

      // Generated lazy wrapper emits `loaderBaseUrl` for entry module URL resolution.
      const wrapperSource = createLazyComponentCode('Widget', '/abs/components/Widget.vue', '/abs/ValaxyLazyViewport.vue')
      assert.match(wrapperSource, /loaderBaseUrl/)
      assert.equal(canonicalizeSameOriginModuleUrl(`${origin}/assets/Widget.js?lazy-retry=2`, origin), `${origin}/assets/Widget.js`)
    }
    finally {
      globalThis.Blob = OrigBlob
      hooks.deregister()
    }
  }, 30_000)

  it('extracts and reloads failed same-origin stylesheets cleanly without leaving broken links', async () => {
    const origin = 'https://www.yunyoujun.cn'
    const cssUrl = `${origin}/assets/Widget.css`

    assert.equal(
      extractSameOriginStylesheetUrl(
        new Error(`Failed to fetch stylesheet ${cssUrl}?lazy-retry=1.`),
        origin,
      ),
      cssUrl,
    )
    assert.equal(
      extractSameOriginStylesheetUrl(
        new Error(`Unable to preload CSS for ${origin}/assets/Signed.css?signature=abc.`),
        origin,
      ),
      `${origin}/assets/Signed.css?signature=abc.`,
    )
    assert.equal(extractSameOriginStylesheetUrl('Unable to preload CSS for https://cdn.example.com/Widget.css', origin), null)
    assert.equal(extractSameOriginStylesheetUrl(`Failed to fetch ${origin}/assets/Chunk.js`, origin), null)
    assert.equal(canonicalizeSameOriginStylesheetUrl('/assets/Widget.css?lazy-retry=3', origin), cssUrl)
    assert.equal(canonicalizeSameOriginStylesheetUrl('/assets/Signed.css?sig=a%20b&&flag=&lazy-retry=2', origin), `${origin}/assets/Signed.css?sig=a%20b&&flag=`)
    assert.equal(canonicalizeSameOriginStylesheetUrl('/assets/Signed.css?signature=abc.', origin), `${origin}/assets/Signed.css?signature=abc.`)

    interface MockLink {
      rel: string
      href: string
      crossOrigin: string
      sheet: object | null
      attrs: Record<string, string>
      listeners: Record<string, Array<() => void>>
      getAttribute: (name: string) => string | null
      setAttribute: (name: string, value: string) => void
      addEventListener: (type: string, fn: () => void) => void
      removeEventListener: (type: string, fn: () => void) => void
      remove: () => void
      emit: (type: 'load' | 'error') => void
    }

    const headChildren: MockLink[] = []
    const makeLink = (init: Partial<MockLink> = {}): MockLink => {
      const link: MockLink = {
        rel: '',
        href: '',
        crossOrigin: '',
        sheet: null,
        attrs: {},
        listeners: {},
        getAttribute(name) {
          if (name === 'href')
            return this.href || null
          return this.attrs[name] ?? null
        },
        setAttribute(name, value) {
          this.attrs[name] = value
        },
        addEventListener(type, fn) {
          this.listeners[type] ??= []
          this.listeners[type].push(fn)
        },
        removeEventListener(type, fn) {
          this.listeners[type] = (this.listeners[type] ?? []).filter(item => item !== fn)
        },
        remove() {
          const idx = headChildren.indexOf(this)
          if (idx !== -1)
            headChildren.splice(idx, 1)
        },
        emit(type) {
          if (type === 'load')
            this.sheet = {}
          for (const fn of [...(this.listeners[type] ?? [])])
            fn()
        },
        ...init,
      }
      return link
    }

    const brokenInitialLink = makeLink({ rel: 'stylesheet', href: cssUrl, sheet: null })
    headChildren.push(brokenInitialLink)

    const appended: MockLink[] = []
    const mockDoc = {
      head: {
        appendChild(node: MockLink) {
          headChildren.push(node)
          appended.push(node)
          return node
        },
      },
      getElementsByTagName(tag: string) {
        return tag === 'link' ? [...headChildren] : []
      },
      querySelector(selector: string) {
        if (selector === 'meta[property="csp-nonce"]')
          return { nonce: 'nonce-123', getAttribute: () => 'nonce-123' }
        return null
      },
      createElement(tag: string) {
        assert.equal(tag, 'link')
        return makeLink()
      },
    } as unknown as Document

    const deps = {
      origin,
      doc: mockDoc,
      inFlightStylesheets: new Map<string, Promise<void>>(),
    }

    // Attempt 1 fails: stale and failed links are removed cleanly and promise rejects.
    const retry1 = reloadStylesheetWithRetry(cssUrl, 1, deps)
    assert.equal(appended.length, 1)
    assert.equal(appended[0].href, `${cssUrl}?lazy-retry=1`)
    assert.equal(appended[0].attrs.nonce, 'nonce-123')
    appended[0].emit('error')
    await assert.rejects(() => retry1, /Unable to preload CSS/)
    assert.equal(headChildren.length, 0)

    // Attempt 2 runs concurrently: deduplicated into one <link> and succeeds on load.
    const retry2a = reloadStylesheetWithRetry(cssUrl, 2, deps)
    const retry2b = reloadStylesheetWithRetry(cssUrl, 2, deps)
    assert.equal(appended.length, 2)
    assert.equal(appended[1].href, `${cssUrl}?lazy-retry=2`)
    assert.equal(appended[1].crossOrigin, '')
    appended[1].emit('load')
    await Promise.all([retry2a, retry2b])
    assert.equal(headChildren.length, 1)

    // Already-loaded stylesheet short-circuits and cleans up any stray broken sibling link.
    headChildren.push(makeLink({ rel: 'stylesheet', href: `${cssUrl}?lazy-retry=1`, sheet: null }))
    await reloadStylesheetWithRetry(cssUrl, 3, deps)
    assert.equal(appended.length, 2)
    assert.equal(headChildren.length, 1)
    assert.equal(headChildren[0], appended[1])
    assert.equal(isStylesheetLoaded(cssUrl, { origin, doc: mockDoc }), true)
    assert.equal(isStylesheetLoaded(`${origin}/assets/Other.css`, { origin, doc: mockDoc }), false)
  })

  it('patches Vite preload helper and shares in-flight stylesheet promises across both overlap directions', async () => {
    const sampleViteHelper = [
      'const scriptRel = "modulepreload";',
      'const assetsURL = function(dep) { return "https://www.yunyoujun.cn/" + dep };',
      'const seen = {};',
      'const isCssPreloadUrl = function(url) { return url.pathname.endsWith(".css"); };',
      'const preloadOnce = function(seen, href, preload) {',
      '  if (href in seen) return seen[href];',
      '  const promise = preload();',
      '  if (!promise) {',
      '    seen[href] = void 0;',
      '    return;',
      '  }',
      '  const preloadPromise = promise.then(() => {',
      '    seen[href] = void 0;',
      '  }, (err) => {',
      '    seen[href] = void 0;',
      '    throw err;',
      '  });',
      '  seen[href] = preloadPromise;',
      '  return preloadPromise;',
      '};',
      'export const __vitePreload = function(baseModule, deps) {',
      '  let promise = Promise.resolve();',
      '  if (deps && deps.length > 0) {',
      '    let preloadedHrefs;',
      '    const allSettled = (ps) => Promise.all(ps.map((p) => Promise.resolve(p).then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }))));',
      '    promise = allSettled(deps.map((depString) => {',
      '      depString = assetsURL(depString);',
      '      const dep = new URL(depString);',
      '      const isCss = isCssPreloadUrl(dep);',
      '      return preloadOnce(seen, dep.href, () => {',
      '        if (preloadedHrefs === void 0) {',
      '          preloadedHrefs = { all: /* @__PURE__ */ new Set(), styles: /* @__PURE__ */ new Set() };',
      '          const links = document.getElementsByTagName("link");',
      '          for (let i = links.length - 1; i >= 0; i--) {',
      '            const link = links[i];',
      '            preloadedHrefs.all.add(link.href);',
      '            if (link.rel === "stylesheet") preloadedHrefs.styles.add(link.href);',
      '          }',
      '        }',
      '        if ((isCss ? preloadedHrefs.styles : preloadedHrefs.all).has(dep.href)) return;',
      '        const link = document.createElement("link");',
      '        link.rel = isCss ? "stylesheet" : scriptRel;',
      '        if (!isCss) link.as = "script";',
      '        link.crossOrigin = "";',
      '        link.href = dep.href;',
      '        document.head.appendChild(link);',
      '        if (isCss) return new Promise((res, rej) => {',
      '          const handleSettle = (e) => {',
      '            link.removeEventListener("load", handleSettle);',
      '            link.removeEventListener("error", handleSettle);',
      '            if (e.type === "error") rej(/* @__PURE__ */ new Error(`Unable to preload CSS for $' + '{dep}`));',
      '            else res(e);',
      '          };',
      '          link.addEventListener("load", handleSettle);',
      '          link.addEventListener("error", handleSettle);',
      '        });',
      '      });',
      '    }).filter((p) => p !== void 0));',
      '  }',
      '  function handlePreloadError(err) {',
      '    const e = new Event("vite:preloadError", { cancelable: true });',
      '    e.payload = err;',
      '    window.dispatchEvent(e);',
      '    if (!e.defaultPrevented) throw err;',
      '  }',
      '  return promise.then((res) => {',
      '    for (const item of res || []) {',
      '      if (item.status !== "rejected") continue;',
      '      handlePreloadError(item.reason);',
      '    }',
      '    return baseModule().catch(handlePreloadError);',
      '  });',
      '};',
    ].join('\n')

    const patched = patchVitePreloadHelper(sampleViteHelper)
    assert.notEqual(patched, sampleViteHelper)
    assert.match(patched, /__valaxyLazyCssRetryTokens__/)
    assert.match(patched, /__valaxyLazyCssDepCollector__/)
    assert.match(patched, /__valaxyLazyModuleCssDeps__/)
    assert.match(patched, /__valaxyLazyErrorCssDeps__/)
    assert.match(patched, /__valaxyLazyInFlightStylesheets__/)
    assert.match(patched, /__valaxyLazyFailedCssLinks__/)
    assert.match(patched, /pendingStyles: new Map\(\), failedStyles: new Map\(\)/)
    assert.match(patched, /failedStyles: new Map\(\)\s*\};?\s*__ensureCssLinkTracking\(\);\s*const links = document\.getElementsByTagName\("link"\);/)
    const isConnectedStart = patched.indexOf('const __isLinkConnected =')
    const isConnectedEnd = patched.indexOf('const __isLinkActiveForHref =')
    assert.ok(isConnectedStart !== -1 && isConnectedEnd > isConnectedStart)
    assert.doesNotMatch(patched.slice(isConnectedStart, isConnectedEnd), /__ensureCssLinkTracking/)
    assert.match(patched, /document\.documentElement \|\| document\.head/)
    assert.match(patched, /__existingPendingLink/)
    assert.match(patched, /delete seen\[href\];/)
    assert.match(patched, /if \(__isUsableStylesheetLink\(link\)\)/)
    assert.match(patched, /link\.href = isCss \? __nextCssHref\(dep\.href\) : dep\.href;/)
    assert.match(patched, /if \(typeof link\.remove === "function"\) link\.remove\(\);/)
    assert.equal(patchVitePreloadHelper(patched), patched)

    // External base URLs containing "const seen={}/" or "__valaxyLazyCssRetryTokens__" must stay untouched and still get patched.
    const trickyBaseHelper = sampleViteHelper.replace(
      'return "https://www.yunyoujun.cn/" + dep',
      'return "https://cdn.test/const seen={}/" + dep',
    )
    const patchedTricky = patchVitePreloadHelper(trickyBaseHelper)
    expect(patchedTricky).toContain('return "https://cdn.test/const seen={}/" + dep')
    expect(patchedTricky).toContain('__valaxyLazyCssRetryTokens__')

    const markerBaseHelper = sampleViteHelper.replace(
      'return "https://www.yunyoujun.cn/" + dep',
      'return "https://cdn.test/__valaxyLazyCssRetryTokens__/" + dep',
    )
    const patchedMarkerBase = patchVitePreloadHelper(markerBaseHelper)
    expect(patchedMarkerBase).toContain('return "https://cdn.test/__valaxyLazyCssRetryTokens__/" + dep')
    expect(patchedMarkerBase).toMatch(/\bconst\s+__getCssRetryTokens\s*=/)

    const partialHelper = sampleViteHelper.replace('if (href in seen) return seen[href];', '')
    expect(patchVitePreloadHelper(partialHelper)).toBe(partialHelper)

    // Unsupported helper shapes emit an explicit transform warning instead of failing silently.
    const warnLazy = createLazyComponents(await fixture())
    const warnCorePlugin = Array.isArray(warnLazy.plugin) ? warnLazy.plugin[0] : warnLazy.plugin
    const warnMessages: string[] = []
    const skippedTransform = (warnCorePlugin.transform as any).call(
      { warn: (msg: string) => warnMessages.push(msg) },
      partialHelper,
      '\0vite/preload-helper.js',
    )
    expect(skippedTransform).toBeUndefined()
    expect(warnMessages).toHaveLength(1)
    expect(warnMessages[0]).toContain('Skipped patching Vite preload helper')

    // Real Vite 8 client build with cssCodeSplit scopes the patched preload helper ONLY to builds that retain Lazy* / ValaxyLazyViewport,
    // ignores tree-shaken barrel re-exports, and never rewrites user-authored placeholder strings.
    const viteFixtureRoot = join(await fixture(), 'vite-preload-build')
    await mkdir(viteFixtureRoot, { recursive: true })
    await writeFile(join(viteFixtureRoot, 'package.json'), JSON.stringify({ type: 'module', sideEffects: ['*.css'] }))
    await writeFile(join(viteFixtureRoot, 'style.css'), '.lazy-box { color: red; }')
    await writeFile(join(viteFixtureRoot, 'async.js'), 'import "./style.css"; export const val = 1;')
    await writeFile(join(viteFixtureRoot, 'ValaxyLazyViewport.vue'), '<script>export default { name: "ValaxyLazyViewport" }</script><template><div /></template>')
    await writeFile(join(viteFixtureRoot, 'barrel.js'), 'export { default as ValaxyLazyViewport } from "./ValaxyLazyViewport.vue"; export const usedUtil = () => "Docs: __VALAXY_LAZY_PRELOAD_ACTIVE__";')
    await writeFile(join(viteFixtureRoot, 'entry.js'), 'import { usedUtil } from "./barrel.js"; globalThis.docText = usedUtil(); globalThis.load = () => import("./async.js");')
    const vueEntryForPreload = createRequire(import.meta.url).resolve('vue')
    const noLazyPlugin = createLazyComponents(viteFixtureRoot)
    const noLazyBuildOut = await viteBuild({
      configFile: false,
      root: viteFixtureRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntryForPreload } },
      plugins: [vue(), noLazyPlugin.plugin],
      build: {
        write: false,
        cssCodeSplit: true,
        minify: true,
        lib: false,
        rollupOptions: {
          input: join(viteFixtureRoot, 'entry.js'),
        },
      },
    })
    const noLazyOutputs = Array.isArray(noLazyBuildOut) ? noLazyBuildOut.flatMap(b => b.output) : ('output' in noLazyBuildOut ? noLazyBuildOut.output : [])
    const noLazyJs = noLazyOutputs.filter(item => item.type === 'chunk').map(chunk => chunk.code).join('\n')
    expect(noLazyJs).toContain('Docs: __VALAXY_LAZY_PRELOAD_ACTIVE__')
    expect(noLazyJs).not.toContain('__valaxyLazyCssRetryTokens__')
    expect(noLazyJs).not.toContain('__valaxyLazyExternalCssTimeoutMs__')
    expect(noLazyJs).not.toContain('__valaxyLazyModuleCssDeps__')

    // When a build actually resolves a virtual Lazy* wrapper (even after an ordinary dynamic import), the patched helper is active.
    const lazyCompDir = join(viteFixtureRoot, 'components')
    await mkdir(lazyCompDir, { recursive: true })
    await writeFile(join(lazyCompDir, 'Widget.vue'), '<script>export default { name: "Widget" }</script><template><div class="w">w</div></template>')
    await writeFile(join(lazyCompDir, 'ValaxyLazyViewport.vue'), '<script>export default { name: "ValaxyLazyViewport" }</script><template><div /></template>')
    await writeFile(join(viteFixtureRoot, 'lazy-entry.js'), 'import LazyWidget from "virtual:valaxy-lazy-component/Widget"; globalThis.load = () => import("./async.js"); globalThis.LazyWidget = LazyWidget;')
    const builtLazy = createLazyComponents(lazyCompDir)
    const buildOut = await viteBuild({
      configFile: false,
      root: viteFixtureRoot,
      logLevel: 'silent',
      resolve: { alias: { vue: vueEntryForPreload } },
      plugins: [vue(), builtLazy.plugin],
      build: {
        write: false,
        cssCodeSplit: true,
        minify: true,
        lib: false,
        rollupOptions: {
          input: join(viteFixtureRoot, 'lazy-entry.js'),
        },
      },
    })
    const outputs = Array.isArray(buildOut) ? buildOut.flatMap(b => b.output) : ('output' in buildOut ? buildOut.output : [])
    const combinedJs = outputs.filter(item => item.type === 'chunk').map(chunk => chunk.code).join('\n')
    expect(combinedJs).toContain('__valaxyLazyCssRetryTokens__')
    expect(combinedJs).toContain('__valaxyLazyExternalCssTimeoutMs__')
    expect(combinedJs).toContain('__valaxyLazyModuleCssDeps__')

    interface SimContainer {
      parentNode: SimContainer | null
      children: Array<SimLink | SimContainer>
      appendChild: <T extends SimLink | SimContainer>(node: T) => T
      remove: () => void
    }

    interface SimLink {
      tagName: string
      rel: string
      href: string
      media?: string
      disabled?: boolean
      integrity?: string
      referrerPolicy?: string
      fetchPriority?: string
      nonce?: string
      attrs?: Record<string, string>
      crossOrigin: string | null
      sheet: { disabled?: boolean } | null
      parentNode: SimContainer | null
      listeners: Record<string, Array<(e: { type: string }) => void>>
      getAttribute: (name: string) => string | null
      setAttribute: (name: string, value: string) => void
      removeAttribute: (name: string) => void
      hasAttribute: (name: string) => boolean
      addEventListener: (type: string, fn: (e: { type: string }) => void) => void
      removeEventListener: (type: string, fn: (e: { type: string }) => void) => void
      remove: () => void
      emit: (type: 'load' | 'error') => void
    }

    const origin = 'https://www.yunyoujun.cn'
    const appended: SimLink[] = []
    const docCaptureListeners: Record<string, Array<(e: { type: string, target: SimLink }) => void>> = {}
    const winLoadListeners: Array<(e: { type: string }) => void> = []
    const activeObservers = new Set<{ target: unknown, cb: () => void }>()

    const isAncestor = (ancestor: unknown, node: unknown): boolean => {
      let cur = node as { parentNode?: unknown } | null | undefined
      while (cur) {
        if (cur === ancestor)
          return true
        cur = cur.parentNode as { parentNode?: unknown } | null | undefined
      }
      return false
    }

    const notifyMutation = (mutatedParent: unknown) => {
      const recipients = [...activeObservers].filter(obs => isAncestor(obs.target, mutatedParent))
      if (recipients.length === 0)
        return
      queueMicrotask(() => {
        for (const obs of recipients) {
          if (activeObservers.has(obs))
            obs.cb()
        }
      })
    }

    const makeContainer = (): SimContainer => {
      const container: SimContainer = {
        parentNode: null,
        children: [],
        appendChild(node) {
          node.parentNode = container
          container.children.push(node)
          if ('tagName' in node && node.tagName === 'LINK')
            appended.push(node)
          notifyMutation(container)
          return node
        },
        remove() {
          const parent = container.parentNode
          if (!parent)
            return
          const idx = parent.children.indexOf(container)
          if (idx !== -1) {
            parent.children.splice(idx, 1)
            container.parentNode = null
            notifyMutation(parent)
          }
        },
      }
      return container
    }

    const simRoot = makeContainer()
    const simHead = makeContainer()
    simRoot.appendChild(simHead)
    const headChildren = simHead.children as Array<SimLink | SimContainer>

    const makeLink = (): SimLink => ({
      tagName: 'LINK',
      rel: '',
      href: '',
      disabled: false,
      attrs: {},
      crossOrigin: '',
      sheet: null,
      parentNode: null,
      listeners: {},
      getAttribute(name) {
        if (name === 'href')
          return this.href || null
        if (name === 'disabled')
          return this.disabled ? '' : null
        return this.attrs?.[name] ?? null
      },
      setAttribute(name, value) {
        if (name === 'disabled')
          this.disabled = true
        this.attrs ??= {}
        this.attrs[name] = value
        notifyMutation(this.parentNode ?? simHead)
      },
      removeAttribute(name) {
        if (name === 'disabled')
          this.disabled = false
        if (this.attrs)
          delete this.attrs[name]
        notifyMutation(this.parentNode ?? simHead)
      },
      hasAttribute(name) {
        if (name === 'disabled')
          return Boolean(this.disabled)
        return Boolean(this.attrs && name in this.attrs)
      },
      addEventListener(type, fn) {
        this.listeners[type] ??= []
        this.listeners[type].push(fn)
      },
      removeEventListener(type, fn) {
        this.listeners[type] = (this.listeners[type] ?? []).filter(item => item !== fn)
      },
      remove() {
        const parent = this.parentNode ?? simHead
        const idx = parent.children.indexOf(this)
        if (idx !== -1) {
          parent.children.splice(idx, 1)
          this.parentNode = null
          notifyMutation(parent)
        }
      },
      emit(type) {
        if (type === 'load')
          this.sheet = {}
        for (const fn of [...(docCaptureListeners[type] ?? [])])
          fn({ type, target: this })
        for (const fn of [...(this.listeners[type] ?? [])])
          fn({ type })
      },
    })

    const collectLinks = (node: SimContainer, out: SimLink[]) => {
      for (const child of node.children) {
        if ('tagName' in child && child.tagName === 'LINK')
          out.push(child)
        else if ('children' in child)
          collectLinks(child, out)
      }
    }

    let simReadyState: DocumentReadyState = 'interactive'
    const simDoc = {
      get readyState() {
        return simReadyState
      },
      documentElement: simRoot,
      head: simHead,
      addEventListener(type: string, fn: (e: { type: string, target: SimLink }) => void, capture?: boolean) {
        if (!capture)
          return
        docCaptureListeners[type] ??= []
        docCaptureListeners[type].push(fn)
      },
      removeEventListener(type: string, fn: (e: { type: string, target: SimLink }) => void, capture?: boolean) {
        if (!capture)
          return
        docCaptureListeners[type] = (docCaptureListeners[type] ?? []).filter(item => item !== fn)
      },
      getElementsByTagName(tag: string) {
        if (tag !== 'link')
          return []
        const out: SimLink[] = []
        collectLinks(simRoot, out)
        return out
      },
      querySelector: () => null,
      createElement: () => makeLink(),
    } as unknown as Document

    class SimMutationObserver {
      private entry: { target: unknown, cb: () => void } | null = null
      private cb: () => void

      constructor(cb: () => void) {
        this.cb = cb
      }

      observe(target: unknown) {
        this.disconnect()
        this.entry = { target, cb: this.cb }
        activeObservers.add(this.entry)
      }

      disconnect() {
        if (this.entry) {
          activeObservers.delete(this.entry)
          this.entry = null
        }
      }
    }

    const simWindow = {
      matchMedia(query: string) {
        return { matches: /\bscreen\b|\ball\b/i.test(query) }
      },
      addEventListener(type: string, fn: (e: { type: string }) => void) {
        if (type === 'load')
          winLoadListeners.push(fn)
      },
      removeEventListener(type: string, fn: (e: { type: string }) => void) {
        if (type !== 'load')
          return
        const idx = winLoadListeners.indexOf(fn)
        if (idx !== -1)
          winLoadListeners.splice(idx, 1)
      },
      dispatchEvent(_e: unknown) {
        return true
      },
      emitLoad() {
        simReadyState = 'complete'
        for (const fn of [...winLoadListeners])
          fn({ type: 'load' })
      },
    }

    const scope = globalThis as Record<string, unknown>
    const trackingKeys = [
      'document',
      'window',
      'MutationObserver',
      '__valaxyLazyInFlightStylesheets__',
      '__valaxyLazyInFlightStylesheetMeta__',
      '__valaxyLazyModuleCssDeps__',
      '__valaxyLazyErrorCssDeps__',
      '__valaxyLazyCssRetryTokens__',
      '__valaxyLazyCssDepCollector__',
      '__valaxyLazyExternalCssTimeoutMs__',
      '__valaxyLazyCssTimeoutMs__',
      '__valaxyLazyFailedCssLinks__',
      '__valaxyLazyBootUnloadedCssLinks__',
      '__valaxyLazyPendingBootCssWaiters__',
      '__valaxyLazyCssTrackingDoc__',
      '__valaxyLazyCssTrackingCleanup__',
      '__valaxyLazyEnsureCssLinkTracking__',
      '__valaxyLazyCssLinkAttrsByDoc__',
      '__valaxyLazyManagedCssLinks__',
      '__valaxyLazyCssPreloadErrors__',
    ]
    const savedGlobals = new Map<string, { present: boolean, value: unknown }>()
    for (const key of trackingKeys)
      savedGlobals.set(key, { present: key in scope, value: scope[key] })

    scope.document = simDoc
    scope.window = simWindow
    scope.MutationObserver = SimMutationObserver
    const sharedInFlight = new Map<string, Promise<void>>()
    scope.__valaxyLazyInFlightStylesheets__ = sharedInFlight
    scope.__valaxyLazyCssRetryTokens__ = new Map<string, number>()

    try {
      const preloadMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(patched)}`) as {
        __vitePreload: (fn: () => Promise<string>, deps?: string[]) => Promise<string>
      }

      // Direction 1: reloadStylesheetWithRetry starts first; concurrent __vitePreload awaits it without mounting early.
      const cssDir1 = `${origin}/assets/Dir1.css`
      const pReload1 = reloadStylesheetWithRetry(cssDir1, 1, { origin, doc: simDoc, inFlightStylesheets: sharedInFlight })
      let preload1Settled = false
      const pPreload1 = preloadMod.__vitePreload(() => Promise.resolve('widget-b'), ['assets/Dir1.css'])
        .finally(() => {
          preload1Settled = true
        })

      assert.equal(appended.length, 1)
      assert.equal(appended[0].href, `${cssDir1}?lazy-retry=1`)
      await Promise.resolve()
      assert.equal(preload1Settled, false)

      appended[0].emit('error')
      await assert.rejects(() => pReload1, /Unable to preload CSS/)
      await assert.rejects(() => pPreload1, /Unable to preload CSS/)
      assert.equal(headChildren.length, 0)
      assert.equal(sharedInFlight.size, 0)

      // Direction 2: __vitePreload starts first; concurrent reloadStylesheetWithRetry awaits it without deleting its link.
      const cssDir2 = `${origin}/assets/Dir2.css`
      const pPreload2 = preloadMod.__vitePreload(() => Promise.resolve('widget-b2'), ['assets/Dir2.css'])
      const pReload2 = reloadStylesheetWithRetry(cssDir2, 1, { origin, doc: simDoc, inFlightStylesheets: sharedInFlight })

      assert.equal(appended.length, 2)
      assert.equal(headChildren.length, 1)
      assert.equal(appended[1].href, cssDir2)

      appended[1].emit('load')
      assert.equal(await pPreload2, 'widget-b2')
      await pReload2
      assert.equal(headChildren.length, 1)
      assert.notEqual((headChildren[0] as SimLink).sheet, null)
      assert.equal(sharedInFlight.size, 0)

      // Direction 3a: pre-existing pending <link> created outside sharedInFlight is reused without duplicate appends and resolves on load.
      const cssDir3Ok = `${origin}/assets/Dir3Ok.css`
      const externalPendingOk = makeLink()
      externalPendingOk.rel = 'stylesheet'
      externalPendingOk.href = cssDir3Ok
      headChildren.push(externalPendingOk)

      const appendedBefore3a = appended.length
      let preload3aSettled = false
      const pPreload3a = preloadMod.__vitePreload(() => Promise.resolve('widget-b3-ok'), ['assets/Dir3Ok.css'])
        .finally(() => {
          preload3aSettled = true
        })

      assert.equal(appended.length, appendedBefore3a)
      assert.equal(sharedInFlight.has(cssDir3Ok), true)
      await Promise.resolve()
      assert.equal(preload3aSettled, false)

      externalPendingOk.emit('load')
      assert.equal(await pPreload3a, 'widget-b3-ok')
      assert.equal(headChildren.includes(externalPendingOk), true)
      assert.equal(sharedInFlight.size, 0)

      // Direction 3b: failing an external pending <link> rejects, removes it, and busts cache on retry.
      const cssDir3Fail = `${origin}/assets/Dir3Fail.css`
      const externalPendingFail = makeLink()
      externalPendingFail.rel = 'stylesheet'
      externalPendingFail.href = cssDir3Fail
      headChildren.push(externalPendingFail)

      const appendedBefore3b = appended.length
      const pPreload3bFail = preloadMod.__vitePreload(() => Promise.resolve('widget-b3-fail'), ['assets/Dir3Fail.css'])
      assert.equal(appended.length, appendedBefore3b)

      externalPendingFail.emit('error')
      await assert.rejects(() => pPreload3bFail, /Unable to preload CSS/)
      assert.equal(headChildren.includes(externalPendingFail), false)
      assert.equal(sharedInFlight.size, 0)

      const pPreload3bRetry = preloadMod.__vitePreload(() => Promise.resolve('widget-b3-recovered'), ['assets/Dir3Fail.css'])
      assert.equal(appended.length, appendedBefore3b + 1)
      const retry3bLink = appended[appended.length - 1]
      assert.equal(retry3bLink.href, `${cssDir3Fail}?lazy-retry=1`)
      retry3bLink.emit('load')
      assert.equal(await pPreload3bRetry, 'widget-b3-recovered')
      assert.equal(sharedInFlight.size, 0)

      // Direction 4a: an external <link> that already emitted 'error' post-boot does not hang __vitePreload; it is replaced with a cache-busted retry link.
      const cssDir4a = `${origin}/assets/Dir4a.css`
      const erroredAfterBoot = makeLink()
      erroredAfterBoot.rel = 'stylesheet'
      erroredAfterBoot.href = cssDir4a
      headChildren.push(erroredAfterBoot)
      erroredAfterBoot.emit('error')

      const appendedBefore4a = appended.length
      const pPreload4a = preloadMod.__vitePreload(() => Promise.resolve('widget-b4a'), ['assets/Dir4a.css'])
      assert.equal(headChildren.includes(erroredAfterBoot), false)
      assert.equal(appended.length, appendedBefore4a + 1)
      const retry4aLink = appended[appended.length - 1]
      assert.equal(retry4aLink.href, `${cssDir4a}?lazy-retry=1`)
      retry4aLink.emit('load')
      assert.equal(await pPreload4a, 'widget-b4a')
      assert.equal(sharedInFlight.size, 0)

      // Direction 4b: pre-boot dead <link> settles on window 'load' (interactive) and is immediately replaced when readyState === 'complete'.
      const cssDir4bWin = `${origin}/assets/Dir4bWin.css`
      const bootErroredWin = makeLink()
      bootErroredWin.rel = 'stylesheet'
      bootErroredWin.href = cssDir4bWin
      headChildren.push(bootErroredWin)

      simReadyState = 'interactive'
      if (typeof scope.__valaxyLazyCssTrackingCleanup__ === 'function')
        scope.__valaxyLazyCssTrackingCleanup__()
      delete scope.__valaxyLazyCssTrackingDoc__
      const bootInteractiveMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${patched}\n// boot-interactive`)}`) as {
        __vitePreload: (fn: () => Promise<string>, deps?: string[]) => Promise<string>
      }

      const appendedBefore4bWin = appended.length
      const pPreload4bWinFail = bootInteractiveMod.__vitePreload(() => Promise.resolve('widget-4b-win-fail'), ['assets/Dir4bWin.css'])
      assert.equal(appended.length, appendedBefore4bWin)
      simWindow.emitLoad()
      await assert.rejects(() => pPreload4bWinFail, /Unable to preload CSS/)
      assert.equal(headChildren.includes(bootErroredWin), false)

      const pPreload4bWinRetry = bootInteractiveMod.__vitePreload(() => Promise.resolve('widget-4b-win-ok'), ['assets/Dir4bWin.css'])
      assert.equal(appended.length, appendedBefore4bWin + 1)
      const retry4bWinLink = appended[appended.length - 1]
      assert.equal(retry4bWinLink.href, `${cssDir4bWin}?lazy-retry=1`)
      retry4bWinLink.emit('load')
      assert.equal(await pPreload4bWinRetry, 'widget-4b-win-ok')

      // Same helper instance initialized during interactive handles readyState === 'complete' before window 'load'.
      const cssDir4bTransition = `${origin}/assets/Dir4bTransition.css`
      const bootErroredTransition = makeLink()
      bootErroredTransition.rel = 'stylesheet'
      bootErroredTransition.href = cssDir4bTransition
      headChildren.push(bootErroredTransition)

      simReadyState = 'interactive'
      if (typeof scope.__valaxyLazyCssTrackingCleanup__ === 'function')
        scope.__valaxyLazyCssTrackingCleanup__()
      delete scope.__valaxyLazyCssTrackingDoc__
      const bootTransitionMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${patched}\n// boot-transition`)}`) as {
        __vitePreload: (fn: () => Promise<string>, deps?: string[]) => Promise<string>
      }

      simReadyState = 'complete'
      const appendedBefore4bTransition = appended.length
      const pPreload4bTransition = bootTransitionMod.__vitePreload(() => Promise.resolve('widget-4b-transition'), ['assets/Dir4bTransition.css'])
      assert.equal(headChildren.includes(bootErroredTransition), false)
      assert.equal(appended.length, appendedBefore4bTransition + 1)
      const retry4bTransitionLink = appended[appended.length - 1]
      assert.equal(retry4bTransitionLink.href, `${cssDir4bTransition}?lazy-retry=1`)
      retry4bTransitionLink.emit('load')
      assert.equal(await pPreload4bTransition, 'widget-4b-transition')
      assert.equal(sharedInFlight.size, 0)

      // Overlapping caller arriving after interactive -> complete transition (before window 'load') triggers immediate recovery.
      const cssDir4bOverlap = `${origin}/assets/Dir4bOverlap.css`
      const bootErroredOverlap = makeLink()
      bootErroredOverlap.rel = 'stylesheet'
      bootErroredOverlap.href = cssDir4bOverlap
      headChildren.push(bootErroredOverlap)

      simReadyState = 'interactive'
      if (typeof scope.__valaxyLazyCssTrackingCleanup__ === 'function')
        scope.__valaxyLazyCssTrackingCleanup__()
      delete scope.__valaxyLazyCssTrackingDoc__
      const bootOverlapMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${patched}\n// boot-overlap`)}`) as {
        __vitePreload: (fn: () => Promise<string>, deps?: string[]) => Promise<string>
      }

      const appendedBeforeOverlap = appended.length
      const pOverlap1 = bootOverlapMod.__vitePreload(() => Promise.resolve('overlap-1'), ['assets/Dir4bOverlap.css'])
      assert.equal(appended.length, appendedBeforeOverlap)

      simReadyState = 'complete'
      const pOverlap2 = bootOverlapMod.__vitePreload(() => Promise.resolve('overlap-2'), ['assets/Dir4bOverlap.css'])
      assert.equal(headChildren.includes(bootErroredOverlap), false)
      await assert.rejects(() => pOverlap1, /Unable to preload CSS/)
      assert.equal(appended.length, appendedBeforeOverlap + 1)
      const overlapRetryLink = appended[appended.length - 1]
      assert.equal(overlapRetryLink.href, `${cssDir4bOverlap}?lazy-retry=1`)
      overlapRetryLink.emit('load')
      assert.equal(await pOverlap2, 'overlap-2')
      assert.equal(sharedInFlight.size, 0)

      // Vite-to-manual overlap after interactive -> complete transition (before window 'load') triggers immediate recovery.
      const cssDir4bOverlapManual = `${origin}/assets/Dir4bOverlapManual.css`
      const bootErroredOverlapManual = makeLink()
      bootErroredOverlapManual.rel = 'stylesheet'
      bootErroredOverlapManual.href = cssDir4bOverlapManual
      headChildren.push(bootErroredOverlapManual)

      simReadyState = 'interactive'
      if (typeof scope.__valaxyLazyCssTrackingCleanup__ === 'function')
        scope.__valaxyLazyCssTrackingCleanup__()
      delete scope.__valaxyLazyCssTrackingDoc__
      const bootOverlapManualMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${patched}\n// boot-overlap-manual`)}`) as {
        __vitePreload: (fn: () => Promise<string>, deps?: string[]) => Promise<string>
      }

      const appendedBeforeOverlapManual = appended.length
      const pOverlapManual1 = bootOverlapManualMod.__vitePreload(() => Promise.resolve('overlap-manual-1'), ['assets/Dir4bOverlapManual.css'])
      assert.equal(appended.length, appendedBeforeOverlapManual)

      simReadyState = 'complete'
      const pOverlapManual2 = reloadStylesheetWithRetry(cssDir4bOverlapManual, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      assert.equal(headChildren.includes(bootErroredOverlapManual), false)
      await assert.rejects(() => pOverlapManual1, /Unable to preload CSS/)
      assert.equal(appended.length, appendedBeforeOverlapManual + 1)
      const overlapManualRetryLink = appended[appended.length - 1]
      assert.equal(overlapManualRetryLink.href, `${cssDir4bOverlapManual}?lazy-retry=1`)
      overlapManualRetryLink.emit('load')
      await pOverlapManual2
      assert.equal(sharedInFlight.size, 0)

      const cssDir4bComplete = `${origin}/assets/Dir4bComplete.css`
      const bootErroredComplete = makeLink()
      bootErroredComplete.rel = 'stylesheet'
      bootErroredComplete.href = cssDir4bComplete
      headChildren.push(bootErroredComplete)

      simReadyState = 'complete'
      if (typeof scope.__valaxyLazyCssTrackingCleanup__ === 'function')
        scope.__valaxyLazyCssTrackingCleanup__()
      delete scope.__valaxyLazyCssTrackingDoc__
      const bootCompleteMod = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${patched}\n// boot-complete`)}`) as {
        __vitePreload: (fn: () => Promise<string>, deps?: string[]) => Promise<string>
      }

      const appendedBefore4bComplete = appended.length
      const pPreload4bComplete = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-4b-complete'), ['assets/Dir4bComplete.css'])
      assert.equal(headChildren.includes(bootErroredComplete), false)
      assert.equal(appended.length, appendedBefore4bComplete + 1)
      const retry4bCompleteLink = appended[appended.length - 1]
      assert.equal(retry4bCompleteLink.href, `${cssDir4bComplete}?lazy-retry=1`)
      retry4bCompleteLink.emit('load')
      assert.equal(await pPreload4bComplete, 'widget-4b-complete')
      assert.equal(sharedInFlight.size, 0)

      // Direction 4c: reverse stale seen[href] case — succeeding once then replacing the loaded <link>
      // with a new external pending <link> must await the replacement before resolving baseModule().
      const cssDir4c = `${origin}/assets/Dir4c.css`
      const pPreload4cFirst = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-4c-first'), ['assets/Dir4c.css'])
      const first4cLink = appended[appended.length - 1]
      assert.equal(first4cLink.href, cssDir4c)
      first4cLink.emit('load')
      assert.equal(await pPreload4cFirst, 'widget-4c-first')

      first4cLink.remove()
      const replacement4cPending = makeLink()
      replacement4cPending.rel = 'stylesheet'
      replacement4cPending.href = cssDir4c
      headChildren.push(replacement4cPending)

      const appendedBefore4cSecond = appended.length
      let preload4cSecondSettled = false
      const pPreload4cSecond = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-4c-second'), ['assets/Dir4c.css'])
        .finally(() => {
          preload4cSecondSettled = true
        })

      assert.equal(appended.length, appendedBefore4cSecond)
      await Promise.resolve()
      assert.equal(preload4cSecondSettled, false)

      replacement4cPending.emit('load')
      assert.equal(await pPreload4cSecond, 'widget-4c-second')
      assert.equal(sharedInFlight.size, 0)

      // Direction 5a: detaching a pending <link> (whether external or Vite-created) and inserting an
      // already-loaded <link> for the same URL resolves both overlapping preload calls without hanging.
      const cssDir5a = `${origin}/assets/Dir5a.css`
      const oldPending5a = makeLink()
      oldPending5a.rel = 'stylesheet'
      oldPending5a.href = cssDir5a
      headChildren.push(oldPending5a)

      const pPreload5aFirst = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-5a-first'), ['assets/Dir5a.css'])
      oldPending5a.remove()

      const loadedReplacement5a = makeLink()
      loadedReplacement5a.rel = 'stylesheet'
      loadedReplacement5a.href = cssDir5a
      loadedReplacement5a.sheet = {}
      headChildren.push(loadedReplacement5a)

      const awaitWithTimeout = async <T>(promise: Promise<T>, label: string): Promise<T> => {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          return await Promise.race([
            promise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error(label)), 2000)
            }),
          ])
        }
        finally {
          if (timer !== undefined)
            clearTimeout(timer)
        }
      }

      const pPreload5aSecond = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-5a-second'), ['assets/Dir5a.css'])
      assert.equal(await awaitWithTimeout(pPreload5aSecond, 'Second preload stalled on loaded replacement'), 'widget-5a-second')
      assert.equal(await awaitWithTimeout(pPreload5aFirst, 'First preload stalled after old pending link was replaced'), 'widget-5a-first')
      assert.equal(sharedInFlight.size, 0)

      // Direction 5b: retargeting a pending <link> to another URL never releases the original preload on the
      // unrelated stylesheet's load event; instead it rechecks and awaits a fresh <link> for the required CSS.
      const cssDir5b = `${origin}/assets/Dir5b.css`
      const retargeted5b = makeLink()
      retargeted5b.rel = 'stylesheet'
      retargeted5b.href = cssDir5b
      headChildren.push(retargeted5b)

      const appendedBefore5b = appended.length
      let preload5bSettled = false
      const pPreload5b = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-5b'), ['assets/Dir5b.css'])
        .finally(() => {
          preload5bSettled = true
        })

      retargeted5b.href = `${origin}/assets/Unrelated5b.css`
      retargeted5b.emit('load')
      await Promise.resolve()
      assert.equal(preload5bSettled, false)
      assert.equal(appended.length, appendedBefore5b + 1)
      const fresh5bLink = appended[appended.length - 1]
      assert.equal(fresh5bLink.href, cssDir5b)

      fresh5bLink.emit('load')
      assert.equal(await pPreload5b, 'widget-5b')
      assert.equal(sharedInFlight.size, 0)

      // Direction 5c: reloadStylesheetWithRetry ignores unrelated load on a retargeted link and rechecks cleanly.
      const cssDir5c = `${origin}/assets/Dir5c.css`
      let reload5cSettled = false
      const pReload5c = reloadStylesheetWithRetry(cssDir5c, 1, { origin, doc: simDoc, inFlightStylesheets: sharedInFlight })
        .finally(() => {
          reload5cSettled = true
        })
      const initial5cLink = appended[appended.length - 1]
      assert.equal(initial5cLink.href, `${cssDir5c}?lazy-retry=1`)

      initial5cLink.href = `${origin}/assets/Unrelated5c.css`
      initial5cLink.emit('load')
      await Promise.resolve()
      assert.equal(reload5cSettled, false)
      const recovered5cLink = appended[appended.length - 1]
      assert.notEqual(recovered5cLink, initial5cLink)
      assert.equal(recovered5cLink.href, `${cssDir5c}?lazy-retry=2`)

      recovered5cLink.emit('load')
      await pReload5c
      assert.equal(sharedInFlight.size, 0)

      // Direction 5d: removing an ancestor container holding a pending <link> while inserting a loaded link
      // elsewhere settles both patched Vite helper and reloadStylesheetWithRetry automatically (no second caller).
      const insertExternal = <T extends SimLink | SimContainer>(node: T, parent: SimContainer = simHead): T => {
        node.parentNode = parent
        parent.children.push(node)
        notifyMutation(parent)
        return node
      }

      const cssDir5dVite = `${origin}/assets/Dir5dVite.css`
      const wrapper5dVite = makeContainer()
      const pending5dVite = makeLink()
      pending5dVite.rel = 'stylesheet'
      pending5dVite.href = cssDir5dVite
      insertExternal(pending5dVite, wrapper5dVite)
      insertExternal(wrapper5dVite, simHead)

      const pPreload5dVite = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-5d-vite'), ['assets/Dir5dVite.css'])
      wrapper5dVite.remove()
      const loaded5dViteElsewhere = makeLink()
      loaded5dViteElsewhere.rel = 'stylesheet'
      loaded5dViteElsewhere.href = cssDir5dVite
      loaded5dViteElsewhere.sheet = {}
      insertExternal(loaded5dViteElsewhere, simHead)

      assert.equal(await awaitWithTimeout(pPreload5dVite, 'Vite preload stalled after ancestor removal'), 'widget-5d-vite')
      assert.equal(sharedInFlight.size, 0)

      const cssDir5dRetry = `${origin}/assets/Dir5dRetry.css`
      const origHeadAppend = simHead.appendChild
      const wrapper5dRetry = makeContainer()
      simHead.appendChild = (<T extends SimLink | SimContainer>(node: T): T => {
        simHead.appendChild = origHeadAppend
        wrapper5dRetry.appendChild(node)
        origHeadAppend(wrapper5dRetry)
        return node
      }) as typeof simHead.appendChild

      const pReload5dRetry = reloadStylesheetWithRetry(cssDir5dRetry, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      wrapper5dRetry.remove()
      const loaded5dRetryElsewhere = makeLink()
      loaded5dRetryElsewhere.rel = 'stylesheet'
      loaded5dRetryElsewhere.href = cssDir5dRetry
      loaded5dRetryElsewhere.sheet = {}
      insertExternal(loaded5dRetryElsewhere, simHead)

      await awaitWithTimeout(pReload5dRetry, 'reloadStylesheetWithRetry stalled after ancestor removal')
      assert.equal(sharedInFlight.size, 0)

      // Direction 5e: monotonic retry token allocation after retargeting + failure prevents reusing failed ?lazy-retry=N.
      const cssDir5e = `${origin}/assets/Dir5e.css`
      const pReload5eFirst = reloadStylesheetWithRetry(cssDir5e, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const first5eLink = appended[appended.length - 1]
      assert.equal(first5eLink.href, `${cssDir5e}?lazy-retry=1`)

      first5eLink.href = `${origin}/assets/Unrelated5e.css`
      first5eLink.emit('load')
      await Promise.resolve()
      const retargeted5eLink = appended[appended.length - 1]
      assert.equal(retargeted5eLink.href, `${cssDir5e}?lazy-retry=2`)

      retargeted5eLink.emit('error')
      await assert.rejects(() => pReload5eFirst, /Unable to preload CSS/)

      const pReload5eSecond = reloadStylesheetWithRetry(cssDir5e, 2, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const second5eLink = appended[appended.length - 1]
      assert.equal(second5eLink.href, `${cssDir5e}?lazy-retry=3`)
      second5eLink.emit('load')
      await pReload5eSecond
      assert.equal(sharedInFlight.size, 0)

      // Direction 5f: patched Vite helper also advances retry tokens monotonically across retarget + failure.
      const cssDir5f = `${origin}/assets/Dir5f.css`
      const pPreload5fFirst = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-5f-fail'), ['assets/Dir5f.css'])
      const first5fLink = appended[appended.length - 1]
      assert.equal(first5fLink.href, cssDir5f)
      first5fLink.emit('error')
      await assert.rejects(() => pPreload5fFirst, /Unable to preload CSS/)

      const pPreload5fRetry1 = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-5f-retry1-fail'), ['assets/Dir5f.css'])
      const retry1_5fLink = appended[appended.length - 1]
      assert.equal(retry1_5fLink.href, `${cssDir5f}?lazy-retry=1`)
      retry1_5fLink.href = `${origin}/assets/Unrelated5f.css`
      retry1_5fLink.emit('load')
      await Promise.resolve()
      const retargeted5fLink = appended[appended.length - 1]
      assert.equal(retargeted5fLink.href, `${cssDir5f}?lazy-retry=2`)
      retargeted5fLink.emit('error')
      await assert.rejects(() => pPreload5fRetry1, /Unable to preload CSS/)

      const pPreload5fRetry2 = bootCompleteMod.__vitePreload(() => Promise.resolve('widget-5f-ok'), ['assets/Dir5f.css'])
      const retry2_5fLink = appended[appended.length - 1]
      assert.equal(retry2_5fLink.href, `${cssDir5f}?lazy-retry=3`)
      retry2_5fLink.emit('load')
      assert.equal(await pPreload5fRetry2, 'widget-5f-ok')
      assert.equal(sharedInFlight.size, 0)

      // Monotonic handoff Vite (base) -> reloadStylesheetWithRetry (?lazy-retry=2) -> Vite (?lazy-retry=3).
      const cssHandoff = `${origin}/assets/Handoff.css`
      const pHandoff0 = bootCompleteMod.__vitePreload(() => Promise.resolve('handoff-0'), ['assets/Handoff.css'])
      const handoffLink0 = appended[appended.length - 1]
      assert.equal(handoffLink0.href, cssHandoff)
      handoffLink0.emit('error')
      await assert.rejects(() => pHandoff0, /Unable to preload CSS/)

      const pHandoff2 = reloadStylesheetWithRetry(cssHandoff, 2, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const handoffLink2 = appended[appended.length - 1]
      assert.equal(handoffLink2.href, `${cssHandoff}?lazy-retry=2`)
      handoffLink2.emit('error')
      await assert.rejects(() => pHandoff2, /Unable to preload CSS/)

      const pHandoff3 = bootCompleteMod.__vitePreload(() => Promise.resolve('handoff-3'), ['assets/Handoff.css'])
      const handoffLink3 = appended[appended.length - 1]
      assert.equal(handoffLink3.href, `${cssHandoff}?lazy-retry=3`)
      handoffLink3.emit('load')
      assert.equal(await pHandoff3, 'handoff-3')
      assert.equal(sharedInFlight.size, 0)

      // Concurrent caller arriving after detached link before MutationObserver microtask never reuses ?lazy-retry=1.
      const cssConc = `${origin}/assets/ConcToken.css`
      const pConc0 = bootCompleteMod.__vitePreload(() => Promise.resolve('conc-0'), ['assets/ConcToken.css'])
      const concLink0 = appended[appended.length - 1]
      assert.equal(concLink0.href, cssConc)
      concLink0.emit('error')
      await assert.rejects(() => pConc0, /Unable to preload CSS/)

      const pConcA = bootCompleteMod.__vitePreload(() => Promise.resolve('conc-a'), ['assets/ConcToken.css'])
      const concLink1 = appended[appended.length - 1]
      assert.equal(concLink1.href, `${cssConc}?lazy-retry=1`)
      concLink1.remove()

      const appendedBeforeConcB = appended.length
      const pConcB = bootCompleteMod.__vitePreload(() => Promise.resolve('conc-b'), ['assets/ConcToken.css'])
      assert.equal(appended.length, appendedBeforeConcB + 1)
      const concLink2 = appended[appended.length - 1]
      assert.equal(concLink2.href, `${cssConc}?lazy-retry=2`)

      await Promise.resolve()
      assert.equal(appended.length, appendedBeforeConcB + 1)
      concLink2.emit('load')
      assert.equal(await pConcA, 'conc-a')
      assert.equal(await pConcB, 'conc-b')
      assert.equal(sharedInFlight.size, 0)

      // reloadStylesheetWithRetry skips and removes known-failed replacement links during recheck without hanging.
      const cssSkipFailed = `${origin}/assets/SkipFailed.css`
      const pBad0 = bootCompleteMod.__vitePreload(() => Promise.resolve('skip-bad-0'), ['assets/SkipFailed.css'])
      const badLink0 = appended[appended.length - 1]
      assert.equal(badLink0.href, cssSkipFailed)
      badLink0.emit('error')
      await assert.rejects(() => pBad0, /Unable to preload CSS/)

      const pReloadSkip = reloadStylesheetWithRetry(cssSkipFailed, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const activeSkipLink1 = appended[appended.length - 1]
      assert.equal(activeSkipLink1.href, `${cssSkipFailed}?lazy-retry=1`)
      simHead.appendChild(badLink0 as unknown as SimLink)
      activeSkipLink1.href = `${origin}/assets/UnrelatedSkip.css`
      activeSkipLink1.emit('load')

      assert.equal(headChildren.includes(badLink0 as unknown as SimLink), false)
      const freshSkipLink2 = appended[appended.length - 1]
      assert.equal(freshSkipLink2.href, `${cssSkipFailed}?lazy-retry=2`)
      freshSkipLink2.emit('load')
      await pReloadSkip
      assert.equal(sharedInFlight.size, 0)

      // __valaxyLazyCssDepCollector__ records initial, in-flight, and already-loaded CSS dependencies synchronously.
      const cssCollect = `${origin}/assets/Collected.css`
      const depCollector = new Set<string>()
      scope.__valaxyLazyCssDepCollector__ = depCollector
      const pCollect1 = bootCompleteMod.__vitePreload(() => Promise.resolve('collect-1'), ['assets/Collected.css'])
      assert.equal(depCollector.has(cssCollect), true)
      const collectLink = appended[appended.length - 1]

      depCollector.clear()
      const pCollect2 = bootCompleteMod.__vitePreload(() => Promise.resolve('collect-2'), ['assets/Collected.css'])
      assert.equal(depCollector.has(cssCollect), true)

      collectLink.emit('load')
      assert.equal(await pCollect1, 'collect-1')
      assert.equal(await pCollect2, 'collect-2')

      depCollector.clear()
      const pCollect3 = bootCompleteMod.__vitePreload(() => Promise.resolve('collect-3'), ['assets/Collected.css'])
      assert.equal(depCollector.has(cssCollect), true)
      assert.equal(await pCollect3, 'collect-3')
      delete scope.__valaxyLazyCssDepCollector__
      assert.equal(sharedInFlight.size, 0)

      // Failed links whose .sheet stays truthy (Chromium retargeted-loaded-link error) are never treated as loaded.
      const cssStickyVite = `${origin}/assets/StickyVite.css`
      const pStickyOther = bootCompleteMod.__vitePreload(() => Promise.resolve('sticky-other'), ['assets/StickyOther.css'])
      const stickyLoadedLink = appended[appended.length - 1]
      stickyLoadedLink.emit('load')
      assert.equal(await pStickyOther, 'sticky-other')
      assert.ok(stickyLoadedLink.sheet)
      stickyLoadedLink.href = cssStickyVite
      stickyLoadedLink.emit('error')
      assert.ok(stickyLoadedLink.sheet)
      assert.equal(isStylesheetLoaded(cssStickyVite, { origin, doc: simDoc }), false)

      const pStickyVite = bootCompleteMod.__vitePreload(() => Promise.resolve('sticky-vite-ok'), ['assets/StickyVite.css'])
      assert.equal(headChildren.includes(stickyLoadedLink as unknown as SimLink), false)
      const stickyViteRetry1 = appended[appended.length - 1]
      assert.equal(stickyViteRetry1.href, `${cssStickyVite}?lazy-retry=1`)

      const pStickyOther2 = bootCompleteMod.__vitePreload(() => Promise.resolve('sticky-other-2'), ['assets/StickyOther2.css'])
      const stickyBadWithSheet = appended[appended.length - 1]
      stickyBadWithSheet.emit('load')
      assert.equal(await pStickyOther2, 'sticky-other-2')
      stickyBadWithSheet.href = `${cssStickyVite}?lazy-retry=2`
      stickyBadWithSheet.emit('error')
      assert.ok(stickyBadWithSheet.sheet)

      stickyViteRetry1.href = `${origin}/assets/UnrelatedStickyVite.css`
      stickyViteRetry1.emit('load')
      assert.equal(headChildren.includes(stickyBadWithSheet as unknown as SimLink), false)
      const stickyViteRetry3 = appended[appended.length - 1]
      assert.equal(stickyViteRetry3.href, `${cssStickyVite}?lazy-retry=3`)
      stickyViteRetry3.emit('load')
      assert.equal(await pStickyVite, 'sticky-vite-ok')
      assert.equal(isStylesheetLoaded(cssStickyVite, { origin, doc: simDoc }), true)

      const cssStickyManual = `${origin}/assets/StickyManual.css`
      const pStickyManualOther = bootCompleteMod.__vitePreload(() => Promise.resolve('sticky-manual-other'), ['assets/StickyManualOther.css'])
      const stickyManualLoaded = appended[appended.length - 1]
      stickyManualLoaded.emit('load')
      assert.equal(await pStickyManualOther, 'sticky-manual-other')
      stickyManualLoaded.href = cssStickyManual
      stickyManualLoaded.emit('error')
      assert.ok(stickyManualLoaded.sheet)
      assert.equal(isStylesheetLoaded(cssStickyManual, { origin, doc: simDoc }), false)

      const pStickyManual = reloadStylesheetWithRetry(cssStickyManual, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      assert.equal(headChildren.includes(stickyManualLoaded as unknown as SimLink), false)
      const stickyManualLink1 = appended[appended.length - 1]
      assert.equal(stickyManualLink1.href, `${cssStickyManual}?lazy-retry=1`)

      const pStickyManualOther2 = bootCompleteMod.__vitePreload(() => Promise.resolve('sticky-manual-other-2'), ['assets/StickyManualOther2.css'])
      const stickyManualBad2 = appended[appended.length - 1]
      stickyManualBad2.emit('load')
      assert.equal(await pStickyManualOther2, 'sticky-manual-other-2')
      stickyManualBad2.href = `${cssStickyManual}?lazy-retry=2`
      stickyManualBad2.emit('error')
      assert.ok(stickyManualBad2.sheet)

      stickyManualLink1.href = `${origin}/assets/UnrelatedStickyManual.css`
      stickyManualLink1.emit('load')
      assert.equal(headChildren.includes(stickyManualBad2 as unknown as SimLink), false)
      const stickyManualLink3 = appended[appended.length - 1]
      assert.equal(stickyManualLink3.href, `${cssStickyManual}?lazy-retry=3`)
      stickyManualLink3.emit('load')
      await pStickyManual
      assert.equal(isStylesheetLoaded(cssStickyManual, { origin, doc: simDoc }), true)
      assert.equal(sharedInFlight.size, 0)

      // Manual retry adopting a pending replacement with a higher retry token records it for subsequent Vite preload.
      const cssAdopt = `${origin}/assets/AdoptHigher.css`
      const pAdopt1 = reloadStylesheetWithRetry(cssAdopt, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const adoptLink1 = appended[appended.length - 1]
      assert.equal(adoptLink1.href, `${cssAdopt}?lazy-retry=1`)

      const adoptLink2 = makeLink()
      adoptLink2.rel = 'stylesheet'
      adoptLink2.href = `${cssAdopt}?lazy-retry=2`
      simHead.appendChild(adoptLink2)
      adoptLink1.href = `${origin}/assets/UnrelatedAdopt.css`
      adoptLink1.emit('load')
      assert.equal((scope.__valaxyLazyCssRetryTokens__ as Map<string, number>).get(cssAdopt), 2)

      adoptLink2.emit('error')
      await assert.rejects(() => pAdopt1, /Unable to preload CSS/)

      const pAdoptVite = bootCompleteMod.__vitePreload(() => Promise.resolve('adopt-vite-ok'), ['assets/AdoptHigher.css'])
      const adoptLink3 = appended[appended.length - 1]
      assert.equal(adoptLink3.href, `${cssAdopt}?lazy-retry=3`)
      adoptLink3.emit('load')
      assert.equal(await pAdoptVite, 'adopt-vite-ok')
      assert.equal(sharedInFlight.size, 0)

      // Token-2 edge cases: Vite loaded scan, manual non-failed pending cleanup, and same-canonical active retargets.
      // Case 1: Vite initial scan accepts an already-loaded link with ?lazy-retry=2 while shared counter is at 1.
      const cssScanLoaded2 = `${origin}/assets/ScanLoaded2.css`
      const pScanFail0 = bootCompleteMod.__vitePreload(() => Promise.resolve('scan-fail-0'), ['assets/ScanLoaded2.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pScanFail0, /Unable to preload CSS/)
      const pScanFail1 = bootCompleteMod.__vitePreload(() => Promise.resolve('scan-fail-1'), ['assets/ScanLoaded2.css'])
      const scanLink1 = appended[appended.length - 1]
      assert.equal(scanLink1.href, `${cssScanLoaded2}?lazy-retry=1`)
      scanLink1.emit('error')
      await assert.rejects(() => pScanFail1, /Unable to preload CSS/)

      const scanLoaded2 = makeLink()
      scanLoaded2.rel = 'stylesheet'
      scanLoaded2.href = `${cssScanLoaded2}?lazy-retry=2`
      scanLoaded2.sheet = {}
      headChildren.push(scanLoaded2)
      const pScanAccept2 = bootCompleteMod.__vitePreload(() => Promise.resolve('scan-accept-2'), ['assets/ScanLoaded2.css'])
      assert.equal(await pScanAccept2, 'scan-accept-2')
      scanLoaded2.remove()

      const pScanRestore3 = reloadStylesheetWithRetry(cssScanLoaded2, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const scanLink3 = appended[appended.length - 1]
      assert.equal(scanLink3.href, `${cssScanLoaded2}?lazy-retry=3`)
      scanLink3.emit('load')
      await pScanRestore3

      // Case 2: manual reloadStylesheetWithRetry cleanup removes a non-failed pending link with ?lazy-retry=2.
      const cssManualCleanup2 = `${origin}/assets/ManualCleanup2.css`
      const pCleanupFail1 = reloadStylesheetWithRetry(cssManualCleanup2, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const cleanupLink1 = appended[appended.length - 1]
      assert.equal(cleanupLink1.href, `${cssManualCleanup2}?lazy-retry=1`)
      cleanupLink1.emit('error')
      await assert.rejects(() => pCleanupFail1, /Unable to preload CSS/)

      const pendingCleanup2 = makeLink()
      pendingCleanup2.rel = 'stylesheet'
      pendingCleanup2.href = `${cssManualCleanup2}?lazy-retry=2`
      headChildren.push(pendingCleanup2)
      const pCleanupRetry3 = reloadStylesheetWithRetry(cssManualCleanup2, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      assert.equal(headChildren.includes(pendingCleanup2), false)
      const cleanupLink3 = appended[appended.length - 1]
      assert.equal(cleanupLink3.href, `${cssManualCleanup2}?lazy-retry=3`)
      cleanupLink3.emit('load')
      await pCleanupRetry3

      // Case 3: active Vite retry link (?lazy-retry=1) retargeted to ?lazy-retry=2 on same canonical URL and loaded.
      const cssSameVite = `${origin}/assets/SameCanonicalVite.css`
      const pSameVite0 = bootCompleteMod.__vitePreload(() => Promise.resolve('same-vite-0'), ['assets/SameCanonicalVite.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSameVite0, /Unable to preload CSS/)

      const pSameVite1 = bootCompleteMod.__vitePreload(() => Promise.resolve('same-vite-1'), ['assets/SameCanonicalVite.css'])
      const activeSameVite = appended[appended.length - 1]
      assert.equal(activeSameVite.href, `${cssSameVite}?lazy-retry=1`)
      activeSameVite.href = `${cssSameVite}?lazy-retry=2`
      activeSameVite.emit('load')
      assert.equal(await pSameVite1, 'same-vite-1')
      activeSameVite.remove()

      const pSameVite3 = reloadStylesheetWithRetry(cssSameVite, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const restoringSameVite = appended[appended.length - 1]
      assert.equal(restoringSameVite.href, `${cssSameVite}?lazy-retry=3`)
      restoringSameVite.emit('load')
      await pSameVite3

      // Case 4: active manual retry link (?lazy-retry=1) retargeted to ?lazy-retry=2 on same canonical URL and loaded.
      const cssSameManual = `${origin}/assets/SameCanonicalManual.css`
      const pSameManual1 = reloadStylesheetWithRetry(cssSameManual, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const activeSameManual = appended[appended.length - 1]
      assert.equal(activeSameManual.href, `${cssSameManual}?lazy-retry=1`)
      activeSameManual.href = `${cssSameManual}?lazy-retry=2`
      activeSameManual.emit('load')
      await pSameManual1
      activeSameManual.remove()

      const pSameManual3 = bootCompleteMod.__vitePreload(() => Promise.resolve('same-manual-ok'), ['assets/SameCanonicalManual.css'])
      const restoringSameManual = appended[appended.length - 1]
      assert.equal(restoringSameManual.href, `${cssSameManual}?lazy-retry=3`)
      restoringSameManual.emit('load')
      assert.equal(await pSameManual3, 'same-manual-ok')
      assert.equal(sharedInFlight.size, 0)

      // Concurrent stale retarget (1 -> 2) + removal before MutationObserver runs across all 4 Vite/manual combinations.
      // 1) Vite active -> Vite second caller
      const cssVV = `${origin}/assets/StaleVV.css`
      const pVV0 = bootCompleteMod.__vitePreload(() => Promise.resolve('vv-0'), ['assets/StaleVV.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pVV0, /Unable to preload CSS/)

      const pVV1 = bootCompleteMod.__vitePreload(() => Promise.resolve('vv-1'), ['assets/StaleVV.css'])
      const vvLink1 = appended[appended.length - 1]
      assert.equal(vvLink1.href, `${cssVV}?lazy-retry=1`)
      vvLink1.href = `${cssVV}?lazy-retry=2`
      vvLink1.remove()

      const appendedBeforeVV2 = appended.length
      const pVV2 = bootCompleteMod.__vitePreload(() => Promise.resolve('vv-2'), ['assets/StaleVV.css'])
      assert.equal(appended.length, appendedBeforeVV2 + 1)
      const vvLink3 = appended[appended.length - 1]
      assert.equal(vvLink3.href, `${cssVV}?lazy-retry=3`)
      await Promise.resolve()
      assert.equal(appended.length, appendedBeforeVV2 + 1)
      vvLink3.emit('load')
      assert.equal(await pVV1, 'vv-1')
      assert.equal(await pVV2, 'vv-2')
      assert.equal(sharedInFlight.size, 0)

      // 2) Vite active -> Manual second caller
      const cssVM = `${origin}/assets/StaleVM.css`
      const pVM0 = bootCompleteMod.__vitePreload(() => Promise.resolve('vm-0'), ['assets/StaleVM.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pVM0, /Unable to preload CSS/)

      const pVM1 = bootCompleteMod.__vitePreload(() => Promise.resolve('vm-1'), ['assets/StaleVM.css'])
      const vmLink1 = appended[appended.length - 1]
      assert.equal(vmLink1.href, `${cssVM}?lazy-retry=1`)
      vmLink1.href = `${cssVM}?lazy-retry=2`
      vmLink1.remove()

      const appendedBeforeVM2 = appended.length
      const pVM2 = reloadStylesheetWithRetry(cssVM, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      assert.equal(appended.length, appendedBeforeVM2 + 1)
      const vmLink3 = appended[appended.length - 1]
      assert.equal(vmLink3.href, `${cssVM}?lazy-retry=3`)
      await Promise.resolve()
      assert.equal(appended.length, appendedBeforeVM2 + 1)
      vmLink3.emit('load')
      assert.equal(await pVM1, 'vm-1')
      await pVM2
      assert.equal(sharedInFlight.size, 0)

      // 3) Manual active -> Vite second caller
      const cssMV = `${origin}/assets/StaleMV.css`
      const pMV1 = reloadStylesheetWithRetry(cssMV, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const mvLink1 = appended[appended.length - 1]
      assert.equal(mvLink1.href, `${cssMV}?lazy-retry=1`)
      mvLink1.href = `${cssMV}?lazy-retry=2`
      mvLink1.remove()

      const appendedBeforeMV2 = appended.length
      const pMV2 = bootCompleteMod.__vitePreload(() => Promise.resolve('mv-2'), ['assets/StaleMV.css'])
      assert.equal(appended.length, appendedBeforeMV2 + 1)
      const mvLink3 = appended[appended.length - 1]
      assert.equal(mvLink3.href, `${cssMV}?lazy-retry=3`)
      await Promise.resolve()
      assert.equal(appended.length, appendedBeforeMV2 + 1)
      mvLink3.emit('load')
      await pMV1
      assert.equal(await pMV2, 'mv-2')
      assert.equal(sharedInFlight.size, 0)

      // 4) Manual active -> Manual second caller
      const cssMM = `${origin}/assets/StaleMM.css`
      const pMM1 = reloadStylesheetWithRetry(cssMM, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const mmLink1 = appended[appended.length - 1]
      assert.equal(mmLink1.href, `${cssMM}?lazy-retry=1`)
      mmLink1.href = `${cssMM}?lazy-retry=2`
      mmLink1.remove()

      const appendedBeforeMM2 = appended.length
      const pMM2 = reloadStylesheetWithRetry(cssMM, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      assert.equal(appended.length, appendedBeforeMM2 + 1)
      const mmLink3 = appended[appended.length - 1]
      assert.equal(mmLink3.href, `${cssMM}?lazy-retry=3`)
      await Promise.resolve()
      assert.equal(appended.length, appendedBeforeMM2 + 1)
      mmLink3.emit('load')
      await pMM1
      await pMM2
      assert.equal(sharedInFlight.size, 0)

      // Cross-stylesheet retarget (A.css?lazy-retry=1 -> B.css?lazy-retry=2) + removal before MutationObserver runs
      // must record token 2 under B.css across all 4 Vite/manual combinations.
      const tokenMap = scope.__valaxyLazyCssRetryTokens__ as Map<string, number>

      // 1) Cross-retarget: Vite A -> Vite A, then B must allocate ?lazy-retry=3.
      const cssCrossVVA = `${origin}/assets/CrossVVA.css`
      const cssCrossVVB = `${origin}/assets/CrossVVB.css`
      const pSeedVVB = reloadStylesheetWithRetry(cssCrossVVB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedVVB, /Unable to preload CSS/)

      const pCrossVVA0 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-vv-0'), ['assets/CrossVVA.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pCrossVVA0, /Unable to preload CSS/)

      const pCrossVVA1 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-vv-1'), ['assets/CrossVVA.css'])
      const crossVVLink = appended[appended.length - 1]
      assert.equal(crossVVLink.href, `${cssCrossVVA}?lazy-retry=1`)
      crossVVLink.href = `${cssCrossVVB}?lazy-retry=2`
      crossVVLink.remove()

      const pCrossVVA2 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-vv-2'), ['assets/CrossVVA.css'])
      assert.equal(tokenMap.get(cssCrossVVB), 2)
      const crossVVLinkA2 = appended[appended.length - 1]
      assert.equal(crossVVLinkA2.href, `${cssCrossVVA}?lazy-retry=2`)
      await Promise.resolve()
      crossVVLinkA2.emit('load')
      assert.equal(await pCrossVVA1, 'cross-vv-1')
      assert.equal(await pCrossVVA2, 'cross-vv-2')

      const pCrossVVB3 = reloadStylesheetWithRetry(cssCrossVVB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const crossVVBLink3 = appended[appended.length - 1]
      assert.equal(crossVVBLink3.href, `${cssCrossVVB}?lazy-retry=3`)
      crossVVBLink3.emit('load')
      await pCrossVVB3

      // 2) Cross-retarget: Vite A -> Manual A, then Vite B must allocate ?lazy-retry=3.
      const cssCrossVMA = `${origin}/assets/CrossVMA.css`
      const cssCrossVMB = `${origin}/assets/CrossVMB.css`
      const pSeedVMB = reloadStylesheetWithRetry(cssCrossVMB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedVMB, /Unable to preload CSS/)

      const pCrossVMA0 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-vm-0'), ['assets/CrossVMA.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pCrossVMA0, /Unable to preload CSS/)

      const pCrossVMA1 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-vm-1'), ['assets/CrossVMA.css'])
      const crossVMLink = appended[appended.length - 1]
      assert.equal(crossVMLink.href, `${cssCrossVMA}?lazy-retry=1`)
      crossVMLink.href = `${cssCrossVMB}?lazy-retry=2`
      crossVMLink.remove()

      const pCrossVMA2 = reloadStylesheetWithRetry(cssCrossVMA, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      assert.equal(tokenMap.get(cssCrossVMB), 2)
      const crossVMLinkA2 = appended[appended.length - 1]
      assert.equal(crossVMLinkA2.href, `${cssCrossVMA}?lazy-retry=2`)
      await Promise.resolve()
      crossVMLinkA2.emit('load')
      assert.equal(await pCrossVMA1, 'cross-vm-1')
      await pCrossVMA2

      const pCrossVMB3 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-vm-b3'), ['assets/CrossVMB.css'])
      const crossVMBLink3 = appended[appended.length - 1]
      assert.equal(crossVMBLink3.href, `${cssCrossVMB}?lazy-retry=3`)
      crossVMBLink3.emit('load')
      assert.equal(await pCrossVMB3, 'cross-vm-b3')

      // 3) Cross-retarget: Manual A -> Vite A, then Manual B must allocate ?lazy-retry=3.
      const cssCrossMVA = `${origin}/assets/CrossMVA.css`
      const cssCrossMVB = `${origin}/assets/CrossMVB.css`
      const pSeedMVB = reloadStylesheetWithRetry(cssCrossMVB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedMVB, /Unable to preload CSS/)

      const pCrossMVA1 = reloadStylesheetWithRetry(cssCrossMVA, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const crossMVLink = appended[appended.length - 1]
      assert.equal(crossMVLink.href, `${cssCrossMVA}?lazy-retry=1`)
      crossMVLink.href = `${cssCrossMVB}?lazy-retry=2`
      crossMVLink.remove()

      const pCrossMVA2 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-mv-2'), ['assets/CrossMVA.css'])
      assert.equal(tokenMap.get(cssCrossMVB), 2)
      const crossMVLinkA2 = appended[appended.length - 1]
      assert.equal(crossMVLinkA2.href, `${cssCrossMVA}?lazy-retry=2`)
      await Promise.resolve()
      crossMVLinkA2.emit('load')
      await pCrossMVA1
      assert.equal(await pCrossMVA2, 'cross-mv-2')

      const pCrossMVB3 = reloadStylesheetWithRetry(cssCrossMVB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const crossMVBLink3 = appended[appended.length - 1]
      assert.equal(crossMVBLink3.href, `${cssCrossMVB}?lazy-retry=3`)
      crossMVBLink3.emit('load')
      await pCrossMVB3

      // 4) Cross-retarget: Manual A -> Manual A, then Vite B must allocate ?lazy-retry=3.
      const cssCrossMMA = `${origin}/assets/CrossMMA.css`
      const cssCrossMMB = `${origin}/assets/CrossMMB.css`
      const pSeedMMB = reloadStylesheetWithRetry(cssCrossMMB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedMMB, /Unable to preload CSS/)

      const pCrossMMA1 = reloadStylesheetWithRetry(cssCrossMMA, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const crossMMLink = appended[appended.length - 1]
      assert.equal(crossMMLink.href, `${cssCrossMMA}?lazy-retry=1`)
      crossMMLink.href = `${cssCrossMMB}?lazy-retry=2`
      crossMMLink.remove()

      const pCrossMMA2 = reloadStylesheetWithRetry(cssCrossMMA, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      assert.equal(tokenMap.get(cssCrossMMB), 2)
      const crossMMLinkA2 = appended[appended.length - 1]
      assert.equal(crossMMLinkA2.href, `${cssCrossMMA}?lazy-retry=2`)
      await Promise.resolve()
      crossMMLinkA2.emit('load')
      await pCrossMMA1
      await pCrossMMA2

      const pCrossMMB3 = bootCompleteMod.__vitePreload(() => Promise.resolve('cross-mm-b3'), ['assets/CrossMMB.css'])
      const crossMMBLink3 = appended[appended.length - 1]
      assert.equal(crossMMBLink3.href, `${cssCrossMMB}?lazy-retry=3`)
      crossMMBLink3.emit('load')
      assert.equal(await pCrossMMB3, 'cross-mm-b3')
      assert.equal(sharedInFlight.size, 0)

      // B-first cross-stylesheet retarget (A.css?lazy-retry=1 -> B.css?lazy-retry=2 + remove, then B requested
      // synchronously before A rechecks or MutationObserver runs) across all 4 Vite/manual combinations.
      // 1) B-first: Vite A -> Vite B
      const cssBFirstVVA = `${origin}/assets/BFirstVVA.css`
      const cssBFirstVVB = `${origin}/assets/BFirstVVB.css`
      const pSeedBFVVB = reloadStylesheetWithRetry(cssBFirstVVB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedBFVVB, /Unable to preload CSS/)

      const pBFVVA0 = bootCompleteMod.__vitePreload(() => Promise.resolve('bfirst-vv-a0'), ['assets/BFirstVVA.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pBFVVA0, /Unable to preload CSS/)

      const pBFVVA1 = bootCompleteMod.__vitePreload(() => Promise.resolve('bfirst-vv-a1'), ['assets/BFirstVVA.css'])
      const bfVVLink = appended[appended.length - 1]
      assert.equal(bfVVLink.href, `${cssBFirstVVA}?lazy-retry=1`)
      bfVVLink.href = `${cssBFirstVVB}?lazy-retry=2`
      bfVVLink.remove()

      const pBFVVB3 = bootCompleteMod.__vitePreload(() => Promise.resolve('bfirst-vv-b3'), ['assets/BFirstVVB.css'])
      const bfVVBLink3 = appended[appended.length - 1]
      assert.equal(bfVVBLink3.href, `${cssBFirstVVB}?lazy-retry=3`)
      bfVVBLink3.emit('load')
      assert.equal(await pBFVVB3, 'bfirst-vv-b3')
      await Promise.resolve()
      const bfVVALink2 = appended[appended.length - 1]
      assert.equal(bfVVALink2.href, `${cssBFirstVVA}?lazy-retry=2`)
      bfVVALink2.emit('load')
      assert.equal(await pBFVVA1, 'bfirst-vv-a1')
      assert.equal(sharedInFlight.size, 0)

      // 2) B-first: Vite A -> Manual B
      const cssBFirstVMA = `${origin}/assets/BFirstVMA.css`
      const cssBFirstVMB = `${origin}/assets/BFirstVMB.css`
      const pSeedBFVMB = reloadStylesheetWithRetry(cssBFirstVMB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedBFVMB, /Unable to preload CSS/)

      const pBFVMA0 = bootCompleteMod.__vitePreload(() => Promise.resolve('bfirst-vm-a0'), ['assets/BFirstVMA.css'])
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pBFVMA0, /Unable to preload CSS/)

      const pBFVMA1 = bootCompleteMod.__vitePreload(() => Promise.resolve('bfirst-vm-a1'), ['assets/BFirstVMA.css'])
      const bfVMLink = appended[appended.length - 1]
      assert.equal(bfVMLink.href, `${cssBFirstVMA}?lazy-retry=1`)
      bfVMLink.href = `${cssBFirstVMB}?lazy-retry=2`
      bfVMLink.remove()

      const pBFVMB3 = reloadStylesheetWithRetry(cssBFirstVMB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const bfVMBLink3 = appended[appended.length - 1]
      assert.equal(bfVMBLink3.href, `${cssBFirstVMB}?lazy-retry=3`)
      bfVMBLink3.emit('load')
      await pBFVMB3
      await Promise.resolve()
      const bfVMALink2 = appended[appended.length - 1]
      assert.equal(bfVMALink2.href, `${cssBFirstVMA}?lazy-retry=2`)
      bfVMALink2.emit('load')
      assert.equal(await pBFVMA1, 'bfirst-vm-a1')
      assert.equal(sharedInFlight.size, 0)

      // 3) B-first: Manual A -> Vite B
      const cssBFirstMVA = `${origin}/assets/BFirstMVA.css`
      const cssBFirstMVB = `${origin}/assets/BFirstMVB.css`
      const pSeedBFMVB = reloadStylesheetWithRetry(cssBFirstMVB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedBFMVB, /Unable to preload CSS/)

      const pBFMVA1 = reloadStylesheetWithRetry(cssBFirstMVA, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const bfMVLink = appended[appended.length - 1]
      assert.equal(bfMVLink.href, `${cssBFirstMVA}?lazy-retry=1`)
      bfMVLink.href = `${cssBFirstMVB}?lazy-retry=2`
      bfMVLink.remove()

      const pBFMVB3 = bootCompleteMod.__vitePreload(() => Promise.resolve('bfirst-mv-b3'), ['assets/BFirstMVB.css'])
      const bfMVBLink3 = appended[appended.length - 1]
      assert.equal(bfMVBLink3.href, `${cssBFirstMVB}?lazy-retry=3`)
      bfMVBLink3.emit('load')
      assert.equal(await pBFMVB3, 'bfirst-mv-b3')
      await Promise.resolve()
      const bfMVALink2 = appended[appended.length - 1]
      assert.equal(bfMVALink2.href, `${cssBFirstMVA}?lazy-retry=2`)
      bfMVALink2.emit('load')
      await pBFMVA1
      assert.equal(sharedInFlight.size, 0)

      // 4) B-first: Manual A -> Manual B
      const cssBFirstMMA = `${origin}/assets/BFirstMMA.css`
      const cssBFirstMMB = `${origin}/assets/BFirstMMB.css`
      const pSeedBFMMB = reloadStylesheetWithRetry(cssBFirstMMB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      appended[appended.length - 1].emit('error')
      await assert.rejects(() => pSeedBFMMB, /Unable to preload CSS/)

      const pBFMMA1 = reloadStylesheetWithRetry(cssBFirstMMA, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const bfMMLink = appended[appended.length - 1]
      assert.equal(bfMMLink.href, `${cssBFirstMMA}?lazy-retry=1`)
      bfMMLink.href = `${cssBFirstMMB}?lazy-retry=2`
      bfMMLink.remove()

      const pBFMMB3 = reloadStylesheetWithRetry(cssBFirstMMB, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const bfMMBLink3 = appended[appended.length - 1]
      assert.equal(bfMMBLink3.href, `${cssBFirstMMB}?lazy-retry=3`)
      bfMMBLink3.emit('load')
      await pBFMMB3
      await Promise.resolve()
      const bfMMALink2 = appended[appended.length - 1]
      assert.equal(bfMMALink2.href, `${cssBFirstMMA}?lazy-retry=2`)
      bfMMALink2.emit('load')
      await pBFMMA1
      assert.equal(sharedInFlight.size, 0)

      // Preserves exact query encoding (e.g. %20 vs +) for signed CSS asset URLs on initial load and retries.
      const signedPath = 'assets/Signed.css?sig=a%20b&token=1+2'
      const signedCssUrl = `${origin}/${signedPath}`
      const pSignedFail = bootCompleteMod.__vitePreload(() => Promise.resolve('signed-fail'), [signedPath])
      const signedLink0 = appended[appended.length - 1]
      assert.equal(signedLink0.href, signedCssUrl)
      signedLink0.emit('error')
      await assert.rejects(() => pSignedFail, /Unable to preload CSS/)

      const pSignedRetry = reloadStylesheetWithRetry(signedCssUrl, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const signedLink1 = appended[appended.length - 1]
      assert.equal(signedLink1.href, `${signedCssUrl}&lazy-retry=1`)
      signedLink1.emit('load')
      await pSignedRetry
      assert.equal(isStylesheetLoaded(signedCssUrl, { origin, doc: simDoc }), true)

      // Skips pre-existing disabled stylesheet links and recovers if an active pending link becomes disabled.
      const cssDisabled = `${origin}/assets/DisabledSheet.css`
      const disabledExternal = makeLink()
      disabledExternal.rel = 'stylesheet'
      disabledExternal.href = cssDisabled
      disabledExternal.disabled = true
      headChildren.push(disabledExternal)

      const pDisabledOk = bootCompleteMod.__vitePreload(() => Promise.resolve('disabled-ok'), ['assets/DisabledSheet.css'])
      const activeAfterDisabled = appended[appended.length - 1]
      assert.notEqual(activeAfterDisabled, disabledExternal)
      assert.equal(activeAfterDisabled.href, cssDisabled)
      activeAfterDisabled.disabled = true
      activeAfterDisabled.setAttribute('disabled', '')
      await Promise.resolve()
      const freshAfterToggle = appended[appended.length - 1]
      assert.notEqual(freshAfterToggle, activeAfterDisabled)
      assert.equal(freshAfterToggle.href, `${cssDisabled}?lazy-retry=1`)
      freshAfterToggle.emit('load')
      assert.equal(await pDisabledOk, 'disabled-ok')
      assert.equal(headChildren.includes(disabledExternal), true)

      // Bounds externally-owned pending <link> waits so stalled external links reject and retry instead of hanging.
      scope.__valaxyLazyExternalCssTimeoutMs__ = 20
      const cssStalledExternal = `${origin}/assets/StalledExternal.css`
      const stalledExternal = makeLink()
      stalledExternal.rel = 'stylesheet'
      stalledExternal.href = cssStalledExternal
      headChildren.push(stalledExternal)

      const pStalledExternal = bootCompleteMod.__vitePreload(() => Promise.resolve('stalled-err'), ['assets/StalledExternal.css'])
      await assert.rejects(() => awaitWithTimeout(pStalledExternal, 'Stalled external link hung forever'), /Unable to preload CSS/)
      assert.equal(headChildren.includes(stalledExternal), false)

      const pStalledRecovered = bootCompleteMod.__vitePreload(() => Promise.resolve('stalled-recovered'), ['assets/StalledExternal.css'])
      const stalledRetryLink = appended[appended.length - 1]
      assert.equal(stalledRetryLink.href, `${cssStalledExternal}?lazy-retry=1`)
      stalledRetryLink.emit('load')
      assert.equal(await pStalledRecovered, 'stalled-recovered')

      // Manual retry whose link is replaced by an external pending link still honors external timeout,
      // and an external link whose `.sheet` appears without firing `load` resolves cleanly on timer.
      const cssManualReplaced = `${origin}/assets/ManualReplacedTimeout.css`
      const pManualReplaced = reloadStylesheetWithRetry(cssManualReplaced, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const manualInitialLink = appended[appended.length - 1]
      const adoptedExternal = makeLink()
      adoptedExternal.rel = 'stylesheet'
      adoptedExternal.href = cssManualReplaced
      headChildren.push(adoptedExternal)
      manualInitialLink.remove()
      await Promise.resolve()

      const pJoinedPreload = bootCompleteMod.__vitePreload(() => Promise.resolve('joined-err'), ['assets/ManualReplacedTimeout.css'])
      await assert.rejects(() => awaitWithTimeout(Promise.all([pManualReplaced, pJoinedPreload]), 'Adopted external link in manual retry hung forever'), /Unable to preload CSS/)
      assert.equal(headChildren.includes(adoptedExternal), false)

      const cssSilentSheet = `${origin}/assets/SilentExternalSheet.css`
      const silentSheetLink = makeLink()
      silentSheetLink.rel = 'stylesheet'
      silentSheetLink.href = cssSilentSheet
      headChildren.push(silentSheetLink)
      const pSilentSheet = bootCompleteMod.__vitePreload(() => Promise.resolve('silent-sheet-ok'), ['assets/SilentExternalSheet.css'])
      silentSheetLink.sheet = {}
      assert.equal(await awaitWithTimeout(pSilentSheet, 'External link with .sheet set timed out or rejected'), 'silent-sheet-ok')
      assert.equal(headChildren.includes(silentSheetLink), true)

      delete scope.__valaxyLazyExternalCssTimeoutMs__

      // Fresh Vite and manual retry stylesheet links also have bounded timeouts (settling via .sheet or failing on stall).
      scope.__valaxyLazyCssTimeoutMs__ = 20
      const pFreshViteSilent = bootCompleteMod.__vitePreload(() => Promise.resolve('fresh-vite-sheet-ok'), ['assets/FreshViteSilentSheet.css'])
      const freshViteLink = appended[appended.length - 1]
      freshViteLink.sheet = {}
      assert.equal(await awaitWithTimeout(pFreshViteSilent, 'Fresh Vite link with .sheet set hung'), 'fresh-vite-sheet-ok')

      const pFreshViteStalled = bootCompleteMod.__vitePreload(() => Promise.resolve('fresh-vite-err'), ['assets/FreshViteStalled.css'])
      const stalledFreshViteLink = appended[appended.length - 1]
      await assert.rejects(() => awaitWithTimeout(pFreshViteStalled, 'Fresh Vite stalled link hung'), /Unable to preload CSS/)
      assert.equal(headChildren.includes(stalledFreshViteLink), false)

      const cssFreshManualSilent = `${origin}/assets/FreshManualSilentSheet.css`
      const pFreshManualSilent = reloadStylesheetWithRetry(cssFreshManualSilent, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const freshManualLink = appended[appended.length - 1]
      freshManualLink.sheet = {}
      await awaitWithTimeout(pFreshManualSilent, 'Fresh manual link with .sheet set hung')

      const cssFreshManualStalled = `${origin}/assets/FreshManualStalled.css`
      const pFreshManualStalled = reloadStylesheetWithRetry(cssFreshManualStalled, 1, {
        origin,
        doc: simDoc,
        inFlightStylesheets: sharedInFlight,
      })
      const stalledFreshManualLink = appended[appended.length - 1]
      await assert.rejects(() => awaitWithTimeout(pFreshManualStalled, 'Fresh manual stalled link hung'), /Unable to preload CSS/)
      assert.equal(headChildren.includes(stalledFreshManualLink), false)
      delete scope.__valaxyLazyCssTimeoutMs__

      // Skips pre-existing `media="print"` and CSSOM `sheet.disabled` links when loading screen styles.
      const cssPrintOnly = `${origin}/assets/PrintOnly.css`
      const printLink = makeLink()
      printLink.rel = 'stylesheet'
      printLink.href = cssPrintOnly
      printLink.media = 'print'
      printLink.sheet = {}
      headChildren.push(printLink)
      assert.equal(isStylesheetLoaded(cssPrintOnly, { origin, doc: simDoc }), false)
      const pPrintFallback = bootCompleteMod.__vitePreload(() => Promise.resolve('screen-ok'), ['assets/PrintOnly.css'])
      const screenRetryLink = appended[appended.length - 1]
      assert.notEqual(screenRetryLink, printLink)
      screenRetryLink.emit('load')
      assert.equal(await pPrintFallback, 'screen-ok')

      const cssCssomDisabled = `${origin}/assets/CssomDisabled.css`
      const cssomLink = makeLink()
      cssomLink.rel = 'stylesheet'
      cssomLink.href = cssCssomDisabled
      cssomLink.sheet = { disabled: true }
      headChildren.push(cssomLink)
      assert.equal(isStylesheetLoaded(cssCssomDisabled, { origin, doc: simDoc }), false)
      const pCssomRecovered = bootCompleteMod.__vitePreload(() => Promise.resolve('cssom-ok'), ['assets/CssomDisabled.css'])
      const cssomFreshLink = appended[appended.length - 1]
      assert.notEqual(cssomFreshLink, cssomLink)
      cssomFreshLink.emit('load')
      assert.equal(await pCssomRecovered, 'cssom-ok')

      // Preserves exact empty query segments and trailing periods across Vite preload retries.
      const emptySegPath = 'assets/SignedEmpty.css?sig=a%20b&&flag='
      const emptySegUrl = `${origin}/${emptySegPath}`
      const pEmptyFail = bootCompleteMod.__vitePreload(() => Promise.resolve('empty-fail'), [emptySegPath])
      const emptyLink0 = appended[appended.length - 1]
      assert.equal(emptyLink0.href, emptySegUrl)
      emptyLink0.emit('error')
      await assert.rejects(() => pEmptyFail, /Unable to preload CSS/)
      const pEmptyRetry = bootCompleteMod.__vitePreload(() => Promise.resolve('empty-ok'), [emptySegPath])
      const emptyLink1 = appended[appended.length - 1]
      assert.equal(emptyLink1.href, `${emptySegUrl}&lazy-retry=1`)
      emptyLink1.emit('load')
      assert.equal(await pEmptyRetry, 'empty-ok')
      assert.equal(sharedInFlight.size, 0)

      // MUST_FIX 1: Replacement stylesheet links preserve integrity, crossorigin/non-crossorigin mode, and request attributes across both Vite preload retries and reloadStylesheetWithRetry.
      const cssSri = `${origin}/assets/SriProtected.css`
      const initialSriLink = makeLink()
      initialSriLink.rel = 'stylesheet'
      initialSriLink.href = cssSri
      initialSriLink.setAttribute('integrity', 'sha384-expected-hash')
      initialSriLink.setAttribute('crossorigin', 'use-credentials')
      initialSriLink.setAttribute('referrerpolicy', 'no-referrer')
      initialSriLink.setAttribute('fetchpriority', 'high')
      initialSriLink.setAttribute('nonce', 'sri-nonce-1')
      headChildren.push(initialSriLink)
      // Simulate SRI mismatch failure before __vitePreload runs.
      initialSriLink.emit('error')

      const pSriPreloadFail = bootCompleteMod.__vitePreload(() => Promise.resolve('sri-ok'), ['assets/SriProtected.css'])
      const sriReplacement1 = appended[appended.length - 1]
      assert.notEqual(sriReplacement1, initialSriLink)
      assert.equal(sriReplacement1.getAttribute('integrity'), 'sha384-expected-hash')
      assert.equal(sriReplacement1.getAttribute('crossorigin'), 'use-credentials')
      assert.equal(sriReplacement1.crossOrigin, 'use-credentials')
      assert.equal(sriReplacement1.getAttribute('referrerpolicy'), 'no-referrer')
      assert.equal(sriReplacement1.getAttribute('fetchpriority'), 'high')
      assert.equal(sriReplacement1.getAttribute('nonce'), 'sri-nonce-1')
      sriReplacement1.emit('error')
      await assert.rejects(() => pSriPreloadFail, /Unable to preload CSS/)

      const pSriManualRetry = reloadStylesheetWithRetry(cssSri, 1, { origin, doc: simDoc, inFlightStylesheets: sharedInFlight })
      const sriReplacement2 = appended[appended.length - 1]
      assert.equal(sriReplacement2.getAttribute('integrity'), 'sha384-expected-hash')
      assert.equal(sriReplacement2.getAttribute('crossorigin'), 'use-credentials')
      assert.equal(sriReplacement2.getAttribute('referrerpolicy'), 'no-referrer')
      assert.equal(sriReplacement2.getAttribute('fetchpriority'), 'high')
      sriReplacement2.emit('load')
      await pSriManualRetry

      // Existing no-crossorigin SSR links must also stay non-CORS (`crossorigin` absent) on replacement.
      const cssNoCors = `${origin}/assets/NoCorsStyle.css`
      const initialNoCorsLink = makeLink()
      initialNoCorsLink.rel = 'stylesheet'
      initialNoCorsLink.href = cssNoCors
      initialNoCorsLink.crossOrigin = null
      initialNoCorsLink.setAttribute('integrity', 'sha384-nocors-hash')
      headChildren.push(initialNoCorsLink)
      initialNoCorsLink.emit('error')

      const pNoCorsRetry = bootCompleteMod.__vitePreload(() => Promise.resolve('nocors-ok'), ['assets/NoCorsStyle.css'])
      const noCorsReplacement = appended[appended.length - 1]
      assert.equal(noCorsReplacement.getAttribute('integrity'), 'sha384-nocors-hash')
      assert.equal(noCorsReplacement.hasAttribute('crossorigin'), false)
      assert.equal(noCorsReplacement.crossOrigin, null)
      noCorsReplacement.emit('load')
      assert.equal(await pNoCorsRetry, 'nocors-ok')

      // MUST_FIX 1 (Round 11): Request attributes remain atomic per link and signed failed links reject unsigned loaded siblings.
      const cssAtomic = `${origin}/assets/AtomicUnit.css`
      const signedFailedAtomic = makeLink()
      signedFailedAtomic.rel = 'stylesheet'
      signedFailedAtomic.href = cssAtomic
      signedFailedAtomic.setAttribute('integrity', 'sha384-atomic-hash')
      signedFailedAtomic.setAttribute('crossorigin', 'use-credentials')
      const unsignedSibling = makeLink()
      unsignedSibling.rel = 'stylesheet'
      unsignedSibling.href = cssAtomic
      unsignedSibling.setAttribute('crossorigin', 'anonymous')
      headChildren.push(signedFailedAtomic, unsignedSibling)
      signedFailedAtomic.emit('error')

      const pAtomicPreloadFail = bootCompleteMod.__vitePreload(() => Promise.resolve('atomic-ok'), ['assets/AtomicUnit.css'])
      const atomicReplacement1 = appended[appended.length - 1]
      assert.equal(atomicReplacement1.getAttribute('integrity'), 'sha384-atomic-hash')
      assert.equal(atomicReplacement1.getAttribute('crossorigin'), 'use-credentials')
      assert.equal(atomicReplacement1.crossOrigin, 'use-credentials')
      atomicReplacement1.emit('error')
      await assert.rejects(() => pAtomicPreloadFail, /Unable to preload CSS/)

      const pAtomicManualRetry = reloadStylesheetWithRetry(cssAtomic, 1, { origin, doc: simDoc, inFlightStylesheets: sharedInFlight })
      const atomicReplacement2 = appended[appended.length - 1]
      assert.equal(atomicReplacement2.getAttribute('integrity'), 'sha384-atomic-hash')
      assert.equal(atomicReplacement2.getAttribute('crossorigin'), 'use-credentials')
      atomicReplacement2.emit('load')
      await pAtomicManualRetry

      const cssStrict = `${origin}/assets/StrictSigned.css`
      const strictSignedFailed = makeLink()
      strictSignedFailed.rel = 'stylesheet'
      strictSignedFailed.href = cssStrict
      strictSignedFailed.setAttribute('integrity', 'sha384-strict-only')
      strictSignedFailed.setAttribute('crossorigin', 'anonymous')
      const unsignedLoadedSibling = makeLink()
      unsignedLoadedSibling.rel = 'stylesheet'
      unsignedLoadedSibling.href = cssStrict
      unsignedLoadedSibling.crossOrigin = null
      unsignedLoadedSibling.sheet = {}
      headChildren.push(strictSignedFailed, unsignedLoadedSibling)
      strictSignedFailed.emit('error')

      assert.equal(isStylesheetLoaded(cssStrict, { origin, doc: simDoc }), false)
      const pStrictPreload = bootCompleteMod.__vitePreload(() => Promise.resolve('strict-ok'), ['assets/StrictSigned.css'])
      const strictReplacement = appended[appended.length - 1]
      assert.notEqual(strictReplacement, unsignedLoadedSibling)
      assert.equal(strictReplacement.getAttribute('integrity'), 'sha384-strict-only')
      strictReplacement.emit('load')
      assert.equal(await pStrictPreload, 'strict-ok')

      // SHOULD_FIX 1 (Round 12): Integrity hashes differing only in whitespace or token order are treated as compatible,
      // while recreating a failed link preserves the original integrity attribute string verbatim.
      const cssNorm = `${origin}/assets/NormalizedIntegrity.css`
      const rawIntegrity = '  sha512-bbb   sha384-aaa  sha512-bbb '
      const failedNorm = makeLink()
      failedNorm.rel = 'stylesheet'
      failedNorm.href = cssNorm
      failedNorm.setAttribute('integrity', rawIntegrity)
      failedNorm.setAttribute('crossorigin', 'anonymous')
      const equivLoadedSibling = makeLink()
      equivLoadedSibling.rel = 'stylesheet'
      equivLoadedSibling.href = cssNorm
      equivLoadedSibling.setAttribute('integrity', 'sha384-aaa sha512-bbb')
      equivLoadedSibling.setAttribute('crossorigin', 'anonymous')
      equivLoadedSibling.sheet = {}
      headChildren.push(failedNorm, equivLoadedSibling)
      failedNorm.emit('error')

      assert.equal(isStylesheetLoaded(cssNorm, { origin, doc: simDoc }), true)
      const pNormPreload = bootCompleteMod.__vitePreload(() => Promise.resolve('norm-ok'), ['assets/NormalizedIntegrity.css'])
      assert.equal(await pNormPreload, 'norm-ok')
      await reloadStylesheetWithRetry(cssNorm, 1, { origin, doc: simDoc, inFlightStylesheets: sharedInFlight })

      // When no loaded sibling exists, recreating the link preserves the exact original integrity attribute.
      const cssPreserve = `${origin}/assets/PreserveIntegrity.css`
      const rawPreserveIntegrity = '  sha512-second   sha384-first  '
      const failedPreserve = makeLink()
      failedPreserve.rel = 'stylesheet'
      failedPreserve.href = cssPreserve
      failedPreserve.setAttribute('integrity', rawPreserveIntegrity)
      failedPreserve.setAttribute('crossorigin', 'anonymous')
      headChildren.push(failedPreserve)
      failedPreserve.emit('error')

      const pPreserveReload = reloadStylesheetWithRetry(cssPreserve, 1, { origin, doc: simDoc, inFlightStylesheets: sharedInFlight })
      const preserveReplacement = appended[appended.length - 1]
      assert.equal(preserveReplacement.getAttribute('integrity'), rawPreserveIntegrity)
      preserveReplacement.emit('load')
      await pPreserveReload
    }
    finally {
      if (typeof scope.__valaxyLazyCssTrackingCleanup__ === 'function')
        scope.__valaxyLazyCssTrackingCleanup__()
      for (const [key, entry] of savedGlobals) {
        if (entry.present)
          scope[key] = entry.value
        else
          delete scope[key]
      }
    }
  }, 30_000)

  it('preserves recoverable classification for transient fetch/body/503 failures and rejects overly broad application errors', async () => {
    const origin = 'https://www.yunyoujun.cn'
    const entryUrl = `${origin}/assets/Transient503.js`

    // MUST_FIX 2 (Round 12 & Round 13) & MUST_FIX 1 (Round 14): Narrow error matchers must require TypeError + real URL/path targets.
    assert.equal(isRecoverableModuleLoadError(new Error('Feature initialization failed in dynamically imported module')), false)
    assert.equal(isRecoverableModuleLoadError(new Error('Widget startup: error loading dynamically imported module metadata from configuration')), false)
    assert.equal(isRecoverableModuleLoadError(new Error('Error loading dynamically imported module: metadata')), false)
    assert.equal(isRecoverableModuleLoadError(new TypeError('Error loading dynamically imported module: metadata')), false)
    assert.equal(isRecoverableModuleLoadError(new Error(`Failed to fetch dynamically imported module: ${entryUrl}`)), false)
    assert.equal(isRecoverableModuleLoadError(new TypeError(`Failed to fetch dynamically imported module: ${entryUrl}`)), true)
    assert.equal(isRecoverableModuleLoadError(new TypeError('error loading dynamically imported module: https://www.yunyoujun.cn/assets/App.js')), true)
    assert.equal(isStylesheetPreloadError(new Error('Theme parser rejected https://example.com/custom.css')), false)
    assert.equal(isStylesheetPreloadError(new Error('Bootstrap error: Unable to preload CSS for https://cdn.example.com/widget.css')), false)
    assert.equal(isStylesheetPreloadError(new Error('Unable to preload CSS for theme preview')), false)
    assert.equal(isStylesheetPreloadError(new Error('Unable to preload CSS for https://cdn.example.com/widget.css')), true)

    const OrigBlob = globalThis.Blob
    const createdBlobs: string[] = []
    const revokedBlobs: string[] = []
    const blobSources = new Map<string, string>()
    const loadedBlobs = new Map<string, unknown>()
    globalThis.Blob = class MockBlob {
      textSource: string
      constructor(parts: BlobPart[]) {
        this.textSource = parts.map(part => String(part)).join('')
      }
    } as unknown as typeof Blob

    try {
      const recoveredMap = new Map<string, string>()
      const inFlightRecoveries = new Map<string, Promise<string>>()
      const mkDeps = (fetchFn: (url: string, init?: RequestInit) => Promise<Response>) => ({
        origin,
        recoveredMap,
        inFlightRecoveries,
        createObjectURL: (blob: Blob) => {
          const text = (blob as unknown as { textSource: string }).textSource
          const url = `blob:${origin}/${createdBlobs.length}`
          createdBlobs.push(url)
          blobSources.set(url, text)
          return url
        },
        revokeObjectURL: (url: string) => {
          revokedBlobs.push(url)
          blobSources.delete(url)
        },
        fetchFn,
        importModule: async (url: string) => {
          if (url.startsWith('blob:')) {
            if (loadedBlobs.has(url))
              return loadedBlobs.get(url)
            const source = blobSources.get(url)
            if (source?.includes('export const ok = true;')) {
              const mod = { ok: true }
              loadedBlobs.set(url, mod)
              return mod
            }
            throw new Error(`Unexpected blob source: ${source}`)
          }
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        },
      })

      // 1. Rejected fetch() is wrapped as ModuleSourceFetchError (recoverable).
      await assert.rejects(
        () => importModuleWithRetry(entryUrl, 1, mkDeps(async () => {
          throw new Error('Network connection lost')
        })),
        (err: unknown) => isRecoverableModuleLoadError(err) === true,
      )

      // 2. Rejected res.text() is wrapped as ModuleSourceFetchError (recoverable).
      await assert.rejects(
        () => importModuleWithRetry(entryUrl, 1, mkDeps(async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/javascript' }),
          text: async () => {
            throw new Error('Stream aborted')
          },
        } as unknown as Response))),
        (err: unknown) => isRecoverableModuleLoadError(err) === true,
      )

      // MUST_FIX 3 (Round 15): Non-JS MIME types whose parameters contain "javascript" (e.g. text/plain; profile=javascript)
      // must be rejected as ModuleSourceFetchError before creating any Blob.
      const createdBeforeMime = createdBlobs.length
      await assert.rejects(
        () => importModuleWithRetry(entryUrl, 1, mkDeps(async () => new Response(
          'export const ok = false;',
          { status: 200, headers: { 'content-type': 'text/plain; profile=javascript' } },
        ))),
        (err: unknown) => err instanceof Error && err.name === 'ModuleSourceFetchError' && /Unexpected module content-type/.test(err.message),
      )
      assert.equal(createdBlobs.length, createdBeforeMime)

      // 3. Concurrent callers when caller 1 gets HTTP 503: caller 2 receives recoverable error (never ReservationReleasedError)
      //    and subsequent retry succeeds for both.
      let releaseFirstFetch!: () => void
      const firstFetchGate = new Promise<void>((res) => {
        releaseFirstFetch = res
      })
      let resolveFirstFetchStarted!: () => void
      const firstFetchStarted = new Promise<void>((res) => {
        resolveFirstFetchStarted = res
      })

      const concurrentDeps = mkDeps(async () => {
        resolveFirstFetchStarted()
        await firstFetchGate
        return new Response('Service Unavailable', { status: 503, headers: { 'content-type': 'text/plain' } })
      })
      const p1 = importModuleWithRetry(entryUrl, 1, concurrentDeps)
      await firstFetchStarted
      const p2 = importModuleWithRetry(entryUrl, 1, concurrentDeps)
      releaseFirstFetch()

      const [r1, r2] = await Promise.allSettled([p1, p2])
      assert.equal(r1.status, 'rejected')
      assert.equal(r2.status, 'rejected')
      if (r1.status === 'rejected')
        assert.equal(isRecoverableModuleLoadError(r1.reason), true)
      if (r2.status === 'rejected') {
        assert.equal(isRecoverableModuleLoadError(r2.reason), true)
        assert.doesNotMatch(String(r2.reason), /ReservationReleasedError/)
      }

      const recovered = await importModuleWithRetry(
        entryUrl,
        2,
        mkDeps(async () => new Response('export const ok = true;', { status: 200, headers: { 'content-type': 'text/javascript' } })),
      ) as { ok?: boolean }
      assert.equal(recovered.ok, true)
      assert.equal(inFlightRecoveries.size, 0)

      // SHOULD_FIX 5 (Round 14): Redirected response URL resolves relative `./sibling.js` against the final response directory.
      const redirectEntry = `${origin}/assets/RedirectedWidget.js`
      const redirectedDeps = mkDeps(async (url) => {
        if (url.startsWith(`${redirectEntry}?`)) {
          return {
            ok: true,
            status: 200,
            url: `${origin}/releases/v2/RedirectedWidget.js?lazy-retry=1`,
            headers: new Headers({ 'content-type': 'text/javascript' }),
            text: async () => 'import { val } from "./sibling.js"; export const result = val;',
          } as unknown as Response
        }
        return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } })
      })
      const redirectResolvedDeps: string[] = []
      const redirectLoadedBlobs = new Map<string, { result: string }>()
      const redirectMod = await importModuleWithRetry(redirectEntry, 1, {
        ...redirectedDeps,
        importModule: async (url) => {
          if (url.startsWith('blob:')) {
            if (redirectLoadedBlobs.has(url))
              return redirectLoadedBlobs.get(url)
            const source = blobSources.get(url) ?? ''
            redirectResolvedDeps.push(source)
            const mod = { result: source.includes(`${origin}/releases/v2/sibling.js`) ? 'redirect-ok' : 'wrong-dir' }
            redirectLoadedBlobs.set(url, mod)
            return mod
          }
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        },
      }) as { result?: string }
      assert.equal(redirectMod.result, 'redirect-ok')
      assert.equal(redirectResolvedDeps.some(s => s.includes(`${origin}/releases/v2/sibling.js`)), true)
      assert.equal(redirectResolvedDeps.some(s => s.includes(`${origin}/assets/sibling.js`)), false)

      // MUST_FIX 2 (Round 16): Cross-origin redirected response.url must be refused BEFORE createObjectURL even for self-contained modules.
      const crossOriginEntry = `${origin}/assets/CrossRedirectEntry.js`
      const createdBeforeCrossRedirect = createdBlobs.length
      await assert.rejects(
        () => importModuleWithRetry(crossOriginEntry, 1, mkDeps(async () => ({
          ok: true,
          status: 200,
          type: 'basic',
          url: 'https://evil.example/payload.js',
          headers: new Headers({ 'content-type': 'text/javascript' }),
          text: async () => 'export const ok = true;',
        } as unknown as Response))),
        /Refused cross-origin module response/,
      )
      assert.equal(createdBlobs.length, createdBeforeCrossRedirect)

      // MUST_FIX 3 (Round 16): When retried module has already fetched, linked, and evaluated before throwing on a nested dynamic import,
      // importModuleWithRetry probes link state and refuses to fall back to Blob replay.
      const nestedEvalKey = '__testRetryNoReplayCount__'
      ;(globalThis as Record<string, unknown>)[nestedEvalKey] = 0
      const linkedEntry = `${origin}/assets/AlreadyLinkedNested.js`
      const createdBeforeLinked = createdBlobs.length
      await assert.rejects(
        () => importModuleWithRetry(linkedEntry, 1, {
          ...mkDeps(async () => new Response('export const x = 1;', { status: 200, headers: { 'content-type': 'text/javascript' } })),
          importModule: async (url: string) => {
            if (url === `${linkedEntry}?lazy-retry=1`) {
              ;(globalThis as Record<string, unknown>)[nestedEvalKey] = Number((globalThis as Record<string, unknown>)[nestedEvalKey]) + 1
              throw new TypeError(`Failed to fetch dynamically imported module: ${origin}/assets/MissingChild.js`)
            }
            if (url.startsWith('blob:')) {
              const source = blobSources.get(url) ?? ''
              if (source.includes('__valaxy_link_probe_nonexistent__'))
                throw new SyntaxError(`The requested module '${url}' does not provide an export named '__valaxy_link_probe_nonexistent__'`)
            }
            throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
          },
        }),
        /Failed to fetch dynamically imported module/,
      )
      assert.equal((globalThis as Record<string, unknown>)[nestedEvalKey], 1)
      assert.equal(createdBlobs.length, createdBeforeLinked + 1)

      // SHOULD_FIX 6 (Round 14), SHOULD_FIX 2 (Round 15) & SHOULD_FIX 4 (Round 16):
      // Object/class methods named `import()` (including after an ASI class field ending with `settings.new`) are NOT rejected as dynamic import(),
      // whereas `import(url)` followed by a newline and statement block IS rejected.
      const methodEntry = `${origin}/assets/MethodImport.js`
      const methodPersistentSources = new Map<string, string>()
      const methodBaseDeps = mkDeps(async () => new Response(
        'const settings = { new: 1 }; const commands = { import() { return 42 } }; export class Loader { x = settings.new\nimport(arg) { return arg + 1 } async import2(arg) { return arg } } export const val = commands.import();',
        { status: 200, headers: { 'content-type': 'text/javascript' } },
      ))
      const methodMod = await importModuleWithRetry(methodEntry, 1, {
        ...methodBaseDeps,
        createObjectURL: (blob: Blob) => {
          const url = methodBaseDeps.createObjectURL(blob)
          methodPersistentSources.set(url, (blob as unknown as { textSource: string }).textSource)
          return url
        },
        importModule: async (url) => {
          if (url.startsWith('blob:')) {
            const source = methodPersistentSources.get(url)
            if (source !== undefined)
              return await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`)
          }
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        },
      }) as { val?: number, Loader: new () => { import: (n: number) => number } }
      assert.equal(methodMod.val, 42)
      assert.equal(new methodMod.Loader().import(41), 42)

      const blockAfterCallEntry = `${origin}/assets/BlockAfterImportCall.js`
      const createdBeforeBadImport = createdBlobs.length
      await assert.rejects(
        () => importModuleWithRetry(blockAfterCallEntry, 1, mkDeps(async () => new Response(
          'export function loadWithBlock(url) { import(url)\n { const x = 1; return x; } }',
          { status: 200, headers: { 'content-type': 'text/javascript' } },
        ))),
        /Cannot preserve original module URL semantics via Blob recovery/,
      )
      assert.equal(createdBlobs.length, createdBeforeBadImport)
    }
    finally {
      globalThis.Blob = OrigBlob
    }
  })

  it('handles Chromium-style outer blob probe TypeErrors across probeCanonicalModuleLinkState and speculative dep probes while preserving CSP detection', async () => {
    const origin = 'http://127.0.0.1:4193'
    const OrigBlob = globalThis.Blob
    const blobSources = new Map<string, string>()
    let blobSeq = 0

    class FakeBlob {
      parts: BlobPart[]
      type: string
      textSource: string

      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        this.parts = parts
        this.type = options?.type ?? ''
        this.textSource = parts.map(p => typeof p === 'string' ? p : '').join('')
      }

      async arrayBuffer() {
        return new TextEncoder().encode(this.textSource).buffer
      }
    }

    const createObjectURL = (blob: Blob) => {
      blobSeq += 1
      const url = `blob:${origin}/chromium-probe-${blobSeq}`
      blobSources.set(url, (blob as unknown as { textSource: string }).textSource)
      return url
    }
    const revokeObjectURL = (url: string) => {
      blobSources.delete(url)
    }

    globalThis.Blob = FakeBlob as unknown as typeof Blob
    try {
      // 1) probeCanonicalModuleLinkState: Chromium throws TypeError naming outer probeUrl while sanity blob succeeds -> 'unloadable'.
      const targetUrl = `${origin}/assets/ChromiumTarget.js`
      const unloadableState = await probeCanonicalModuleLinkState(targetUrl, {
        origin,
        createObjectURL,
        revokeObjectURL,
        requireSentinelMatch: true,
        importModule: async (url: string) => {
          const source = blobSources.get(url) ?? ''
          if (source.includes('__valaxy_blob_probe_ok__'))
            return { __valaxy_blob_probe_ok__: 1 }
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        },
      })
      assert.equal(unloadableState, 'unloadable')

      // 2) probeCanonicalModuleLinkState: CSP blocks both probeUrl and sanityUrl -> 'unknown'.
      const cspState = await probeCanonicalModuleLinkState(targetUrl, {
        origin,
        createObjectURL,
        revokeObjectURL,
        requireSentinelMatch: true,
        importModule: async (url: string) => {
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        },
      })
      assert.equal(cspState, 'unknown')

      // 3) importModuleWithRetry: entry + poisoned dep where Chromium-style errors always name the outer imported URL.
      const entryUrl = `${origin}/assets/ChromiumEntry.js`
      const depUrl = `${origin}/assets/ChromiumDep.js`
      const entrySource = 'import { depVal } from "./ChromiumDep.js"; export const result = depVal;'
      const depSource = 'export const depVal = "chromium-dep-ok";'
      const fetchedUrls: string[] = []
      const importedPersistentBlobs = new Map<string, string>()

      const mod = await importModuleWithRetry(entryUrl, 1, {
        origin,
        integrityMap: {},
        recoveredMap: new Map(),
        inFlightRecoveries: new Map(),
        terminalErrors: new Map(),
        createObjectURL: (blob: Blob) => {
          const url = createObjectURL(blob)
          importedPersistentBlobs.set(url, (blob as unknown as { textSource: string }).textSource)
          return url
        },
        revokeObjectURL: (url: string) => {
          revokeObjectURL(url)
        },
        fetchFn: async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          fetchedUrls.push(url)
          if (url === `${entryUrl}?lazy-retry=1`)
            return new Response(entrySource, { status: 200, headers: { 'content-type': 'text/javascript' } })
          if (url === `${depUrl}?lazy-retry=1`)
            return new Response(depSource, { status: 200, headers: { 'content-type': 'text/javascript' } })
          return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/html' } })
        },
        importModule: async (url: string) => {
          const source = importedPersistentBlobs.get(url) ?? ''
          if (source.includes('__valaxy_blob_probe_ok__'))
            return { __valaxy_blob_probe_ok__: 1 }
          if (source.includes('__valaxy_link_probe_nonexistent__'))
            throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
          if (source.includes('from "./ChromiumDep.js"') || source.includes(`from ${JSON.stringify(depUrl)}`))
            throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
          if (source.includes('export const result = depVal') && !source.includes(depUrl))
            return { result: 'chromium-dep-ok' }
          throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
        },
      }) as { result?: string }

      assert.equal(mod.result, 'chromium-dep-ok')
      assert.ok(fetchedUrls.includes(`${entryUrl}?lazy-retry=1`))
      assert.ok(fetchedUrls.includes(`${depUrl}?lazy-retry=1`))
    }
    finally {
      globalThis.Blob = OrigBlob
    }
  })
})
