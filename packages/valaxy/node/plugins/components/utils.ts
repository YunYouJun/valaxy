/**
 * Utilities for Valaxy's built-in Vue 3 components auto-import plugin.
 * Derived in part from `unplugin-vue-components` (MIT, Copyright (c) 2020-PRESENT Anthony Fu).
 */
import type { Node } from 'typescript'
import type {
  ComponentInfo,
  FilterPattern,
  ImportInfo,
  ImportInfoLegacy,
  ResolvedComponentsOptions,
} from './types'
import { parse, resolve, win32 } from 'node:path'
import { slash, toArray } from '@antfu/utils'
import picomatch from 'picomatch'
import { isDynamicPattern } from 'tinyglobby'

// tinyglobby makes absolute patterns relative to cwd, which cannot cross Windows volumes.
export function groupComponentGlobs(root: string, globs: string[], exclude: string[]) {
  const volume = (path: string) => win32.parse(path).root
  const current = volume(root)
  const groups = Map.groupBy(globs, volume)
  return Array.from(groups, ([key, patterns]) => ({
    cwd: key === current ? root : key,
    patterns,
    ignore: exclude.filter(pattern => volume(pattern) === key),
  }))
}

export const DISABLE_COMMENT = '/* valaxy-components disabled */'
export const DISABLE_COMMENTS = [
  DISABLE_COMMENT,
  '/* unplugin-vue-components disabled */',
] as const

export async function shouldTransform(code: string): Promise<boolean> {
  // Most modules do not mention the opt-out markers. The generated marker is
  // prepended by our own transform, so it also needs no parser.
  if (!DISABLE_COMMENTS.some(marker => code.includes(marker)))
    return true
  if (DISABLE_COMMENTS.some(marker => code.startsWith(marker)))
    return false

  // A Markdown code example is compiled into a JavaScript string. Only a
  // standalone block comment in the parsed module may opt out of auto-imports.
  const ts = await import('typescript')
  const source = ts.createSourceFile('component.ts', code, ts.ScriptTarget.Latest)

  function hasDisableComment(node: Node): boolean {
    const pos = node.getFullStart()
    const start = node.getStart(source)
    const comments = [
      ...(ts.getLeadingCommentRanges(code, pos) ?? []),
      ...(ts.getTrailingCommentRanges(code, pos) ?? []),
    ]
    return comments.some(comment =>
      comment.kind === ts.SyntaxKind.MultiLineCommentTrivia
      && comment.end <= start
      && DISABLE_COMMENTS.some(marker => code.slice(comment.pos, comment.end) === marker),
    ) || node.getChildren(source).some(hasDisableComment)
  }

  return !hasDisableComment(source)
}

export function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1)
}

export function camelCase(str: string): string {
  return str.replace(/-(\w)/g, (_, c) => (c ? c.toUpperCase() : ''))
}

export function pascalCase(str: string): string {
  return capitalize(camelCase(str))
}

export function kebabCase(key: string): string {
  return key.replace(/([A-Z])/g, ' $1').trim().split(' ').join('-').toLowerCase()
}

export function parseId(id: string): { path: string, query: Record<string, string> } {
  const index = id.indexOf('?')
  if (index < 0)
    return { path: id, query: {} }

  const query = Object.fromEntries(new URLSearchParams(id.slice(index)))
  return {
    path: id.slice(0, index),
    query,
  }
}

export function isEmpty(value: unknown): boolean {
  if (!value || (Array.isArray(value) && value.length === 0))
    return true
  return false
}

export function matchGlobs(filepath: string, globs: string[]): boolean {
  const normalized = slash(filepath)
  for (const glob of globs) {
    const isNegated = glob[0] === '!'
    const pattern = isNegated ? glob.slice(1) : glob
    if (picomatch(pattern)(normalized))
      return !isNegated
  }
  return false
}

export function getTransformedPath(
  path: string,
  importPathTransform?: (path: string) => string | undefined | void,
): string {
  if (importPathTransform) {
    const result = importPathTransform(path)
    if (result != null)
      return result
  }
  return path
}

export function stringifyImport(info: ImportInfo | string): string {
  if (typeof info === 'string')
    return `import '${info}'`
  if (!info.as)
    return `import '${info.from}'`
  if (info.name)
    return `import { ${info.name} as ${info.as} } from '${info.from}'`
  return `import ${info.as} from '${info.from}'`
}

