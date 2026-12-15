/**
 * Runtime context for Valaxy's built-in Vue 3 components auto-import plugin.
 * Derived from `unplugin-vue-components` (MIT, Copyright (c) 2020-PRESENT Anthony Fu).
 */
import type { ResolvedConfig, ViteDevServer } from 'vite'
import type { DeclarationContextState } from './declaration'
import type {
  ComponentInfo,
  ComponentsOptions,
  DeclarationPruner,
  ResolvedComponentsOptions,
  StaleCustomComponentEntry,
} from './types'
import process from 'node:process'
import { slash, toArray } from '@antfu/utils'
import createDebug from 'debug'
import { globSync } from 'tinyglobby'
import { writeComponentsJson, writeDeclaration } from './declaration'
import { resolveComponentsOptions } from './options'
import { createTransformer } from './transform'
import {
  createSerializedWriter,
  extractStaticWatchRoots,
  getNameFromFilePath,
  groupComponentGlobs,
  isExclude,
  matchGlobs,
  normalizeComponentInfo,
  parseId,
  pascalCase,
  resolveViteAliasPath,
} from './utils'

const debug = {
  components: createDebug('valaxy:components:context:components'),
  search: createDebug('valaxy:components:context:search'),
  hmr: createDebug('valaxy:components:context:hmr'),
  declaration: createDebug('valaxy:components:declaration'),
  env: createDebug('valaxy:components:env'),
}

export interface ComponentWatcherLike {
  on: (event: 'add' | 'unlink', listener: (path: string) => void) => unknown
  off: (event: 'add' | 'unlink', listener: (path: string) => void) => unknown
}

export class ComponentsContext {
  rawOptions: ComponentsOptions
  options: ResolvedComponentsOptions
  viteConfig?: ResolvedConfig
  transformer: ReturnType<typeof createTransformer>
  _componentPaths = new Set<string>()
  _componentNameMap: Record<string, ComponentInfo> = {}
  _componentUsageMap: Record<string, Set<string>> = {}
  _componentCustomMap: Record<string, ComponentInfo> = {}
  _directiveCustomMap: Record<string, ComponentInfo> = {}
  _prunedCustomDeclarations = new Map<string, Set<string | null>>()
  _declarationPruners = new Set<DeclarationPruner>()
  _removeUnused = false
  _server?: ViteDevServer
  _serverWatcher?: ViteDevServer['watcher']
  _cleanupServerWatcher?: () => void
  _searched = false
  private _rootKey?: string
  private _discoveryKey?: string
  root = process.cwd()
  sourcemap = true
  dumpComponentsInfoPath: string | false = false

  private _declarationWriter = createSerializedWriter(
    async (removeUnused) => {
      if (!this.options.dts)
        return
      debug.declaration('generating dts')
      await writeDeclaration(this.getDeclarationState(), this.options.dts, removeUnused)
    },
    500,
    error => debug.declaration('failed to write declaration: %O', error),
  )

  private _jsonWriter = createSerializedWriter(
    async (removeUnused) => {
      if (!this.dumpComponentsInfoPath)
        return
      debug.components('generating components-info')
      await writeComponentsJson(this.getDeclarationState(), removeUnused)
    },
    500,
    error => debug.components('failed to write components json: %O', error),
  )

  constructor(rawOptions: ComponentsOptions = {}) {
    this.rawOptions = rawOptions
    this.options = resolveComponentsOptions(rawOptions, this.root)
    this.sourcemap = rawOptions.sourcemap ?? true
    this._removeUnused = this.options.syncMode !== 'append'
    this.dumpComponentsInfoPath = this.options.dumpComponentsInfo
    this.transformer = createTransformer(this)
  }

  private getDeclarationState(): DeclarationContextState {
    return {
      options: this.options,
      componentNameMap: this._componentNameMap,
      componentCustomMap: this._componentCustomMap,
      directiveCustomMap: this._directiveCustomMap,
      prunedCustomDeclarations: this._prunedCustomDeclarations,
      declarationPruners: this._declarationPruners,
      dumpComponentsInfoPath: this.dumpComponentsInfoPath,
    }
  }

