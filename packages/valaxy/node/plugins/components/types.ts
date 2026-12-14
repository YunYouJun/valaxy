/**
 * Type definitions for Valaxy's built-in Vue 3 components auto-import plugin.
 *
 * Option and resolver shapes remain compatible with `unplugin-vue-components`
 * (MIT, Copyright (c) 2020-PRESENT Anthony Fu).
 */

export type Awaitable<T> = T | PromiseLike<T>

export type FilterPattern = ReadonlyArray<string | RegExp> | string | RegExp | null

export interface ImportInfo {
  as?: string
  name?: string
  from: string
}

export interface ImportInfoLegacy {
  /** @deprecated renamed to `as` */
  name?: string
  /** @deprecated renamed to `name` */
  importName?: string
  /** @deprecated renamed to `from` */
  path: string
  sideEffects?: SideEffectsInfo
}

export type SideEffectsInfo = (ImportInfo | string)[] | ImportInfo | string | undefined

export interface ComponentInfo extends ImportInfo {
  sideEffects?: SideEffectsInfo
}

export type ComponentResolveResult = Awaitable<string | ComponentInfo | null | undefined | void>

export type LegacyComponentResolveResult = Awaitable<string | ComponentInfo | ImportInfoLegacy | null | undefined | void>

export type ComponentResolverFunction = (name: string) => ComponentResolveResult

export type ComponentResolverFunctionInput = (name: string) => LegacyComponentResolveResult

export interface ComponentResolverObject {
  type: 'component' | 'directive'
  resolve: ComponentResolverFunction
}

export interface ComponentResolverObjectInput {
  type: 'component' | 'directive'
  resolve: ComponentResolverFunctionInput
}

export type ComponentResolver = ComponentResolverFunction | ComponentResolverObject

export type ComponentResolverInput = ComponentResolver | ComponentResolverFunctionInput | ComponentResolverObjectInput

export interface TypeImport {
  from: string
  names: string[]
}

export interface StaleCustomComponentEntry {
  name: string
  from?: string
}

export type DeclarationPruner = (name: string, declaration: string, filepath: string) => boolean

/**
 * Options for Valaxy's component auto-import plugin.
 */
export interface ComponentsOptions {
  /**
   * RegExp or glob to match files to be transformed.
   */
  include?: FilterPattern
  /**
   * RegExp or glob to match files to NOT be transformed.
   */
  exclude?: FilterPattern
  /**
   * RegExp or string to match component names that will NOT be imported.
   */
  excludeNames?: FilterPattern
  /**
   * Relative or absolute paths to the directories to search for components.
   * @default 'src/components'
   */
  dirs?: string | string[]
  /**
   * Valid file extensions for components.
   * @default ['vue']
   */
  extensions?: string | string[]
  /**
   * Glob patterns to match file names to be detected as components.
   * When specified, `dirs`, `extensions`, and `directoryAsNamespace` options are ignored.
   */
  globs?: string | string[]
  /**
   * Negated glob patterns to exclude files from being detected as components.
   * @default []
   */
  globsExclude?: string | string[]
  /**
   * Search for subdirectories.
   * @default true
   */
  deep?: boolean
  /**
   * Allow subdirectories as namespace prefix for components.
   * @default false
   */
  directoryAsNamespace?: boolean
  /**
   * Generate components with prefix.
   */
  prefix?: string
  /**
   * Collapse same prefixes (camel-sensitive) of folders and components
   * to prevent duplication inside namespaced component name.
   * Works when `directoryAsNamespace: true`.
   * @default false
   */
  collapseSamePrefixes?: boolean
  /**
   * Subdirectory paths for ignoring namespace prefixes.
   * Works when `directoryAsNamespace: true`.
   * @default []
   */
  globalNamespaces?: string[]
  /**
   * Pass custom resolvers to resolve component or directive imports from their PascalCase names.
   */
  resolvers?: (ComponentResolverInput | ComponentResolverInput[])[]
  /**
   * Apply custom transform over the import path.
   */
  importPathTransform?: (path: string) => string | undefined | void
  /**
   * Transform users' usage of `resolveComponent`/`resolveDirective` as well.
   * @default true
   */
  transformerUserResolveFunctions?: boolean
  /**
   * Generate TypeScript declaration for global components.
   * Accepts a boolean or a path relative to project root.
   * @default true (when `typescript` is installed)
   */
  dts?: boolean | string
  /**
   * Generate TypeScript declaration for global components for TSX support.
   * @default true if `@vitejs/plugin-vue-jsx` is installed
   */
  dtsTsx?: boolean
  /**
   * Do not emit warning on component overriding.
   * @default false
   */
  allowOverrides?: boolean
  /**
   * Auto import for directives.
   * @default true when a directive resolver is registered
   */
  directives?: boolean
  /**
   * Only provide types of components in library (registered globally).
   */
  types?: TypeImport[]
  /**
   * Generate sourcemap for the transformed code.
   * @default true
   */
  sourcemap?: boolean
  /**
   * Save component information into a JSON file for other tools to consume.
   * When set to `true`, saves to `./.components-info.json`.
   * @default false
   */
  dumpComponentsInfo?: boolean | string
  /**
   * Sync mode for `components.d.ts` and `.components-info.json`.
   * - `append`: only append new components to existing files.
   * - `overwrite`: overwrite existing files with current components.
   * - `default`: `append` during dev server, `overwrite` during build.
   * @default 'default'
   */
  syncMode?: 'default' | 'append' | 'overwrite'
}

