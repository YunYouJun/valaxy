/**
 * Option resolution for Valaxy's built-in Vue 3 components auto-import plugin.
 * Derived from `unplugin-vue-components` (MIT, Copyright (c) 2020-PRESENT Anthony Fu).
 */
import type {
  ComponentResolverInput,
  ComponentResolverObjectInput,
  ComponentsOptions,
  ImportInfo,
  ResolvedComponentsOptions,
  TypeImport,
} from './types'
import { realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { slash, toArray } from '@antfu/utils'
import { isPackageExists } from 'local-pkg'
import { escapePath } from 'tinyglobby'

const TYPE_IMPORT_PRESETS: TypeImport[] = [
  {
    from: 'vue-router',
    names: ['RouterView', 'RouterLink'],
  },
  {
    from: 'vue-starport',
    names: ['Starport', 'StarportCarrier'],
  },
]

export function detectTypeImports(): TypeImport[] {
  return TYPE_IMPORT_PRESETS.filter(preset => isPackageExists(preset.from))
}

export function resolveTypeImports(imports: TypeImport[]): ImportInfo[] {
  return imports.flatMap(item =>
    item.names.map(name => ({
      from: item.from,
      name,
      as: name,
    })),
  )
}

export function normalizeResolvers(
  resolvers: (ComponentResolverInput | ComponentResolverInput[])[] = [],
): ComponentResolverObjectInput[] {
  return toArray(resolvers)
    .flat()
    .map(r => (typeof r === 'function' ? { resolve: r, type: 'component' } : r))
}

/**
 * Resolve symlinks up to the nearest existing ancestor so paths inside
 * directories that do not exist yet still match Vite's `config.root`.
 */
export function realpathPrefix(path: string): string {
  try {
    return realpathSync.native(path)
  }
  catch {
    const parent = dirname(path)
    return parent === path ? path : join(realpathPrefix(parent), basename(path))
  }
}

export function resolveComponentsOptions(
  options: ComponentsOptions = {},
  root: string,
  resolveSymlinks = false,
): ResolvedComponentsOptions {
  function resolvePath(raw: string): string {
    const negated = raw.startsWith('!')
    const abs = resolve(root, negated ? raw.slice(1) : raw)
    return (negated ? '!' : '') + slash(resolveSymlinks ? realpathPrefix(abs) : abs)
  }

  const resolvers = normalizeResolvers(options.resolvers)
  const extensions = toArray(options.extensions ?? 'vue')
  const deep = options.deep ?? true
  const dirs = toArray(options.dirs ?? 'src/components')

  let resolvedDirs: string[] = []
  let globs: string[]

  if (options.globs) {
    globs = toArray(options.globs).map(resolvePath)
  }
  else {
    if (!extensions.length)
      throw new Error('[valaxy:components] `extensions` option is required to search for components')

    const extsGlob = extensions.length === 1 ? extensions[0] : `{${extensions.join(',')}}`
    const normalizedDirs = dirs.map(resolvePath)
    resolvedDirs = normalizedDirs.filter(i => !i.startsWith('!'))
    globs = normalizedDirs.map((dir) => {
      const negated = dir.startsWith('!')
      const target = negated ? dir.slice(1) : dir
      const escapedTarget = escapePath(target)
      const pattern = deep ? `${escapedTarget}/**/*.${extsGlob}` : `${escapedTarget}/*.${extsGlob}`
      return negated ? `!${pattern}` : pattern
    })
  }

  const globsExclude = toArray(options.globsExclude ?? []).map(resolvePath)
  globs = globs.filter((item) => {
    if (!item.startsWith('!'))
      return true
    globsExclude.push(item.slice(1))
    return false
  })

  const rawDts = options.dts ?? isPackageExists('typescript')
  const dts = !rawDts
    ? false
    : resolve(root, typeof rawDts === 'string' ? rawDts : 'components.d.ts')

  const rawDump = options.dumpComponentsInfo ?? false
  const dumpComponentsInfo = !rawDump
    ? false
    : resolve(root, typeof rawDump === 'string' ? rawDump : '.components-info.json')

  const types = options.types ?? (dts ? detectTypeImports() : [])
  const directives = options.directives ?? resolvers.some(r => r.type === 'directive')

  return {
    include: options.include ?? [
      /\.vue$/,
      /\.vue\?vue/,
      /\.vue\.[tj]sx?\?vue/,
      /\.vue\?v=/,
    ],
    exclude: options.exclude ?? [
      /[\\/]node_modules[\\/]/,
      /[\\/]\.git[\\/]/,
      /[\\/]\.nuxt[\\/]/,
    ],
    excludeNames: options.excludeNames ?? [],
    dirs,
    resolvedDirs,
    extensions,
    globs,
    globsExclude,
    deep,
    directoryAsNamespace: options.directoryAsNamespace ?? false,
    prefix: options.prefix ?? '',
    collapseSamePrefixes: options.collapseSamePrefixes ?? false,
    globalNamespaces: options.globalNamespaces ?? [],
    resolvers,
    importPathTransform: options.importPathTransform ?? (v => v),
    transformerUserResolveFunctions: options.transformerUserResolveFunctions ?? true,
    dts,
    dtsTsx: options.dtsTsx ?? isPackageExists('@vitejs/plugin-vue-jsx'),
    allowOverrides: options.allowOverrides ?? false,
    directives,
    types,
    sourcemap: options.sourcemap ?? true,
    dumpComponentsInfo,
    syncMode: options.syncMode ?? 'default',
    root,
  }
}