  setRoot(root: string, resolveSymlinks = false, command?: 'serve' | 'build') {
    debug.env('root', root)
    const nextOptions = resolveComponentsOptions(this.rawOptions, root, resolveSymlinks)
    const nextKey = JSON.stringify({
      root,
      resolveSymlinks,
      globs: nextOptions.globs,
      globsExclude: nextOptions.globsExclude,
    })

    if (this._rootKey !== undefined && this._rootKey !== root) {
      this._searched = false
      this._componentPaths.clear()
      this._componentNameMap = {}
      this._componentUsageMap = {}
      this._componentCustomMap = {}
      this._directiveCustomMap = {}
      this._prunedCustomDeclarations.clear()
    }
    else if (this._discoveryKey !== undefined && this._discoveryKey !== nextKey) {
      // Same site root with different symlink/discovery settings (e.g. SSR pass):
      // refresh filesystem discovery while preserving resolver declarations.
      this._searched = false
      this._componentPaths.clear()
      this._componentNameMap = {}
    }

    this._rootKey = root
    this._discoveryKey = nextKey
    this.root = root
    this.options = nextOptions
    this.dumpComponentsInfoPath = nextOptions.dumpComponentsInfo
    const isServe = command ? command === 'serve' : Boolean(this._server)
    this._removeUnused = isServe
      ? nextOptions.syncMode === 'overwrite'
      : nextOptions.syncMode !== 'append'
  }

  transform(code: string, id: string) {
    const { path } = parseId(id)
    return this.transformer(code, id, path)
  }

  setupViteServer(server: ViteDevServer) {
    const serverWatcher = server.watcher
    if (this._server === server || this._serverWatcher === serverWatcher)
      return

    this._cleanupServerWatcher?.()
    this._server = server
    this._serverWatcher = serverWatcher
    this._removeUnused = this.options.syncMode === 'overwrite'

    const watchRoots = extractStaticWatchRoots(this.options.resolvedDirs, this.options.globs, this.root)
    if (watchRoots.length > 0)
      serverWatcher.add(watchRoots)

    if (this._searched && this.searchGlob(true)) {
      this.generateDeclaration()
      this.generateComponentsJson()
    }

    const detach = this.attachWatcherListeners(serverWatcher, (filePath, action) => {
      const prevMap = this._componentNameMap
      const changed = action === 'add'
        ? this.addComponents(filePath)
        : this.removeComponents(filePath)
      if (changed)
        this.onUpdate(filePath, prevMap)
    })

    let cleaned = false
    const cleanup = () => {
      if (cleaned)
        return
      cleaned = true
      detach()
      if (this._serverWatcher === serverWatcher) {
        this._server = undefined
        this._serverWatcher = undefined
        this._cleanupServerWatcher = undefined
      }
    }

    const originalWatcherClose = typeof serverWatcher.close === 'function'
      ? serverWatcher.close.bind(serverWatcher)
      : undefined
    if (originalWatcherClose) {
      serverWatcher.close = async () => {
        cleanup()
        return await originalWatcherClose()
      }
    }

    const originalServerClose = typeof server.close === 'function'
      ? server.close.bind(server)
      : undefined
    if (originalServerClose) {
      server.close = async () => {
        cleanup()
        try {
          await originalServerClose()
        }
        finally {
          await this.flushDeclarations()
        }
      }
    }

    this._cleanupServerWatcher = cleanup
    server.httpServer?.once('close', cleanup)
  }

  attachWatcherListeners(
    watcher: ComponentWatcherLike,
    onChange: (filePath: string, action: 'add' | 'unlink') => void,
  ): () => void {
    const handle = (action: 'add' | 'unlink') => (rawPath: string) => {
      if (!this.matchesComponentGlob(rawPath))
        return
      onChange(slash(rawPath), action)
    }
    const onAdd = handle('add')
    const onUnlink = handle('unlink')
    watcher.on('add', onAdd)
    watcher.on('unlink', onUnlink)

    let detached = false
    return () => {
      if (detached)
        return
      detached = true
      watcher.off('add', onAdd)
      watcher.off('unlink', onUnlink)
    }
  }

  matchesComponentGlob(filePath: string): boolean {
    const { globs, globsExclude } = this.options
    return matchGlobs(filePath, globs) && !(globsExclude.length > 0 && matchGlobs(filePath, globsExclude))
  }

  updateUsageMap(path: string, names: string[]) {
    if (!this._componentUsageMap[path])
      this._componentUsageMap[path] = new Set()
    for (const name of names)
      this._componentUsageMap[path].add(name)
  }

  getComponentNameFromPath(filePath: string): string {
    const fileName = getNameFromFilePath(filePath, this.options)
    return this.options.prefix
      ? `${pascalCase(this.options.prefix)}${pascalCase(fileName)}`
      : pascalCase(fileName)
  }