export type ResolvedComponentsOptions = Omit<
  Required<ComponentsOptions>,
  'resolvers' | 'extensions' | 'dirs' | 'dts' | 'dumpComponentsInfo' | 'globs' | 'globsExclude'
> & {
  root: string
  dirs: string[]
  resolvedDirs: string[]
  extensions: string[]
  globs: string[]
  globsExclude: string[]
  resolvers: ComponentResolverObjectInput[]
  dts: string | false
  dumpComponentsInfo: string | false
}

/**
 * Public and internal integration API exposed via `plugin.api`.
 */
export interface ComponentsPluginAPI {
  /** Resolves a component using the filesystem map or configured resolvers. */
  findComponent: (name: string, filename?: string) => Promise<ComponentInfo | undefined>
  /** Obtain an import statement for a resolved component. */
  stringifyImport: (info: ComponentInfo) => string
  /** Return the discovered filesystem component map (discovering on demand if needed). */
  getComponentNameMap: () => Record<string, ComponentInfo>
  /** Return component usage per transformed SFC path. */
  getComponentUsageMap: () => Record<string, Set<string>>
  /** Return custom components resolved through configured resolvers. */
  getComponentCustomMap: () => Record<string, ComponentInfo>
  /** Remove stale resolver entries and mark them for declaration pruning. */
  removeCustomComponents: (names: Array<string | StaleCustomComponentEntry>) => void
  /** Register a predicate that prunes matching entries during declaration sync. */
  addDeclarationPruner: (pruner: DeclarationPruner) => void
  /** Return resolved plugin options and root directory. */
  getOptions: () => ResolvedComponentsOptions
  /** Check whether a file path matches the active component globs and exclusions. */
  matchesComponentGlob: (filePath: string) => boolean
  /** Resolve a Vite alias for an import specifier; returns `null` for custom/non-string aliases. */
  resolveImportPath: (importPath: string) => string | null
  /** Format a TypeScript declaration value for a component relative to a `.d.ts` file. */
  stringifyDeclaration: (filepath: string, info: ComponentInfo) => string | undefined
  /** Check whether a component name is matched by `excludeNames`. */
  isExcludedName: (name: string) => boolean
  /** Derive the PascalCase component name from a file path using active options. */
  getComponentNameFromPath: (filePath: string) => string
  /** Flush any pending declaration or JSON file writes. */
  flushDeclarations: () => Promise<void>
}
