/**
 * Valaxy's built-in Vite + Vue 3 components auto-import plugin.
 *
 * Replaces `unplugin-vue-components` with a Vite-native implementation that
 * shares Valaxy's `roots` override priority, `tinyglobby` scanning, serialized
 * `components.d.ts` generation, and `<Lazy* />` integration contracts while
 * remaining compatible with `ComponentResolver` ecosystems.
 *
 * Derived in part from `unplugin-vue-components` (MIT, Copyright (c) 2020-PRESENT Anthony Fu).
 */
import type { Plugin } from 'vite'
import type { ComponentsOptions, ComponentsPluginAPI } from './types'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { createFilter } from 'vite'
import { ComponentsContext } from './context'
import { stringifyComponentInfo } from './declaration'
import {
  extractStaticWatchRoots,
  isExclude,
  parseId,
  resolveViteAliasPath,
  shouldTransform,
  stringifyComponentImport,
} from './utils'

export { parseDeclaration } from './declaration'
export * from './types'

export function createComponentsPlugin(options: ComponentsOptions = {}): Plugin<ComponentsPluginAPI> {
  const ctx = new ComponentsContext(options)
  let filter = createFilter(ctx.options.include, ctx.options.exclude)

  const api: ComponentsPluginAPI = {
    async findComponent(name, filename) {
      ctx.searchGlob()
      return await ctx.findComponent(name, 'component', filename ? [filename] : [])
    },
    getComponentNameMap() {
      ctx.searchGlob()
      return ctx.componentNameMap
    },
    getComponentUsageMap() {
      return ctx.componentUsageMap
    },
    getComponentCustomMap() {
      return ctx.componentCustomMap
    },
    removeCustomComponents(names) {
      ctx.removeCustomComponents(names)
    },
    addDeclarationPruner(pruner) {
      ctx.addDeclarationPruner(pruner)
    },
    getOptions() {
      return {
        ...ctx.options,
        root: ctx.root,
      }
    },
    matchesComponentGlob(filePath) {
      return ctx.matchesComponentGlob(filePath)
    },
    resolveImportPath(importPath) {
      return resolveViteAliasPath(importPath, ctx.viteConfig?.resolve?.alias)
    },
    stringifyDeclaration(filepath, info) {
      return stringifyComponentInfo(filepath, info, ctx.options.importPathTransform)?.[1]
    },
    isExcludedName(name) {
      return isExclude(name, ctx.options.excludeNames)
    },
    getComponentNameFromPath(filePath) {
      return ctx.getComponentNameFromPath(filePath)
    },
    stringifyImport(info) {
      return stringifyComponentImport(info, ctx.options)
    },
    flushDeclarations() {
      return ctx.flushDeclarations()
    },
  }

  function registerWatchFiles(addWatchFile: (id: string) => void) {
    const watchTargets = new Set<string>(extractStaticWatchRoots(ctx.options.resolvedDirs, ctx.options.globs, ctx.root))
    for (const file of ctx._componentPaths) {
      watchTargets.add(file)
      watchTargets.add(dirname(file))
    }
    for (const target of watchTargets)
      addWatchFile(target)
  }

  return {
    name: 'valaxy:components',
    enforce: 'post',
    api,

    async configResolved(config) {
      ctx.setRoot(config.root, !config.resolve.preserveSymlinks, config.command)
      ctx.viteConfig = config
      ctx.sourcemap = options.sourcemap ?? true
      filter = createFilter(ctx.options.include, ctx.options.exclude)

      if (ctx.options.dts) {
        ctx.searchGlob()
        if (!existsSync(ctx.options.dts))
          await ctx.flushDeclaration(ctx._removeUnused)
        else if (ctx._declarationPruners.size > 0)
          await ctx.flushDeclaration(ctx.options.syncMode === 'overwrite')
      }

      if (ctx.options.dumpComponentsInfo && ctx.dumpComponentsInfoPath) {
        ctx.searchGlob()
        ctx.generateComponentsJson()
        await ctx.flushDeclarations()
      }
    },

    buildStart() {
      if (this.meta?.watchMode && ctx.viteConfig?.command === 'build') {
        const changed = ctx.searchGlob(true)
        if (changed) {
          ctx.generateDeclaration()
          ctx.generateComponentsJson()
        }
        registerWatchFiles(id => this.addWatchFile(id))
      }
    },

    watchChange(id, change) {
      if (ctx.viteConfig?.command !== 'build' || !ctx.matchesComponentGlob(id))
        return
      const changed = change.event === 'create'
        ? ctx.addComponents(id)
        : change.event === 'delete'
          ? ctx.removeComponents(id)
          : false
      if (changed) {
        ctx.generateDeclaration()
        ctx.generateComponentsJson()
      }
    },

    configureServer(server) {
      ctx.setupViteServer(server)
    },

    async transform(code, id) {
      if (!filter(id) || !await shouldTransform(code))
        return null

      const result = await ctx.transform(code, id)
      const sfcPath = ctx.normalizePath(parseId(id).path)
      const used = ctx.componentUsageMap[sfcPath]
      if (this.meta?.watchMode && ctx.viteConfig?.command === 'build' && used && used.size > 0) {
        for (const watchRoot of extractStaticWatchRoots(ctx.options.resolvedDirs, ctx.options.globs, ctx.root))
          this.addWatchFile(watchRoot)
        for (const name of used) {
          const resolved = ctx.componentNameMap[name]?.from ?? ctx.componentCustomMap[name]?.from
          if (resolved)
            this.addWatchFile(resolved)
        }
      }

      if (result) {
        ctx.generateDeclaration()
        ctx.generateComponentsJson()
      }
      return result
    },

    async buildEnd(error) {
      if (error)
        return
      if (ctx.viteConfig?.command === 'build') {
        if (ctx._removeUnused) {
          ctx.generateDeclaration()
          ctx.generateComponentsJson()
        }
        await ctx.flushDeclarations()
      }
    },

    async closeWatcher() {
      try {
        await ctx.flushDeclarations()
      }
      catch (error) {
        ctx.viteConfig?.logger?.error(`[valaxy:components] Failed to flush declarations on close: ${error instanceof Error ? error.message : String(error)}`)
        throw error
      }
    },

    async closeServer() {
      await ctx.flushDeclarations()
    },
  }
}

export default createComponentsPlugin