export function normalizeComponentInfo(info: ComponentInfo | ImportInfoLegacy): ComponentInfo {
  if ('path' in info) {
    return {
      from: info.path,
      ...(info.name !== undefined ? { as: info.name } : {}),
      ...(info.importName !== undefined ? { name: info.importName } : {}),
      ...(info.sideEffects !== undefined ? { sideEffects: info.sideEffects } : {}),
    }
  }
  return info
}

export function stringifyComponentImport(
  { as: name, from: path, name: importName, sideEffects }: ComponentInfo,
  options: Pick<ResolvedComponentsOptions, 'importPathTransform'>,
): string {
  const resolvedPath = getTransformedPath(path, options.importPathTransform)
  const imports = [
    stringifyImport({
      as: name,
      from: resolvedPath,
      name: importName,
    }),
  ]
  if (sideEffects) {
    for (const item of toArray(sideEffects))
      imports.push(stringifyImport(item))
  }
  return imports.join(';')
}

export function getNameFromFilePath(
  filePath: string,
  options: Pick<ResolvedComponentsOptions, 'resolvedDirs' | 'directoryAsNamespace' | 'globalNamespaces' | 'collapseSamePrefixes' | 'root'>,
): string {
  const { resolvedDirs, directoryAsNamespace, globalNamespaces, collapseSamePrefixes, root } = options
  const parsedFilePath = parse(slash(filePath))

  let strippedPath = ''
  for (const dir of resolvedDirs) {
    if (parsedFilePath.dir.startsWith(dir)) {
      strippedPath = parsedFilePath.dir.slice(dir.length)
      break
    }
  }

  let folders = strippedPath.slice(1).split('/').filter(Boolean)
  let filename = parsedFilePath.name

  if (filename === 'index' && !directoryAsNamespace) {
    if (isEmpty(folders))
      folders = parsedFilePath.dir.slice(root.length + 1).split('/').filter(Boolean)
    filename = `${folders.slice(-1)[0]}`
    return filename
  }

  if (directoryAsNamespace) {
    if (globalNamespaces.some(name => folders.includes(name)))
      folders = folders.filter(f => !globalNamespaces.includes(f))
    folders = folders.map(f => f.replace(/[^a-z0-9-]/gi, ''))
    if (filename.toLowerCase() === 'index')
      filename = ''

    if (!isEmpty(folders)) {
      let namespaced = [...folders, filename]
      if (collapseSamePrefixes) {
        const collapsed: string[] = []
        for (const fileOrFolderName of namespaced) {
          let cumulativePrefix = ''
          let didCollapse = false
          const pascalCasedName = pascalCase(fileOrFolderName)
          for (const parentFolder of [...collapsed].reverse()) {
            cumulativePrefix = `${parentFolder}${cumulativePrefix}`
            if (pascalCasedName.startsWith(cumulativePrefix)) {
              collapsed.push(pascalCasedName.slice(cumulativePrefix.length))
              didCollapse = true
              break
            }
          }
          if (!didCollapse)
            collapsed.push(pascalCasedName)
        }
        namespaced = collapsed
      }
      filename = namespaced.filter(Boolean).join('-')
    }
    return filename
  }

  return filename
}

export function isExclude(name: string, exclude: FilterPattern | undefined): boolean {
  if (!exclude)
    return false
  if (typeof exclude === 'string')
    return name === exclude
  if (exclude instanceof RegExp)
    return !!name.match(exclude)
  if (Array.isArray(exclude)) {
    for (const item of exclude) {
      if (name === item || name.match(item))
        return true
    }
  }
  return false
}

export interface ViteAliasEntry {
  find: string | RegExp
  replacement: string
  customResolver?: unknown
}

function matchesViteAlias(pattern: string | RegExp, importee: string): boolean {
  if (pattern instanceof RegExp) {
    const re = pattern.global || pattern.sticky
      ? new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''))
      : pattern
    return re.test(importee)
  }
  if (typeof pattern !== 'string' || !pattern || importee.length < pattern.length)
    return false
  if (importee === pattern)
    return true
  const prefix = pattern.endsWith('/') ? pattern : `${pattern}/`
  return importee.startsWith(prefix)
}