  addComponents(paths: string | string[]): boolean {
    debug.components('add', paths)
    const size = this._componentPaths.size
    for (const p of toArray(paths))
      this._componentPaths.add(slash(p))
    if (this._componentPaths.size !== size) {
      this.updateComponentNameMap()
      return true
    }
    return false
  }

  removeComponents(paths: string | string[]): boolean {
    debug.components('remove', paths)
    const size = this._componentPaths.size
    for (const p of toArray(paths))
      this._componentPaths.delete(slash(p))
    if (this._componentPaths.size !== size) {
      this.updateComponentNameMap()
      return true
    }
    return false
  }

  addCustomComponents(info: ComponentInfo) {
    if (info.as) {
      this._prunedCustomDeclarations.delete(info.as)
      this._componentCustomMap[info.as] = info
    }
  }

  removeCustomComponents(entries: Array<string | StaleCustomComponentEntry>) {
    let changed = false
    for (const entry of toArray(entries)) {
      const name = typeof entry === 'string' ? entry : entry?.name
      const from = typeof entry === 'string' ? undefined : entry?.from
      if (!name)
        continue
      if (name in this._componentCustomMap && (!from || this._componentCustomMap[name]?.from === from)) {
        delete this._componentCustomMap[name]
        changed = true
      }
      let prunedFroms = this._prunedCustomDeclarations.get(name)
      if (!prunedFroms) {
        prunedFroms = new Set()
        this._prunedCustomDeclarations.set(name, prunedFroms)
      }
      const targetKey = from ?? null
      if (!prunedFroms.has(targetKey)) {
        prunedFroms.add(targetKey)
        changed = true
      }
    }
    if (changed) {
      this.generateDeclaration()
      this.generateComponentsJson()
    }
  }

  addDeclarationPruner(pruner: DeclarationPruner) {
    if (typeof pruner === 'function')
      this._declarationPruners.add(pruner)
  }

  addCustomDirectives(info: ComponentInfo) {
    if (info.as)
      this._directiveCustomMap[info.as] = info
  }

  updateComponentNameMap() {
    // Allocate a fresh object so downstream consumers (e.g. lazyComponents) can
    // detect registry changes via reference equality.
    const nextMap: Record<string, ComponentInfo> = {}
    const paths = Array.from(this._componentPaths)
    const priorities = new Map(
      paths.map(path => [path, this.options.globs.findIndex(glob => matchGlobs(path, [glob]))]),
    )

    paths
      .sort((a, b) => (priorities.get(a)! - priorities.get(b)!) || a.localeCompare(b))
      .forEach((path) => {
        const name = this.getComponentNameFromPath(path)
        if (isExclude(name, this.options.excludeNames)) {
          debug.components('exclude', name)
          return
        }
        if (nextMap[name] && !this.options.allowOverrides) {
          console.warn(`[valaxy:components] component "${name}"(${path}) has naming conflicts with other components, ignored.`)
          return
        }
        nextMap[name] = {
          as: name,
          from: path,
        }
      })

    this._componentNameMap = nextMap
    for (const name of Object.keys(this._componentNameMap)) {
      delete this._componentCustomMap[name]
      this._prunedCustomDeclarations.delete(name)
    }
  }

  onUpdate(path: string, previousNameMap?: Record<string, ComponentInfo>) {
    this.generateDeclaration()
    this.generateComponentsJson()
    if (!this._server)
      return

    const affectedNames = new Set<string>([this.getComponentNameFromPath(path)])
    if (previousNameMap) {
      const allNames = new Set([
        ...Object.keys(previousNameMap),
        ...Object.keys(this._componentNameMap),
      ])
      for (const name of allNames) {
        if (previousNameMap[name]?.from !== this._componentNameMap[name]?.from)
          affectedNames.add(name)
      }
    }

    const clientEnv = this._server.environments.client
    const updates = new Map<string, { acceptedPath: string, path: string, timestamp: number, type: 'js-update' }>()
    const timestamp = Date.now()
    let needsFullReload = false

    for (const [sfcPath, used] of Object.entries(this._componentUsageMap)) {
      let touchesConsumer = false
      for (const name of affectedNames) {
        if (used.has(name)) {
          touchesConsumer = true
          break
        }
      }
      if (!touchesConsumer)
        continue

      for (const environment of Object.values(this._server.environments)) {
        const mods = environment.moduleGraph.getModulesByFile(sfcPath)
        if (!mods)
          continue
        for (const mod of mods)
          environment.moduleGraph.invalidateModule(mod)
      }

      const clientMods = clientEnv?.moduleGraph.getModulesByFile(sfcPath)
      if (!clientMods || clientMods.size === 0)
        continue

      // Walk upward through client module graph importers to emit valid HMR boundary URLs
      // (e.g. `/@fs/...` for out-of-root theme/user files) or fall back to full-reload.
      const queue = Array.from(clientMods)
      const visited = new Set(queue)
      while (queue.length > 0 && !needsFullReload) {
        const mod = queue.shift()!
        if (mod.isSelfAccepting && mod.url) {
          if (!updates.has(mod.url)) {
            updates.set(mod.url, {
              acceptedPath: mod.url,
              path: mod.url,
              timestamp,
              type: 'js-update',
            })
          }
          continue
        }
        if (mod.importers.size > 0) {
          for (const importer of mod.importers) {
            if (!visited.has(importer)) {
              visited.add(importer)
              queue.push(importer)
            }
          }
        }
        else {
          needsFullReload = true
        }
      }
    }

    if (needsFullReload) {
      debug.hmr('triggering full-reload for %s', path)
      this._server.ws.send({
        type: 'full-reload',
      })
    }
    else if (updates.size > 0) {
      debug.hmr('updating %d consumers for %s', updates.size, path)
      this._server.ws.send({
        type: 'update',
        updates: Array.from(updates.values()),
      })
    }
  }