export function resolveViteAliasPath(filepath: string, alias: unknown): string | null {
  const entries: ViteAliasEntry[] = Array.isArray(alias)
    ? alias
    : alias && typeof alias === 'object'
      ? Object.entries(alias).map(([find, replacement]) => ({ find, replacement }))
      : []

  for (const entry of entries) {
    if (!entry)
      continue
    const { find, replacement, customResolver } = entry
    if (!matchesViteAlias(find, filepath))
      continue
    if (customResolver || typeof replacement !== 'string')
      return null
    if (find instanceof RegExp) {
      const re = find.global || find.sticky
        ? new RegExp(find.source, find.flags.replace(/[gy]/g, ''))
        : find
      return filepath.replace(re, replacement)
    }
    return replacement + filepath.slice(find.length)
  }
  return filepath
}

/**
 * Extract concrete directory roots from resolved dirs and glob patterns
 * so Chokidar 5 watches empty and external component directories reliably.
 */
export function extractStaticWatchRoots(resolvedDirs: string[], globs: string[], root?: string): string[] {
  const roots = new Set<string>()
  for (const dir of resolvedDirs) {
    if (dir && !dir.startsWith('!'))
      roots.add(slash(dir))
  }

  for (const rawGlob of globs) {
    if (!rawGlob || rawGlob.startsWith('!'))
      continue
    const normalized = slash(rawGlob)
    const prefix = normalized.startsWith('/') ? '/' : ''
    const segments = normalized.split('/').filter(Boolean)
    const staticSegments: string[] = []
    for (const seg of segments) {
      if (isDynamicPattern(seg))
        break
      staticSegments.push(seg)
    }
    if (staticSegments.length === 0)
      continue
    const joined = `${prefix}${staticSegments.join('/')}`
    roots.add(root && !joined.startsWith('/') && !/^[a-z]:\//i.test(joined) ? slash(resolve(root, joined)) : joined)
  }

  return [...roots]
}

export interface SerializedWriter {
  schedule: (removeUnused: boolean) => void
  flush: (removeUnused?: boolean) => Promise<void>
  cancel: () => void
}

/**
 * Coalesces rapid triggers and serializes async read-merge-write runs so
 * concurrent file writes never overlap and `flush()` always awaits the final state.
 */
export function createSerializedWriter(
  run: (removeUnused: boolean) => Promise<void>,
  delayMs = 500,
  onError?: (error: unknown) => void,
): SerializedWriter {
  let timer: ReturnType<typeof setTimeout> | undefined
  let active: Promise<void> | undefined
  let dirty = false
  let pendingRemoveUnused = false
  let lastExec = 0
  let hasError = false

  const startLoop = () => {
    if (active)
      return active

    const exec = (async () => {
      try {
        while (dirty) {
          dirty = false
          const removeUnused = pendingRemoveUnused
          pendingRemoveUnused = false
          lastExec = Date.now()
          try {
            await run(removeUnused)
            hasError = false
          }
          catch (error) {
            hasError = true
            dirty = true
            pendingRemoveUnused = pendingRemoveUnused || removeUnused
            throw error
          }
        }
      }
      finally {
        active = undefined
        if (dirty && !hasError)
          schedule(pendingRemoveUnused)
      }
    })()

    active = exec
    return exec
  }

  const triggerBackground = () => {
    startLoop().catch((error) => {
      onError?.(error)
    })
  }

  function schedule(removeUnused: boolean) {
    dirty = true
    pendingRemoveUnused = pendingRemoveUnused || removeUnused
    hasError = false
    if (active)
      return

    const elapsed = Date.now() - lastExec
    if (elapsed >= delayMs) {
      if (timer) {
        clearTimeout(timer)
        timer = undefined
      }
      triggerBackground()
      return
    }

    if (!timer) {
      timer = setTimeout(() => {
        timer = undefined
        triggerBackground()
      }, delayMs - elapsed)
      timer.unref?.()
    }
  }

  async function flush(removeUnused?: boolean) {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
      dirty = true
    }
    if (removeUnused !== undefined) {
      dirty = true
      pendingRemoveUnused = pendingRemoveUnused || removeUnused
    }
    hasError = false
    let current = active ?? (dirty ? startLoop() : undefined)
    while (current) {
      await current
      current = active ?? (dirty ? startLoop() : undefined)
    }
  }

  function cancel() {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  return {
    schedule,
    flush,
    cancel,
  }
}