  async findComponent(
    name: string,
    type: 'component' | 'directive',
    excludePaths: string[] = [],
  ): Promise<ComponentInfo | undefined> {
    let info = this._componentNameMap[name]
    if (info && !excludePaths.includes(info.from) && !excludePaths.includes(info.from.slice(1)))
      return info

    for (const resolver of this.options.resolvers) {
      if (resolver.type !== type)
        continue
      const result = await resolver.resolve(type === 'directive' ? name.slice(1) : name)
      if (!result)
        continue
      if (typeof result === 'string') {
        info = { as: name, from: result }
      }
      else {
        const normalized = normalizeComponentInfo(result)
        info = { ...normalized, as: normalized.as ?? name }
      }

      if (type === 'component')
        this.addCustomComponents(info)
      else
        this.addCustomDirectives(info)
      return info
    }
  }

  normalizePath(path: string): string {
    const alias = this.viteConfig?.resolve?.alias
    return resolveViteAliasPath(path, alias) ?? path
  }

  searchGlob(force = false): boolean {
    if (!force && this._searched)
      return false
    const groups = groupComponentGlobs(this.root, this.options.globs, this.options.globsExclude)
    const files = groups.flatMap(({ patterns, cwd, ignore }) => globSync(patterns, {
      ignore,
      onlyFiles: true,
      cwd,
      absolute: true,
      expandDirectories: false,
    })).map(slash)

    if (!files.length && !this.options.resolvers.length)
      console.warn('[valaxy:components] no components found')
    debug.search('%d components found.', files.length)

    if (this._searched) {
      const nextSet = new Set(files)
      let changed = nextSet.size !== this._componentPaths.size
      if (!changed) {
        for (const file of nextSet) {
          if (!this._componentPaths.has(file)) {
            changed = true
            break
          }
        }
      }
      if (!changed)
        return false
      this._componentPaths = nextSet
      this.updateComponentNameMap()
      return true
    }

    this._searched = true
    return this.addComponents(files)
  }

  generateDeclaration(removeUnused = this._removeUnused) {
    if (!this.options.dts)
      return
    this._declarationWriter.schedule(removeUnused)
  }

  generateComponentsJson(removeUnused = this._removeUnused) {
    if (!this.dumpComponentsInfoPath)
      return
    this._jsonWriter.schedule(removeUnused)
  }

  async flushDeclaration(forceRemoveUnused?: boolean): Promise<void> {
    if (this.options.dts)
      await this._declarationWriter.flush(forceRemoveUnused)
  }

  async flushDeclarations(forceRemoveUnused?: boolean): Promise<void> {
    const tasks: Promise<void>[] = []
    if (this.options.dts)
      tasks.push(this._declarationWriter.flush(forceRemoveUnused))
    if (this.dumpComponentsInfoPath)
      tasks.push(this._jsonWriter.flush(forceRemoveUnused))
    await Promise.all(tasks)
  }

  async disposeServer(): Promise<void> {
    this._cleanupServerWatcher?.()
    await this.flushDeclarations()
  }

  get componentNameMap() {
    return this._componentNameMap
  }

  get componentUsageMap() {
    return this._componentUsageMap
  }

  get componentCustomMap() {
    return this._componentCustomMap
  }

  get directiveCustomMap() {
    return this._directiveCustomMap
  }
}
