import type { CssLinkRequestAttrs, DocumentImportMapSnapshot, LazyStylesheetRetryDeps } from './lazy-css-check'
import {
  canonicalizeSameOriginStylesheetUrl,
  canonicalizeStylesheetUrl,
  captureDocumentImportMapState,
  extractSameOriginStylesheetUrl,
  extractStylesheetUrl,
  getCssLinkAttrsMap,
  getDefaultOrigin,
  getEffectiveIntegrityPolicyKey,
  getFailedCssLinks,
  getMatchingStylesheetLinks,
  isAnyOriginStylesheetLoaded,
  isCssLinkCompatible,
  isStylesheetLinkLoaded,
  isStylesheetLoaded,
  isUsableStylesheetLink,
  normalizeAuthoritativeIntegrityMap,
  normalizeIntegrityTokens,
  rememberCssLinkAttrs,
  resolveImportMapBareSpecifier,
  stripLazyRetryFromUrl,
  wouldImportMapRemapUrl,
} from './lazy-css-check'

export type { LazyStylesheetRetryDeps }
export {
  canonicalizeSameOriginStylesheetUrl,
  canonicalizeStylesheetUrl,
  extractSameOriginStylesheetUrl,
  extractStylesheetUrl,
  isAnyOriginStylesheetLoaded,
  isStylesheetLoaded,
}

const RECOVERY_FALLBACK_SYMBOL = Symbol.for('valaxy.lazy.recoveryFallback')

export class RecoveryFallbackToCanonicalError extends Error {
  readonly [RECOVERY_FALLBACK_SYMBOL] = true

  constructor(message: string) {
    super(message)
    this.name = 'RecoveryFallbackToCanonicalError'
  }
}

export function isRecoveryFallbackError(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === 'object'
    && ((error as Record<symbol, unknown>)[RECOVERY_FALLBACK_SYMBOL] === true || error instanceof RecoveryFallbackToCanonicalError),
  )
}

export interface StaticModuleSpecifier {
  start: number
  end: number
  quote: '\'' | '"'
  value: string
}

export interface LazyModuleRetryDeps {
  importModule?: (url: string) => Promise<unknown>
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  createObjectURL?: (blob: Blob) => string
  revokeObjectURL?: (url: string) => void
  origin?: string
  doc?: Document
  integrityMap?: ReadonlyMap<string, string> | Record<string, string>
  recoveredMap?: Map<string, string>
  inFlightRecoveries?: Map<string, Promise<string>>
  terminalErrors?: Map<string, unknown>
  initialFailedDepUrls?: string[]
}

interface ModuleToken {
  type: 'ident' | 'string' | 'punct' | 'template' | 'regex'
  value: string
  start: number
  end: number
  specifier?: StaticModuleSpecifier
  hasEscape?: boolean
  canRegexAfter?: boolean
  isExprColon?: boolean
  isForOfKeyword?: boolean
  memberContainer?: 'obj' | 'class'
  braceDepth: number
  parenDepth: number
  bracketDepth: number
}

const RECOVERED_URLS_KEY = '__valaxyLazyRecoveredModules__'
const IN_FLIGHT_RECOVERIES_KEY = '__valaxyLazyInFlightRecoveries__'
const IN_FLIGHT_STYLESHEETS_KEY = '__valaxyLazyInFlightStylesheets__'
const IN_FLIGHT_STYLESHEET_META_KEY = '__valaxyLazyInFlightStylesheetMeta__'
const CSS_RETRY_TOKENS_KEY = '__valaxyLazyCssRetryTokens__'
const CSS_PRELOAD_ERRORS_KEY = '__valaxyLazyCssPreloadErrors__'
const MANAGED_CSS_LINKS_KEY = '__valaxyLazyManagedCssLinks__'
const NON_REPLAYABLE_EVAL_ERRORS_KEY = '__valaxyLazyNonReplayableEvalErrors__'
const RETRYABLE_LINK_ERRORS_KEY = '__valaxyLazyRetryableLinkErrors__'
const TERMINAL_MODULE_ERRORS_KEY = '__valaxyLazyTerminalModuleErrors__'

function getNonReplayableEvalErrors(): WeakSet<object> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[NON_REPLAYABLE_EVAL_ERRORS_KEY] instanceof WeakSet))
    scope[NON_REPLAYABLE_EVAL_ERRORS_KEY] = new WeakSet<object>()
  return scope[NON_REPLAYABLE_EVAL_ERRORS_KEY] as WeakSet<object>
}

function getRetryableLinkErrors(): WeakSet<object> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[RETRYABLE_LINK_ERRORS_KEY] instanceof WeakSet))
    scope[RETRYABLE_LINK_ERRORS_KEY] = new WeakSet<object>()
  return scope[RETRYABLE_LINK_ERRORS_KEY] as WeakSet<object>
}

/**
 * Mark an error as a pre-execution ESM link error (e.g. missing export) so subsequent retries remain allowed.
 */
export function markRetryableLinkError(error: unknown): void {
  if (error && typeof error === 'object')
    getRetryableLinkErrors().add(error)
}

/**
 * Check whether an error was confirmed to be a pre-execution ESM link error rather than a runtime exception.
 */
export function isRetryableLinkError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && getRetryableLinkErrors().has(error))
}

/**
 * Mark an error as arising after entry fetch/linking succeeded so retries never replay module initialization.
 */
export function markNonReplayableEvalError(error: unknown): void {
  if (error && typeof error === 'object')
    getNonReplayableEvalErrors().add(error)
}

/**
 * Check whether an error was previously marked non-replayable after entry linking/evaluation succeeded.
 */
export function isNonReplayableEvalError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && getNonReplayableEvalErrors().has(error))
}

/**
 * Record a terminal evaluation failure by canonical module URL so sibling viewports never replay it.
 */
export function recordTerminalModuleError(
  moduleUrl: string,
  error: unknown,
  origin?: string,
  terminalErrors?: Map<string, unknown>,
): void {
  const baseOrigin = getDefaultOrigin(origin)
  const canonicalUrl = canonicalizeModuleUrl(moduleUrl, baseOrigin || undefined)
  const map = terminalErrors ?? getGlobalMap<string, unknown>(TERMINAL_MODULE_ERRORS_KEY)
  if (!map.has(canonicalUrl))
    map.set(canonicalUrl, error)
}

/**
 * Return any terminal evaluation error previously recorded for `moduleUrl`.
 */
export function getTerminalModuleError(
  moduleUrl: string,
  origin?: string,
  terminalErrors?: Map<string, unknown>,
): unknown | undefined {
  const baseOrigin = getDefaultOrigin(origin)
  const canonicalUrl = canonicalizeModuleUrl(moduleUrl, baseOrigin || undefined)
  const map = terminalErrors ?? getGlobalMap<string, unknown>(TERMINAL_MODULE_ERRORS_KEY)
  return map.get(canonicalUrl)
}

const IDENT_START_RE = /[\p{ID_Start}$_]/u
const IDENT_CONT_RE = /[\p{ID_Continue}$\u200C\u200D]/u
const HAS_LINE_TERMINATOR_RE = /[\r\n\u2028\u2029]/

const REGEX_PREFIX_PUNCTS = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '?',
  '=',
  '!',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
  '=>',
  '${',
  '...',
  '??',
  '&&',
  '||',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '===',
  '!==',
  '==',
  '!=',
  '<=',
  '>=',
  '<<',
  '>>',
  '>>>',
  '<<=',
  '>>=',
  '>>>=',
  '**',
  '**=',
  '&=',
  '|=',
  '^=',
  '&&=',
  '||=',
  '??=',
])

const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'break',
  'case',
  'continue',
  'debugger',
  'delete',
  'do',
  'else',
  'export',
  'in',
  'instanceof',
  'new',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
])

const OBJ_BRACE_PREFIX_PUNCTS = new Set([
  '=',
  '(',
  '[',
  ',',
  '?',
  ':',
  '!',
  '~',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
  '&',
  '|',
  '^',
  '&&',
  '||',
  '??',
  '${',
  '...',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '===',
  '!==',
  '==',
  '!=',
  '<=',
  '>=',
  '<<',
  '>>',
  '>>>',
  '<<=',
  '>>=',
  '>>>=',
  '**',
  '**=',
  '&=',
  '|=',
  '^=',
  '&&=',
  '||=',
  '??=',
])

const OBJ_BRACE_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'in',
  'instanceof',
  'new',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
])

const COND_PAREN_KEYWORDS = new Set([
  'if',
  'while',
  'with',
])

const MULTI_CHAR_PUNCTS = [
  '>>>=',
  '===',
  '!==',
  '>>>',
  '<<=',
  '>>=',
  '**=',
  '&&=',
  '||=',
  '??=',
  '...',
  '?.',
  '=>',
  '++',
  '--',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '**',
  '<<',
  '>>',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
]

const WAIT_GRAPH_KEY = '__valaxyLazyWaitGraphs__'
const DEP_OWNERS_KEY = '__valaxyLazyDepOwners__'
const OWNER_WAIT_GRAPH_KEY = '__valaxyLazyOwnerWaitGraphs__'
const RECOVERED_VARIANTS_KEY = '__valaxyLazyRecoveredVariants__'
const IN_FLIGHT_VARIANTS_KEY = '__valaxyLazyInFlightVariants__'

class ReservationYieldError extends Error {
  blockingPromise: Promise<string>

  constructor(blockingPromise: Promise<string>) {
    super('Yielded dependency reservation to avoid lock inversion')
    this.blockingPromise = blockingPromise
  }
}

class ReservationReleasedError extends Error {
  constructor() {
    super('Dependency reservation released')
  }
}

function getGlobalMap<K, V>(key: string): Map<K, V> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[key] instanceof Map))
    scope[key] = new Map<K, V>()
  return scope[key] as Map<K, V>
}

function getScopedMap<T extends object>(
  storeKey: string,
  scopeKey: object,
): T {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[storeKey] instanceof WeakMap))
    scope[storeKey] = new WeakMap<object, T>()
  const byRegistry = scope[storeKey] as WeakMap<object, T>
  let map = byRegistry.get(scopeKey)
  if (!map) {
    map = new Map() as unknown as T
    byRegistry.set(scopeKey, map)
  }
  return map
}

function getWaitGraph(inFlightRecoveries: Map<string, Promise<string>>): Map<string, Set<string>> {
  return getScopedMap<Map<string, Set<string>>>(WAIT_GRAPH_KEY, inFlightRecoveries)
}

function getDepOwnerMap(inFlightRecoveries: Map<string, Promise<string>>): Map<string, symbol> {
  return getScopedMap<Map<string, symbol>>(DEP_OWNERS_KEY, inFlightRecoveries)
}

function getOwnerWaitGraph(inFlightRecoveries: Map<string, Promise<string>>): Map<symbol, Set<symbol>> {
  return getScopedMap<Map<symbol, Set<symbol>>>(OWNER_WAIT_GRAPH_KEY, inFlightRecoveries)
}

function wouldCreateCycle<T>(
  graph: Map<T, Set<T>>,
  startNode: T,
  targets: Set<T>,
): boolean {
  if (targets.has(startNode))
    return true

  const visited = new Set<T>([startNode])
  const stack: T[] = [startNode]
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === undefined)
      continue
    const neighbors = graph.get(current)
    if (!neighbors)
      continue
    for (const next of neighbors) {
      if (targets.has(next))
        return true
      if (!visited.has(next)) {
        visited.add(next)
        stack.push(next)
      }
    }
  }
  return false
}

function addGraphEdges<T>(
  graph: Map<T, Set<T>>,
  sources: Set<T>,
  target: T,
): Array<() => void> {
  const cleanups: Array<() => void> = []
  for (const source of sources) {
    let set = graph.get(source)
    if (!set) {
      set = new Set<T>()
      graph.set(source, set)
    }
    if (!set.has(target)) {
      set.add(target)
      const edgeSet = set
      cleanups.push(() => {
        edgeSet.delete(target)
        if (edgeSet.size === 0 && graph.get(source) === edgeSet)
          graph.delete(source)
      })
    }
  }
  return cleanups
}

function withRetryQuery(url: string, attempt: number): string {
  const parsed = new URL(url)
  const parts = parsed.search
    ? parsed.search.slice(1).split('&').filter(part => !/^lazy-retry(?:=|$)/.test(part))
    : []
  parts.push(`lazy-retry=${attempt}`)
  const baseEnd = parsed.href.search(/[?#]/)
  const prefix = baseEnd === -1 ? parsed.href : parsed.href.slice(0, baseEnd)
  return `${prefix}?${parts.join('&')}${parsed.hash}`
}

function canonicalizeModuleUrl(url: string, origin?: string): string {
  const baseOrigin = getDefaultOrigin(origin)
  try {
    const parsed = baseOrigin ? new URL(url, baseOrigin) : new URL(url)
    return stripLazyRetryFromUrl(parsed)
  }
  catch {
    return url
  }
}

/**
 * Canonicalize `url` to a same-origin module URL with retry query parameters stripped,
 * returning `null` for invalid or cross-origin targets.
 */
export function canonicalizeSameOriginModuleUrl(url: string, origin?: string): string | null {
  const baseOrigin = getDefaultOrigin(origin)
  if (!baseOrigin)
    return null
  try {
    const parsed = new URL(url, baseOrigin)
    if (parsed.origin !== baseOrigin)
      return null
    return stripLazyRetryFromUrl(parsed)
  }
  catch {
    return null
  }
}

export interface DynamicImportExportSelector {
  exportName?: string
  unsupportedTransform?: boolean
}

export interface DynamicImportTarget extends DynamicImportExportSelector {
  entryUrl: string
}

function parseThenExportSelector(tokens: ModuleToken[], openParenIdx: number): { exportName: string, closeThenIdx: number } | null {
  let p = openParenIdx + 1
  const matchPropAccess = (idx: number, paramName: string): { exportName: string, next: number } | null => {
    const base = tokens[idx]
    if (!base || base.type !== 'ident' || base.hasEscape || base.value !== paramName)
      return null
    const op = tokens[idx + 1]
    if (op?.type === 'punct' && op.value === '.') {
      const prop = tokens[idx + 2]
      if (prop?.type === 'ident' && !prop.hasEscape)
        return { exportName: prop.value, next: idx + 3 }
      return null
    }
    if (op?.type === 'punct' && op.value === '[') {
      const propStr = tokens[idx + 2]
      const closeBracket = tokens[idx + 3]
      if (propStr?.type === 'string' && propStr.specifier && closeBracket?.type === 'punct' && closeBracket.value === ']')
        return { exportName: propStr.specifier.value, next: idx + 4 }
    }
    return null
  }

  const finishBody = (exprEnd: number, hasBlock: boolean): number | null => {
    let q = exprEnd
    if (hasBlock) {
      if (tokens[q]?.type === 'punct' && tokens[q].value === ';')
        q += 1
      if (tokens[q]?.type !== 'punct' || tokens[q].value !== '}')
        return null
      q += 1
    }
    if (tokens[q]?.type !== 'punct' || tokens[q].value !== ')')
      return null
    return q
  }

  // Case 1: function(m) { return m.x }
  if (tokens[p]?.type === 'ident' && !tokens[p].hasEscape && tokens[p].value === 'function') {
    p += 1
    if (tokens[p]?.type === 'ident')
      p += 1
    if (tokens[p]?.type !== 'punct' || tokens[p].value !== '(')
      return null
    const param = tokens[p + 1]
    if (!param || param.type !== 'ident' || param.hasEscape)
      return null
    if (tokens[p + 2]?.type !== 'punct' || tokens[p + 2].value !== ')')
      return null
    if (tokens[p + 3]?.type !== 'punct' || tokens[p + 3].value !== '{')
      return null
    if (tokens[p + 4]?.type !== 'ident' || tokens[p + 4].hasEscape || tokens[p + 4].value !== 'return')
      return null
    const accessed = matchPropAccess(p + 5, param.value)
    if (!accessed)
      return null
    const closeThenIdx = finishBody(accessed.next, true)
    return closeThenIdx !== null ? { exportName: accessed.exportName, closeThenIdx } : null
  }

  // Case 2: ({ x[: alias] }) => alias | { return alias }
  if (tokens[p]?.type === 'punct' && tokens[p].value === '(' && tokens[p + 1]?.type === 'punct' && tokens[p + 1].value === '{') {
    let q = p + 2
    const propTok = tokens[q]
    const propName = propTok?.type === 'ident' && !propTok.hasEscape
      ? propTok.value
      : propTok?.type === 'string' && propTok.specifier
        ? propTok.specifier.value
        : null
    if (!propName)
      return null
    q += 1
    let localName = propName
    if (tokens[q]?.type === 'punct' && tokens[q].value === ':') {
      const aliasTok = tokens[q + 1]
      if (!aliasTok || aliasTok.type !== 'ident' || aliasTok.hasEscape)
        return null
      localName = aliasTok.value
      q += 2
    }
    if (tokens[q]?.type === 'punct' && tokens[q].value === ',')
      q += 1
    if (tokens[q]?.type !== 'punct' || tokens[q].value !== '}' || tokens[q + 1]?.type !== 'punct' || tokens[q + 1].value !== ')')
      return null
    q += 2
    if (tokens[q]?.type !== 'punct' || tokens[q].value !== '=>')
      return null
    q += 1
    let hasBlock = false
    if (tokens[q]?.type === 'punct' && tokens[q].value === '{') {
      hasBlock = true
      q += 1
      if (tokens[q]?.type !== 'ident' || tokens[q].hasEscape || tokens[q].value !== 'return')
        return null
      q += 1
    }
    const retTok = tokens[q]
    if (!retTok || retTok.type !== 'ident' || retTok.hasEscape || retTok.value !== localName)
      return null
    const closeThenIdx = finishBody(q + 1, hasBlock)
    return closeThenIdx !== null ? { exportName: propName, closeThenIdx } : null
  }

  // Case 3: (m) => m.x | m => m.x | m => { return m.x }
  const hasParens = tokens[p]?.type === 'punct' && tokens[p].value === '('
  if (hasParens)
    p += 1
  const param = tokens[p]
  if (!param || param.type !== 'ident' || param.hasEscape)
    return null
  p += 1
  if (hasParens) {
    if (tokens[p]?.type !== 'punct' || tokens[p].value !== ')')
      return null
    p += 1
  }
  if (tokens[p]?.type !== 'punct' || tokens[p].value !== '=>')
    return null
  p += 1
  let hasBlock = false
  if (tokens[p]?.type === 'punct' && tokens[p].value === '{') {
    hasBlock = true
    p += 1
    if (tokens[p]?.type !== 'ident' || tokens[p].hasEscape || tokens[p].value !== 'return')
      return null
    p += 1
  }
  const accessed = matchPropAccess(p, param.value)
  if (!accessed)
    return null
  const closeThenIdx = finishBody(accessed.next, hasBlock)
  return closeThenIdx !== null ? { exportName: accessed.exportName, closeThenIdx } : null
}

interface ParsedDynamicImportLoader {
  specifier?: string
  exportName?: string
  unsupportedTransform?: boolean
}

const VALAXY_LAZY_GENERATED_LOADER_SYMBOL = Symbol.for('valaxy.lazy.loader')
const VITE_PRELOAD_DEP_ASSET_RE = /\.(?:css|m?js)(?:[?#]|$)/i

function parseDynamicImportLoader(loader: () => unknown): ParsedDynamicImportLoader {
  if (typeof loader !== 'function')
    return {}
  const isTrustedGenerated = Boolean((loader as unknown as Record<PropertyKey, unknown>)[VALAXY_LAZY_GENERATED_LOADER_SYMBOL])
  const source = Function.prototype.toString.call(loader)
  const tokens = tokenizeModule(source)

  const isKw = (idx: number, kw: string) =>
    tokens[idx]?.type === 'ident' && !tokens[idx].hasEscape && tokens[idx].value === kw
  const isPunct = (idx: number, p: string) =>
    tokens[idx]?.type === 'punct' && tokens[idx].value === p
  const findCloseParen = (openParenIdx: number): number => {
    if (!isPunct(openParenIdx, '('))
      return -1
    const targetDepth = tokens[openParenIdx].parenDepth - 1
    for (let i = openParenIdx + 1; i < tokens.length; i += 1) {
      if (tokens[i].type === 'punct' && tokens[i].value === ')' && tokens[i].parenDepth === targetDepth)
        return i
    }
    return -1
  }
  const findCloseBrace = (openBraceIdx: number): number => {
    if (!isPunct(openBraceIdx, '{'))
      return -1
    const targetDepth = tokens[openBraceIdx].braceDepth
    for (let i = openBraceIdx + 1; i < tokens.length; i += 1) {
      if (tokens[i].type === 'punct' && tokens[i].value === '}' && tokens[i].braceDepth === targetDepth)
        return i
    }
    return -1
  }
  const extractStaticSpecifier = (tok: ModuleToken | undefined): string | null => {
    if (!tok)
      return null
    if (tok.type === 'string' && tok.specifier) {
      const val = tok.specifier.value
      return (!val || val.includes('\r') || val.includes('\n')) ? null : val
    }
    if (tok.type === 'template') {
      const raw = source.slice(tok.start, tok.end)
      if (!raw.startsWith('`') || !raw.endsWith('`'))
        return null
      const inner = raw.slice(1, -1)
      if (!inner || inner.includes('\\') || inner.includes('${') || HAS_LINE_TERMINATOR_RE.test(inner))
        return null
      return inner
    }
    return null
  }
  const parseDirectImportCall = (idx: number): { specifier: string, next: number } | null => {
    if (!isKw(idx, 'import') || !isPunct(idx + 1, '('))
      return null
    const closeIdx = findCloseParen(idx + 1)
    if (closeIdx === -1)
      return null
    const specifier = extractStaticSpecifier(tokens[idx + 2])
    if (!specifier)
      return null
    let endArgs = idx + 3
    if (isPunct(endArgs, ','))
      endArgs += 1
    if (endArgs !== closeIdx)
      return null
    return { specifier, next: closeIdx + 1 }
  }

  let dynamicImportCount = 0
  let singleStaticSpecifier: string | undefined
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const tok = tokens[i]
    const prev = tokens[i - 1]
    const isMember = prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.' || prev.value === '#')
    if (!isMember && tok.type === 'ident' && !tok.hasEscape && tok.value === 'import' && tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(') {
      dynamicImportCount += 1
      if (dynamicImportCount === 1) {
        const parsedCall = parseDirectImportCall(i)
        if (parsedCall)
          singleStaticSpecifier = parsedCall.specifier
      }
      else {
        singleStaticSpecifier = undefined
      }
    }
  }
  if (dynamicImportCount === 0)
    return {}

  const failWithSingleSpecifier = (): ParsedDynamicImportLoader => ({
    ...(singleStaticSpecifier ? { specifier: singleStaticSpecifier } : {}),
    unsupportedTransform: true,
  })

  const parseZeroParamHeader = (idx: number): { kind: 'arrow' | 'function', isAsync: boolean, next: number } | null => {
    let p = idx
    let isAsync = false
    if (isKw(p, 'async')) {
      isAsync = true
      p += 1
    }
    if (isKw(p, 'function')) {
      p += 1
      if (tokens[p]?.type === 'ident' && !tokens[p].hasEscape)
        p += 1
      if (!isPunct(p, '(') || !isPunct(p + 1, ')') || !isPunct(p + 2, '{'))
        return null
      return { kind: 'function', isAsync, next: p + 2 }
    }
    if (isPunct(p, '(') && isPunct(p + 1, ')') && isPunct(p + 2, '=>'))
      return { kind: 'arrow', isAsync, next: p + 3 }
    return null
  }
  const parseMemberProp = (idx: number): { exportName: string, next: number } | null => {
    const nextTok = tokens[idx + 1]
    if (isPunct(idx, '.') && nextTok?.type === 'ident' && !nextTok.hasEscape)
      return { exportName: nextTok.value, next: idx + 2 }
    if (isPunct(idx, '[') && nextTok?.type === 'string' && nextTok.specifier && isPunct(idx + 2, ']'))
      return { exportName: nextTok.specifier.value, next: idx + 3 }
    return null
  }
  const parseVitePreloadDepsArg = (idx: number): { next: number, isViteMapDeps: boolean } | null => {
    if (isKw(idx, 'undefined'))
      return { next: idx + 1, isViteMapDeps: false }
    if (isKw(idx, 'void') && tokens[idx + 1]?.type === 'ident' && /^\d+$/.test(tokens[idx + 1].value))
      return { next: idx + 2, isViteMapDeps: false }
    if (isPunct(idx, '[')) {
      let p = idx + 1
      while (p < tokens.length && !isPunct(p, ']')) {
        const assetPath = tokens[p].type === 'string' ? tokens[p].specifier?.value : undefined
        if (!assetPath || !VITE_PRELOAD_DEP_ASSET_RE.test(assetPath))
          return null
        p += 1
        if (isPunct(p, ','))
          p += 1
        else if (!isPunct(p, ']'))
          return null
      }
      return isPunct(p, ']') ? { next: p + 1, isViteMapDeps: false } : null
    }
    // Vite 6+/8+ emits `__vite__mapDeps([0, 1])` for chunk/css deps.
    if (
      tokens[idx]?.type === 'ident'
      && !tokens[idx].hasEscape
      && (tokens[idx].value === '__vite__mapDeps' || isTrustedGenerated)
      && isPunct(idx + 1, '(')
      && isPunct(idx + 2, '[')
    ) {
      let p = idx + 3
      while (p < tokens.length && !isPunct(p, ']')) {
        if (tokens[p].type !== 'ident' || !/^\d+$/.test(tokens[p].value))
          return null
        p += 1
        if (isPunct(p, ','))
          p += 1
        else if (!isPunct(p, ']'))
          return null
      }
      if (!isPunct(p, ']') || !isPunct(p + 1, ')'))
        return null
      return { next: p + 2, isViteMapDeps: tokens[idx].value === '__vite__mapDeps' }
    }
    return null
  }
  const parseVitePreloadThirdArg = (idx: number): { next: number, isImportMetaUrl: boolean } | null => {
    if (isKw(idx, 'import') && isPunct(idx + 1, '.') && isKw(idx + 2, 'meta') && isPunct(idx + 3, '.') && isKw(idx + 4, 'url'))
      return { next: idx + 5, isImportMetaUrl: true }
    if (isKw(idx, 'undefined'))
      return { next: idx + 1, isImportMetaUrl: false }
    if (isKw(idx, 'void') && tokens[idx + 1]?.type === 'ident' && /^\d+$/.test(tokens[idx + 1].value))
      return { next: idx + 2, isImportMetaUrl: false }
    return null
  }
  const parsePreloadCall = (idx: number, allowAwait: boolean): { specifier: string, exportName?: string, next: number } | null => {
    if (tokens[idx]?.type !== 'ident' || tokens[idx].hasEscape || tokens[idx].value === 'import')
      return null
    const calleeName = tokens[idx].value
    if (!isPunct(idx + 1, '('))
      return null
    const closeCallIdx = findCloseParen(idx + 1)
    if (closeCallIdx === -1)
      return null
    const innerHeader = parseZeroParamHeader(idx + 2)
    if (!innerHeader)
      return null
    const innerParsed = parseLoaderBody(innerHeader.next, innerHeader.kind, innerHeader.isAsync, allowAwait && innerHeader.isAsync, false)
    if (!innerParsed)
      return null
    let p = innerParsed.next
    if (!isPunct(p, ','))
      return null
    p += 1
    const depsInfo = parseVitePreloadDepsArg(p)
    if (depsInfo === null)
      return null
    p = depsInfo.next
    let hasImportMetaUrlArg = false
    if (isPunct(p, ',')) {
      const thirdArg = parseVitePreloadThirdArg(p + 1)
      if (thirdArg === null)
        return null
      hasImportMetaUrlArg = thirdArg.isImportMetaUrl
      p = thirdArg.next
    }
    if (p !== closeCallIdx)
      return null
    if (!isTrustedGenerated)
      return null
    void calleeName
    void depsInfo.isViteMapDeps
    void hasImportMetaUrlArg
    return { specifier: innerParsed.specifier, exportName: innerParsed.exportName, next: closeCallIdx + 1 }
  }
  const parseAsyncChain = (
    idx: number,
    allowAwait: boolean,
    allowPreload: boolean,
  ): { specifier: string, exportName?: string, awaited: boolean, next: number } | null => {
    let p = idx
    let awaited = false
    if (allowAwait && isKw(p, 'await')) {
      awaited = true
      p += 1
    }
    let specifier: string
    let exportName: string | undefined
    let next: number
    if (isPunct(p, '(')) {
      const closeParenIdx = findCloseParen(p)
      if (closeParenIdx === -1)
        return null
      const inner = parseAsyncChain(p + 1, allowAwait && !awaited, allowPreload)
      if (!inner || inner.next !== closeParenIdx)
        return null
      specifier = inner.specifier
      exportName = inner.exportName
      awaited = awaited || inner.awaited
      next = closeParenIdx + 1
    }
    else {
      const directCall = parseDirectImportCall(p)
      if (directCall !== null) {
        specifier = directCall.specifier
        next = directCall.next
      }
      else if (allowPreload) {
        const preloadRes = parsePreloadCall(p, allowAwait && !awaited)
        if (!preloadRes)
          return null
        specifier = preloadRes.specifier
        exportName = preloadRes.exportName
        next = preloadRes.next
      }
      else {
        return null
      }
    }

    if (isPunct(next, '.') && isKw(next + 1, 'then') && isPunct(next + 2, '(')) {
      if (exportName !== undefined || awaited)
        return null
      const parsedThen = parseThenExportSelector(tokens, next + 2)
      if (!parsedThen)
        return null
      return { specifier, exportName: parsedThen.exportName, awaited, next: parsedThen.closeThenIdx + 1 }
    }

    return { specifier, exportName, awaited, next }
  }
  const parseReturnValueExpr = (idx: number, isAsync: boolean, allowPreload: boolean): { specifier: string, exportName?: string, next: number } | null => {
    if (isPunct(idx, '(')) {
      const closeParenIdx = findCloseParen(idx)
      if (closeParenIdx !== -1) {
        const chain = parseAsyncChain(idx + 1, isAsync, allowPreload)
        if (chain && chain.next === closeParenIdx) {
          if (chain.awaited && chain.exportName === undefined) {
            const prop = parseMemberProp(closeParenIdx + 1)
            if (prop)
              return { specifier: chain.specifier, exportName: prop.exportName, next: prop.next }
          }
          if (!chain.awaited || chain.exportName === undefined)
            return { specifier: chain.specifier, exportName: chain.exportName, next: closeParenIdx + 1 }
        }
      }
    }
    const chain = parseAsyncChain(idx, isAsync, allowPreload)
    if (!chain)
      return null
    return { specifier: chain.specifier, exportName: chain.exportName, next: chain.next }
  }
  const parseAsyncBlockTwoStatements = (
    openBraceIdx: number,
    closeBraceIdx: number,
    allowPreload: boolean,
  ): { specifier: string, exportName?: string, next: number } | null => {
    let p = openBraceIdx + 1
    if (!isKw(p, 'const') && !isKw(p, 'let') && !isKw(p, 'var'))
      return null
    p += 1

    if (isPunct(p, '{')) {
      p += 1
      const propTok = tokens[p]
      const propName = propTok?.type === 'ident' && !propTok.hasEscape
        ? propTok.value
        : propTok?.type === 'string' && propTok.specifier
          ? propTok.specifier.value
          : null
      if (!propName)
        return null
      p += 1
      let localName = propName
      if (isPunct(p, ':')) {
        const aliasTok = tokens[p + 1]
        if (!aliasTok || aliasTok.type !== 'ident' || aliasTok.hasEscape)
          return null
        localName = aliasTok.value
        p += 2
      }
      if (isPunct(p, ','))
        p += 1
      if (!isPunct(p, '}') || !isPunct(p + 1, '='))
        return null
      p += 2
      const rhs = parseReturnValueExpr(p, true, allowPreload)
      if (!rhs || rhs.exportName !== undefined)
        return null
      p = rhs.next
      if (isPunct(p, ';'))
        p += 1
      if (!isKw(p, 'return'))
        return null
      p += 1
      const retTok = tokens[p]
      if (!retTok || retTok.type !== 'ident' || retTok.hasEscape || retTok.value !== localName)
        return null
      p += 1
      if (isPunct(p, ';'))
        p += 1
      if (p !== closeBraceIdx)
        return null
      return { specifier: rhs.specifier, exportName: propName, next: closeBraceIdx + 1 }
    }

    const varTok = tokens[p]
    if (!varTok || varTok.type !== 'ident' || varTok.hasEscape)
      return null
    p += 1
    if (!isPunct(p, '='))
      return null
    p += 1
    const rhs = parseReturnValueExpr(p, true, allowPreload)
    if (!rhs || rhs.exportName !== undefined)
      return null
    p = rhs.next
    if (isPunct(p, ';'))
      p += 1
    if (!isKw(p, 'return'))
      return null
    p += 1
    const retVar = tokens[p]
    if (!retVar || retVar.type !== 'ident' || retVar.hasEscape || retVar.value !== varTok.value)
      return null
    const prop = parseMemberProp(p + 1)
    if (prop) {
      p = prop.next
      if (isPunct(p, ';'))
        p += 1
      if (p !== closeBraceIdx)
        return null
      return { specifier: rhs.specifier, exportName: prop.exportName, next: closeBraceIdx + 1 }
    }
    p += 1
    if (isPunct(p, ';'))
      p += 1
    if (p !== closeBraceIdx)
      return null
    return { specifier: rhs.specifier, next: closeBraceIdx + 1 }
  }
  function parseLoaderBody(
    idx: number,
    kind: 'arrow' | 'function',
    isAsync: boolean,
    allowAwait: boolean,
    allowPreload: boolean,
  ): { specifier: string, exportName?: string, next: number } | null {
    if (kind === 'arrow' && !isPunct(idx, '{'))
      return parseReturnValueExpr(idx, allowAwait, allowPreload)
    const closeBraceIdx = findCloseBrace(idx)
    if (closeBraceIdx === -1)
      return null
    if (isKw(idx + 1, 'return')) {
      const expr = parseReturnValueExpr(idx + 2, allowAwait, allowPreload)
      if (!expr)
        return null
      let p = expr.next
      if (isPunct(p, ';'))
        p += 1
      if (p !== closeBraceIdx)
        return null
      return { specifier: expr.specifier, exportName: expr.exportName, next: closeBraceIdx + 1 }
    }
    if (isAsync && allowAwait)
      return parseAsyncBlockTwoStatements(idx, closeBraceIdx, allowPreload)
    return null
  }

  const header = parseZeroParamHeader(0)
  if (!header)
    return failWithSingleSpecifier()
  const parsed = parseLoaderBody(header.next, header.kind, header.isAsync, header.isAsync, true)
  if (!parsed || parsed.next !== tokens.length)
    return failWithSingleSpecifier()
  return {
    specifier: parsed.specifier,
    ...(parsed.exportName ? { exportName: parsed.exportName } : {}),
  }
}

const URL_LIKE_SPECIFIER_RE = /^(?:\.\.?\/|\/|[a-z][a-z\d+\-.]*:)/i

function isUrlLikeModuleSpecifier(specifier: string): boolean {
  return URL_LIKE_SPECIFIER_RE.test(specifier)
}

function resolveDynamicSpecifierUrl(
  specifier: string | undefined,
  baseUrl?: string,
  origin?: string,
  doc?: Document,
): string | null {
  if (!specifier)
    return null
  const baseOrigin = getDefaultOrigin(origin)
  if (!baseOrigin)
    return null

  const snapshot = captureDocumentImportMapState(doc, baseOrigin)
  if (snapshot?.hasAnyImportMap) {
    if (snapshot.hasUncertainScopes || (snapshot.scopes.length > 0 && !baseUrl))
      return null
    const parentUrl = baseUrl || snapshot.initialBaseURI || `${baseOrigin}/`
    const { resolved, matched } = resolveImportMapBareSpecifier(specifier, parentUrl, snapshot)
    if (matched)
      return resolved ? canonicalizeSameOriginModuleUrl(resolved, baseOrigin) : null
  }

  if (!isUrlLikeModuleSpecifier(specifier))
    return null
  const isExplicitRelative = specifier.startsWith('./') || specifier.startsWith('../')
  if (isExplicitRelative && !baseUrl)
    return null
  try {
    const resolved = new URL(specifier, baseUrl || baseOrigin)
    return canonicalizeSameOriginModuleUrl(resolved.href, baseOrigin)
  }
  catch {
    return null
  }
}

/**
 * Resolve an explicit entry module URL against any registered import map before canonicalization.
 */
export function resolveEntryUrlWithImportMap(
  entryUrl: string,
  baseUrl?: string,
  origin?: string,
  doc?: Document,
): string | null {
  return resolveDynamicSpecifierUrl(entryUrl, baseUrl, origin, doc)
}

/**
 * Extract the named export selector (e.g. `.then(n => n.n)`) from a compiled Vite dynamic import factory
 * when multiple widgets share a single chunk. Rejects any loader containing extra statements, operators,
 * or non-reproducible expressions with `unsupportedTransform: true` so retries never silently alter behavior.
 */
export function resolveDynamicImportExportSelector(loader: () => unknown): DynamicImportExportSelector {
  const parsed = parseDynamicImportLoader(loader)
  return {
    ...(parsed.exportName ? { exportName: parsed.exportName } : {}),
    ...(parsed.unsupportedTransform ? { unsupportedTransform: true } : {}),
  }
}

/**
 * Return `true` only when `loader` matches a recognized single-entry dynamic import or Vite preload factory
 * whose return value can be reproduced safely by retrying its canonical module URL.
 */
export function hasRecognizedDynamicImportLoader(loader: () => unknown): boolean {
  const parsed = parseDynamicImportLoader(loader)
  return Boolean(parsed.specifier && !parsed.unsupportedTransform)
}

/**
 * Extract both the canonical entry module URL and any chunk export selector from a single validated parse
 * of a dynamic import factory.
 */
export function resolveDynamicImportTarget(
  loader: () => unknown,
  baseUrl?: string,
  origin?: string,
  doc?: Document,
): DynamicImportTarget | null {
  const parsed = parseDynamicImportLoader(loader)
  const entryUrl = resolveDynamicSpecifierUrl(parsed.specifier, baseUrl, origin, doc)
  if (!entryUrl)
    return null
  return {
    entryUrl,
    ...(parsed.exportName ? { exportName: parsed.exportName } : {}),
    ...(parsed.unsupportedTransform ? { unsupportedTransform: true } : {}),
  }
}

/**
 * Extract and canonicalize the entry module URL from a compiled `() => import(...)` factory.
 * Relative `./` and `../` specifiers are resolved strictly against `baseUrl` so retry never
 * resolves relative chunk paths against the current document URL.
 */
export function resolveDynamicImportEntryUrl(
  loader: () => unknown,
  baseUrl?: string,
  origin?: string,
  doc?: Document,
): string | null {
  const parsed = parseDynamicImportLoader(loader)
  if (parsed.unsupportedTransform)
    return null
  return resolveDynamicSpecifierUrl(parsed.specifier, baseUrl, origin, doc)
}

function removeLinkElement(link: HTMLLinkElement) {
  if (typeof link.remove === 'function')
    link.remove()
  else
    link.parentNode?.removeChild?.(link)
}

function getCssPreloadErrors(): WeakSet<object> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[CSS_PRELOAD_ERRORS_KEY] instanceof WeakSet))
    scope[CSS_PRELOAD_ERRORS_KEY] = new WeakSet<object>()
  return scope[CSS_PRELOAD_ERRORS_KEY] as WeakSet<object>
}

function markCssPreloadError<T extends object>(error: T): T {
  getCssPreloadErrors().add(error)
  return error
}

/**
 * Classify errors originating from stylesheet preload/loading regardless of stylesheet origin.
 */
export function isStylesheetPreloadError(error: unknown): boolean {
  if (error && typeof error === 'object' && getCssPreloadErrors().has(error))
    return true
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /^Unable to preload CSS for\s+\S+\.css(?:[?#]\S*)?\.?$/i.test(message.trim())
}

function getManagedCssLinks(): WeakSet<HTMLLinkElement> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[MANAGED_CSS_LINKS_KEY] instanceof WeakSet))
    scope[MANAGED_CSS_LINKS_KEY] = new WeakSet<HTMLLinkElement>()
  return scope[MANAGED_CSS_LINKS_KEY] as WeakSet<HTMLLinkElement>
}

function applyCssLinkAttrs(doc: Document, canonicalCssUrl: string, link: HTMLLinkElement): void {
  const attrs: CssLinkRequestAttrs | undefined = getCssLinkAttrsMap(doc)?.get(canonicalCssUrl)
  if (!attrs)
    return
  const assignProp = (prop: string, val: string | null) => {
    try {
      ;(link as unknown as Record<string, unknown>)[prop] = val
    }
    catch {}
  }
  if (attrs.integrity) {
    link.setAttribute?.('integrity', attrs.integrity)
    assignProp('integrity', attrs.integrity)
  }
  if (attrs.hasCrossOrigin) {
    const coVal = attrs.crossOrigin ?? ''
    link.setAttribute?.('crossorigin', coVal)
    assignProp('crossOrigin', coVal)
  }
  else {
    if (typeof link.removeAttribute === 'function')
      link.removeAttribute('crossorigin')
    else if ((link as unknown as { attrs?: Record<string, string> }).attrs)
      delete (link as unknown as { attrs: Record<string, string> }).attrs.crossorigin
    assignProp('crossOrigin', null)
  }
  if (attrs.referrerPolicy) {
    link.setAttribute?.('referrerpolicy', attrs.referrerPolicy)
    assignProp('referrerPolicy', attrs.referrerPolicy)
  }
  if (attrs.fetchPriority) {
    link.setAttribute?.('fetchpriority', attrs.fetchPriority)
    assignProp('fetchPriority', attrs.fetchPriority)
  }
  if (attrs.media) {
    link.setAttribute?.('media', attrs.media)
    assignProp('media', attrs.media)
  }
  if (attrs.title) {
    link.setAttribute?.('title', attrs.title)
    assignProp('title', attrs.title)
  }
  if (attrs.blocking) {
    link.setAttribute?.('blocking', attrs.blocking)
    assignProp('blocking', attrs.blocking)
  }
  if (attrs.nonce) {
    link.setAttribute?.('nonce', attrs.nonce)
    assignProp('nonce', attrs.nonce)
  }
}

function getHrefRetryAttempt(href: string): number {
  const match = href.match(/[?&]lazy-retry=(\d+)/)
  return match ? Number(match[1]) : 0
}

function observeStylesheetRetryToken(canonicalCssUrl: string, observedAttempt: number): void {
  const tokens = getGlobalMap<string, number>(CSS_RETRY_TOKENS_KEY)
  const prev = tokens.get(canonicalCssUrl)
  const normalized = Math.max(0, observedAttempt)
  tokens.set(canonicalCssUrl, prev === undefined ? normalized : Math.max(prev, normalized))
}

function observeLinkRetryToken(link: HTMLLinkElement | undefined, origin?: string): void {
  if (!link)
    return
  const href = link.href || link.getAttribute?.('href') || ''
  if (!href)
    return
  const retry = getHrefRetryAttempt(href)
  if (retry <= 0)
    return
  const canonical = canonicalizeSameOriginStylesheetUrl(href, origin)
  if (canonical)
    observeStylesheetRetryToken(canonical, retry)
}

function syncInFlightLinkRetryTokens(
  origin?: string,
  extraInFlight?: Map<string, Promise<void>>,
): void {
  const metaMap = getInFlightStylesheetMetaMap()
  const globalInFlight = getGlobalMap<string, Promise<void>>(IN_FLIGHT_STYLESHEETS_KEY)
  const seenPromises = new Set<Promise<unknown>>()
  const scan = (map: Map<string, Promise<void>> | undefined) => {
    if (!map)
      return
    for (const p of map.values()) {
      if (seenPromises.has(p))
        continue
      seenPromises.add(p)
      const meta = metaMap.get(p)
      if (meta?.link)
        observeLinkRetryToken(meta.link, origin)
    }
  }
  scan(extraInFlight)
  scan(globalInFlight)
}

function allocateStylesheetRetryToken(canonicalCssUrl: string, minAttempt = 1): number {
  const tokens = getGlobalMap<string, number>(CSS_RETRY_TOKENS_KEY)
  const next = Math.max(tokens.get(canonicalCssUrl) ?? 0, Math.max(1, minAttempt) - 1) + 1
  tokens.set(canonicalCssUrl, next)
  return next
}

interface InFlightStylesheetMeta {
  link?: HTMLLinkElement
  canonicalHref: string
  recheck: (replacementPromise?: Promise<void> | null) => void
}

function getInFlightStylesheetMetaMap(): WeakMap<Promise<unknown>, InFlightStylesheetMeta> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[IN_FLIGHT_STYLESHEET_META_KEY] instanceof WeakMap))
    scope[IN_FLIGHT_STYLESHEET_META_KEY] = new WeakMap<Promise<unknown>, InFlightStylesheetMeta>()
  return scope[IN_FLIGHT_STYLESHEET_META_KEY] as WeakMap<Promise<unknown>, InFlightStylesheetMeta>
}

function isLinkActiveForStylesheet(
  doc: Document,
  link: HTMLLinkElement | undefined,
  canonicalCssUrl: string,
  origin?: string,
): boolean {
  if (!isUsableStylesheetLink(link))
    return false
  const href = link.href || link.getAttribute?.('href')
  if (!href || canonicalizeSameOriginStylesheetUrl(href, origin) !== canonicalCssUrl)
    return false
  if (!isCssLinkCompatible(link, getCssLinkAttrsMap(doc)?.get(canonicalCssUrl)))
    return false
  const links = doc.getElementsByTagName('link')
  for (let i = links.length - 1; i >= 0; i -= 1) {
    if (links[i] === link)
      return true
  }
  return false
}

/**
 * Reload a failed same-origin stylesheet `<link>` with a cache-busting query before
 * re-invoking Vite's preloaded component loader.
 */
export async function reloadStylesheetWithRetry(
  cssUrl: string,
  attempt: number,
  deps?: LazyStylesheetRetryDeps,
): Promise<void> {
  const canonicalCssUrl = canonicalizeSameOriginStylesheetUrl(cssUrl, deps?.origin)
  const doc = deps?.doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!canonicalCssUrl || !doc?.head)
    throw markCssPreloadError(new Error(`Unable to preload CSS for ${cssUrl}`))

  const collector = (globalThis as { __valaxyLazyCssDepCollector__?: unknown }).__valaxyLazyCssDepCollector__
  if (collector instanceof Set)
    collector.add(canonicalCssUrl)

  if (!deps?.doc || (typeof document !== 'undefined' && deps.doc === document)) {
    const ensureTracking = (globalThis as { __valaxyLazyEnsureCssLinkTracking__?: () => void }).__valaxyLazyEnsureCssLinkTracking__
    if (typeof ensureTracking === 'function')
      ensureTracking()
  }

  const failedLinks = getFailedCssLinks()
  const inFlightStylesheets = deps?.inFlightStylesheets
    ?? getGlobalMap<string, Promise<void>>(IN_FLIGHT_STYLESHEETS_KEY)
  const metaMap = getInFlightStylesheetMetaMap()
  syncInFlightLinkRetryTokens(deps?.origin, deps?.inFlightStylesheets)
  let staleMeta: InFlightStylesheetMeta | undefined
  const existingLinks = getMatchingStylesheetLinks(doc, canonicalCssUrl, deps?.origin)
  for (const link of existingLinks) {
    rememberCssLinkAttrs(doc, canonicalCssUrl, link, failedLinks.has(link))
    const linkRetry = getHrefRetryAttempt(link.href || link.getAttribute?.('href') || '')
    if (linkRetry > 0)
      observeStylesheetRetryToken(canonicalCssUrl, linkRetry)
  }
  const requiredAttrs = getCssLinkAttrsMap(doc)?.get(canonicalCssUrl)
  const pending = inFlightStylesheets.get(canonicalCssUrl)
  if (pending) {
    const meta = metaMap.get(pending)
    const activeMetaLink = meta?.link
    observeLinkRetryToken(activeMetaLink, deps?.origin)
    if (!meta || (activeMetaLink && isLinkActiveForStylesheet(doc, activeMetaLink, canonicalCssUrl, deps?.origin) && !failedLinks.has(activeMetaLink)))
      return await pending
    inFlightStylesheets.delete(canonicalCssUrl)
    staleMeta = meta
  }

  const loadedLink = existingLinks.find(
    link => !failedLinks.has(link) && isStylesheetLinkLoaded(link) && isCssLinkCompatible(link, requiredAttrs),
  )
  if (loadedLink) {
    for (const link of existingLinks) {
      if (link !== loadedLink && (failedLinks.has(link) || !isStylesheetLinkLoaded(link))) {
        rememberCssLinkAttrs(doc, canonicalCssUrl, link, failedLinks.has(link))
        const linkRetry = getHrefRetryAttempt(link.href || link.getAttribute?.('href') || '')
        if (failedLinks.has(link) || linkRetry > 0)
          observeStylesheetRetryToken(canonicalCssUrl, linkRetry)
        removeLinkElement(link)
      }
    }
    staleMeta?.recheck(null)
    return
  }

  let activeAttemptLink: HTMLLinkElement | undefined
  let recheckCurrent: (replacementPromise?: Promise<void> | null) => void = () => {}

  const retryPromise = (async () => {
    for (const link of getMatchingStylesheetLinks(doc, canonicalCssUrl, deps?.origin)) {
      if (failedLinks.has(link) || !isStylesheetLinkLoaded(link)) {
        rememberCssLinkAttrs(doc, canonicalCssUrl, link, failedLinks.has(link))
        const linkRetry = getHrefRetryAttempt(link.href || link.getAttribute?.('href') || '')
        if (failedLinks.has(link) || linkRetry > 0)
          observeStylesheetRetryToken(canonicalCssUrl, linkRetry)
        removeLinkElement(link)
      }
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false
      let cleanupActive = () => {}
      let recheckCount = 0

      const settleOk = () => {
        if (settled)
          return
        settled = true
        cleanupActive()
        resolve()
      }
      const settleErr = (err: Error) => {
        if (settled)
          return
        settled = true
        cleanupActive()
        reject(err)
      }

      const attachLink = (link: HTMLLinkElement, isExternal = false) => {
        cleanupActive()
        activeAttemptLink = link
        rememberCssLinkAttrs(doc, canonicalCssUrl, link, failedLinks.has(link))
        observeLinkRetryToken(link, deps?.origin)
        if (!failedLinks.has(link) && isStylesheetLinkLoaded(link) && isLinkActiveForStylesheet(doc, link, canonicalCssUrl, deps?.origin)) {
          settleOk()
          return
        }

        let observer: MutationObserver | null = null
        let externalTimer: ReturnType<typeof setTimeout> | null = null
        const onLoad = () => {
          if (!isLinkActiveForStylesheet(doc, link, canonicalCssUrl, deps?.origin)) {
            observeLinkRetryToken(link, deps?.origin)
            recheckCurrent(null)
            return
          }
          observeLinkRetryToken(link, deps?.origin)
          failedLinks.delete(link)
          settleOk()
        }
        const onError = () => {
          if (!isLinkActiveForStylesheet(doc, link, canonicalCssUrl, deps?.origin)) {
            observeLinkRetryToken(link, deps?.origin)
            recheckCurrent(null)
            return
          }
          rememberCssLinkAttrs(doc, canonicalCssUrl, link, true)
          observeStylesheetRetryToken(canonicalCssUrl, getHrefRetryAttempt(link.href || link.getAttribute?.('href') || ''))
          failedLinks.add(link)
          removeLinkElement(link)
          settleErr(markCssPreloadError(new Error(`Unable to preload CSS for ${canonicalCssUrl}`)))
        }
        const cleanup = () => {
          link.removeEventListener('load', onLoad)
          link.removeEventListener('error', onError)
          if (externalTimer !== null) {
            clearTimeout(externalTimer)
            externalTimer = null
          }
          observer?.disconnect?.()
          observer = null
        }
        cleanupActive = cleanup
        link.addEventListener('load', onLoad)
        link.addEventListener('error', onError)

        if (!settled) {
          const scope = globalThis as {
            __valaxyLazyExternalCssTimeoutMs__?: unknown
            __valaxyLazyCssTimeoutMs__?: unknown
          }
          const timeoutMs = isExternal
            ? (typeof scope.__valaxyLazyExternalCssTimeoutMs__ === 'number' ? scope.__valaxyLazyExternalCssTimeoutMs__ : 15000)
            : (typeof scope.__valaxyLazyCssTimeoutMs__ === 'number' ? scope.__valaxyLazyCssTimeoutMs__ : 30000)
          externalTimer = setTimeout(() => {
            externalTimer = null
            if (settled)
              return
            if (!isLinkActiveForStylesheet(doc, link, canonicalCssUrl, deps?.origin)) {
              observeLinkRetryToken(link, deps?.origin)
              recheckCurrent(null)
            }
            else if (isStylesheetLinkLoaded(link) && !failedLinks.has(link)) {
              observeLinkRetryToken(link, deps?.origin)
              failedLinks.delete(link)
              settleOk()
            }
            else {
              onError()
            }
          }, timeoutMs)
        }

        if (typeof MutationObserver === 'function') {
          const observeTarget = doc.documentElement || doc.head || link.parentNode
          if (observeTarget) {
            try {
              observer = new MutationObserver(() => {
                if (!settled) {
                  observeLinkRetryToken(link, deps?.origin)
                  if (!isLinkActiveForStylesheet(doc, link, canonicalCssUrl, deps?.origin))
                    recheckCurrent(null)
                }
              })
              observer.observe(observeTarget, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['href', 'rel', 'disabled', 'media'],
              })
            }
            catch {
              observer = null
            }
          }
        }
      }

      const createAttemptLink = () => {
        const link = doc.createElement('link')
        link.rel = 'stylesheet'
        link.crossOrigin = ''
        applyCssLinkAttrs(doc, canonicalCssUrl, link)
        if (!link.getAttribute?.('nonce') && !link.nonce) {
          const cspMeta = doc.querySelector?.('meta[property="csp-nonce"]')
          const nonce = (cspMeta as { nonce?: string } | null)?.nonce || cspMeta?.getAttribute?.('nonce')
          if (nonce)
            link.setAttribute('nonce', nonce)
        }
        getManagedCssLinks().add(link)
        syncInFlightLinkRetryTokens(deps?.origin, deps?.inFlightStylesheets)
        link.href = withRetryQuery(canonicalCssUrl, allocateStylesheetRetryToken(canonicalCssUrl, attempt))
        doc.head.appendChild(link)
        return link
      }

      recheckCurrent = (replacementPromise?: Promise<void> | null) => {
        if (settled)
          return
        observeLinkRetryToken(activeAttemptLink, deps?.origin)
        cleanupActive()
        if (replacementPromise) {
          replacementPromise.then(settleOk, settleErr)
          return
        }

        const matches = getMatchingStylesheetLinks(doc, canonicalCssUrl, deps?.origin)
        for (const m of matches)
          rememberCssLinkAttrs(doc, canonicalCssUrl, m, failedLinks.has(m))
        const currentRequiredAttrs = getCssLinkAttrsMap(doc)?.get(canonicalCssUrl)
        let matchedLoaded: HTMLLinkElement | undefined
        let matchedPending: HTMLLinkElement | undefined
        for (const m of matches) {
          const mRetry = getHrefRetryAttempt(m.href || m.getAttribute?.('href') || '')
          if (mRetry > 0)
            observeStylesheetRetryToken(canonicalCssUrl, mRetry)
          if (failedLinks.has(m)) {
            rememberCssLinkAttrs(doc, canonicalCssUrl, m, true)
            observeStylesheetRetryToken(canonicalCssUrl, mRetry)
            removeLinkElement(m)
            continue
          }
          if (!isCssLinkCompatible(m, currentRequiredAttrs))
            continue
          if (isStylesheetLinkLoaded(m)) {
            if (!matchedLoaded)
              matchedLoaded = m
          }
          else if (!matchedPending) {
            matchedPending = m
          }
        }
        if (matchedLoaded) {
          const loadedRetry = getHrefRetryAttempt(matchedLoaded.href || matchedLoaded.getAttribute?.('href') || '')
          if (loadedRetry > 0)
            observeStylesheetRetryToken(canonicalCssUrl, loadedRetry)
          settleOk()
          return
        }
        if (matchedPending) {
          attachLink(matchedPending, true)
          return
        }

        if (recheckCount >= 4) {
          settleErr(markCssPreloadError(new Error(`Unable to preload CSS for ${canonicalCssUrl}`)))
          return
        }
        recheckCount += 1
        const nextLink = createAttemptLink()
        if (!isLinkActiveForStylesheet(doc, nextLink, canonicalCssUrl, deps?.origin)) {
          settleErr(markCssPreloadError(new Error(`Unable to preload CSS for ${canonicalCssUrl}`)))
          return
        }
        attachLink(nextLink, false)
      }

      const initialLink = createAttemptLink()
      if (!isLinkActiveForStylesheet(doc, initialLink, canonicalCssUrl, deps?.origin)) {
        settleErr(markCssPreloadError(new Error(`Unable to preload CSS for ${canonicalCssUrl}`)))
        return
      }
      attachLink(initialLink, false)
    })
  })()

  metaMap.set(retryPromise, {
    get link() {
      return activeAttemptLink
    },
    canonicalHref: canonicalCssUrl,
    recheck: replacementPromise => recheckCurrent(replacementPromise),
  })
  inFlightStylesheets.set(canonicalCssUrl, retryPromise)
  staleMeta?.recheck(retryPromise)
  try {
    await retryPromise
  }
  finally {
    if (inFlightStylesheets.get(canonicalCssUrl) === retryPromise)
      inFlightStylesheets.delete(canonicalCssUrl)
  }
}

/**
 * Extract a canonical same-origin ES module URL from an import error message.
 */
export function extractSameOriginModuleUrl(error: unknown, origin?: string): string | null {
  const baseOrigin = getDefaultOrigin(origin)
  if (!baseOrigin)
    return null

  const message = error instanceof Error ? error.message : String(error ?? '')
  const match = message.match(/https?:\/\/[^\s'"]+/i)
  if (!match)
    return null

  try {
    const candidate = match[0].replace(/[.,;:)\]]+$/, '')
    const parsed = new URL(candidate, baseOrigin)
    if (parsed.origin !== baseOrigin)
      return null
    if (!/\.(?:m?js|vue)$/i.test(parsed.pathname))
      return null

    return stripLazyRetryFromUrl(parsed)
  }
  catch {
    return null
  }
}

function skipWhitespaceAndComments(code: string, start: number): number {
  let i = start
  while (i < code.length) {
    const ch = code[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '/' && code[i + 1] === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n' && code[i] !== '\r' && code[i] !== '\u2028' && code[i] !== '\u2029')
        i += 1
      continue
    }
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2)
      if (close === -1)
        return code.length
      i = close + 2
      continue
    }
    break
  }
  return i
}

function decodeEscapeSequence(code: string, escapePos: number): { char: string, nextIndex: number } | null {
  if (escapePos >= code.length)
    return null

  const esc = code[escapePos]
  if (esc === '\r' && code[escapePos + 1] === '\n')
    return { char: '', nextIndex: escapePos + 2 }
  if (esc === '\n' || esc === '\r' || esc === '\u2028' || esc === '\u2029')
    return { char: '', nextIndex: escapePos + 1 }

  switch (esc) {
    case 'n': return { char: '\n', nextIndex: escapePos + 1 }
    case 'r': return { char: '\r', nextIndex: escapePos + 1 }
    case 't': return { char: '\t', nextIndex: escapePos + 1 }
    case 'b': return { char: '\b', nextIndex: escapePos + 1 }
    case 'f': return { char: '\f', nextIndex: escapePos + 1 }
    case 'v': return { char: '\v', nextIndex: escapePos + 1 }
    case '0': {
      const next = code[escapePos + 1]
      if (!next || next < '0' || next > '7')
        return { char: '\0', nextIndex: escapePos + 1 }
      return { char: esc, nextIndex: escapePos + 1 }
    }
    case 'x': {
      const hex = code.slice(escapePos + 1, escapePos + 3)
      if (/^[0-9a-f]{2}$/i.test(hex))
        return { char: String.fromCharCode(Number.parseInt(hex, 16)), nextIndex: escapePos + 3 }
      return { char: esc, nextIndex: escapePos + 1 }
    }
    case 'u': {
      if (code[escapePos + 1] === '{') {
        const closeBrace = code.indexOf('}', escapePos + 2)
        if (closeBrace !== -1) {
          const hex = code.slice(escapePos + 2, closeBrace)
          if (/^[0-9a-f]+$/i.test(hex)) {
            const codePoint = Number.parseInt(hex, 16)
            if (codePoint <= 0x10FFFF)
              return { char: String.fromCodePoint(codePoint), nextIndex: closeBrace + 1 }
          }
        }
      }
      else {
        const hex = code.slice(escapePos + 1, escapePos + 5)
        if (/^[0-9a-f]{4}$/i.test(hex))
          return { char: String.fromCharCode(Number.parseInt(hex, 16)), nextIndex: escapePos + 5 }
      }
      return { char: esc, nextIndex: escapePos + 1 }
    }
    default:
      return { char: esc, nextIndex: escapePos + 1 }
  }
}

function readStringLiteral(code: string, start: number): StaticModuleSpecifier | null {
  const quote = code[start]
  if (quote !== '\'' && quote !== '"')
    return null

  let i = start + 1
  let value = ''
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\\') {
      const decoded = decodeEscapeSequence(code, i + 1)
      if (!decoded)
        return null
      value += decoded.char
      i = decoded.nextIndex
      continue
    }
    if (ch === '\n' || ch === '\r')
      return null
    if (ch === quote) {
      return {
        start,
        end: i + 1,
        quote,
        value,
      }
    }
    value += ch
    i += 1
  }
  return null
}

function readRegexLiteral(code: string, start: number): number | null {
  let i = start + 1
  let inClass = false
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\\') {
      if (i + 1 >= code.length)
        return null
      i += 2
      continue
    }
    if (ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029')
      return null
    if (ch === '[' && !inClass) {
      inClass = true
      i += 1
      continue
    }
    if (ch === ']' && inClass) {
      inClass = false
      i += 1
      continue
    }
    if (ch === '/' && !inClass) {
      i += 1
      while (i < code.length && /[a-z]/i.test(code[i]))
        i += 1
      return i
    }
    i += 1
  }
  return null
}

function canStartRegex(tokens: ModuleToken[], code: string): boolean {
  const prev = tokens[tokens.length - 1]
  if (!prev)
    return true
  if (prev.canRegexAfter !== undefined)
    return prev.canRegexAfter
  if (prev.type === 'punct')
    return REGEX_PREFIX_PUNCTS.has(prev.value)
  if (prev.type === 'ident') {
    if (prev.isForOfKeyword)
      return true
    const prevPrev = tokens[tokens.length - 2]
    if (prevPrev?.type === 'punct' && (prevPrev.value === '.' || prevPrev.value === '?.' || prevPrev.value === '#'))
      return false
    if (
      prevPrev?.type === 'ident'
      && !prevPrev.hasEscape
      && (prevPrev.value === 'break' || prevPrev.value === 'continue')
      && !HAS_LINE_TERMINATOR_RE.test(code.slice(prevPrev.end, prev.start))
    ) {
      const prev3 = tokens[tokens.length - 3]
      if (prev3?.value !== '.' && prev3?.value !== '?.' && prev3?.value !== '#')
        return true
    }
    if (prev.hasEscape)
      return false
    if (prev.value === 'default') {
      const prev3 = tokens[tokens.length - 3]
      return prevPrev?.type === 'ident' && !prevPrev.hasEscape && prevPrev.value === 'export' && prev3?.value !== '.' && prev3?.value !== '?.' && prev3?.value !== '#'
    }
    return REGEX_PREFIX_KEYWORDS.has(prev.value)
  }
  return false
}

const FN_CLASS_EXPR_PREV_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'extends',
  'in',
  'instanceof',
  'new',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
])

function isObjectLiteralBrace(tokens: ModuleToken[], code: string, braceStart: number): boolean {
  const prev = tokens[tokens.length - 1]
  const prevPrev = tokens[tokens.length - 2]
  const prev3 = tokens[tokens.length - 3]
  if (!prev)
    return false
  if (prev.type === 'punct') {
    if (prev.value === ':')
      return Boolean(prev.isExprColon)
    return OBJ_BRACE_PREFIX_PUNCTS.has(prev.value)
  }
  if (prev.type === 'ident') {
    if (prev.isForOfKeyword)
      return true
    if (prev.hasEscape)
      return false
    if (prevPrev?.type === 'punct' && (prevPrev.value === '.' || prevPrev.value === '?.' || prevPrev.value === '#'))
      return false
    if (prev.value === 'default')
      return prevPrev?.type === 'ident' && !prevPrev.hasEscape && prevPrev.value === 'export' && prev3?.value !== '.' && prev3?.value !== '?.' && prev3?.value !== '#'
    if (
      (prev.value === 'return' || prev.value === 'yield')
      && HAS_LINE_TERMINATOR_RE.test(code.slice(prev.end, braceStart))
    ) {
      return false
    }
    return OBJ_BRACE_PREFIX_KEYWORDS.has(prev.value)
  }
  return false
}

function classifyFnOrClassBraceKind(
  tokens: ModuleToken[],
  braceKinds: Array<'block' | 'obj' | 'expr-block' | 'template'>,
  isAsyncFunction: boolean,
  code: string,
  keywordStart: number,
): 'block' | 'expr-block' | null {
  const directPrev = tokens[tokens.length - 1]
  if (directPrev?.type === 'punct' && (directPrev.value === '.' || directPrev.value === '?.' || directPrev.value === '#'))
    return null

  const enclosingBrace = braceKinds[braceKinds.length - 1]
  if (enclosingBrace === 'obj' && directPrev?.type === 'punct' && (directPrev.value === '{' || directPrev.value === ','))
    return null

  const offset = isAsyncFunction ? 1 : 0
  const prev = tokens[tokens.length - 1 - offset]
  const prevPrev = tokens[tokens.length - 2 - offset]
  const prev3 = tokens[tokens.length - 3 - offset]

  if (!prev)
    return 'block'

  if (prev.type === 'punct') {
    if (prev.value === ';' || prev.value === '}' || prev.value === ')' || prev.value === ']' || prev.value === '++' || prev.value === '--')
      return 'block'
    if (prev.value === '{')
      return (enclosingBrace === 'block' || enclosingBrace === 'expr-block') ? 'block' : 'expr-block'
    if (prev.value === ':')
      return prev.isExprColon ? 'expr-block' : 'block'
    return 'expr-block'
  }

  if (prev.type === 'ident') {
    if (prev.isForOfKeyword)
      return 'expr-block'
    if (prev.hasEscape)
      return 'block'
    if (prevPrev?.type === 'punct' && (prevPrev.value === '.' || prevPrev.value === '?.' || prevPrev.value === '#'))
      return 'block'
    if (
      (prev.value === 'return' || prev.value === 'yield')
      && HAS_LINE_TERMINATOR_RE.test(code.slice(prev.end, keywordStart))
    ) {
      return 'block'
    }
    if (prev.value === 'default') {
      return (
        prevPrev?.type === 'ident'
        && !prevPrev.hasEscape
        && prevPrev.value === 'export'
        && prev3?.value !== '.'
        && prev3?.value !== '?.'
        && prev3?.value !== '#'
      )
        ? 'block'
        : 'expr-block'
    }
    if (FN_CLASS_EXPR_PREV_KEYWORDS.has(prev.value))
      return 'expr-block'
    return 'block'
  }

  return 'block'
}

function readIdentifierChar(
  code: string,
  pos: number,
  isStart: boolean,
): { char: string, nextIndex: number, isEscape: boolean } | null {
  if (pos >= code.length)
    return null

  const re = isStart ? IDENT_START_RE : IDENT_CONT_RE
  if (code[pos] === '\\' && code[pos + 1] === 'u') {
    const decoded = decodeEscapeSequence(code, pos + 1)
    if (!decoded || decoded.nextIndex <= pos + 2 || !decoded.char || !re.test(decoded.char))
      return null
    return {
      char: decoded.char,
      nextIndex: decoded.nextIndex,
      isEscape: true,
    }
  }

  const cp = code.codePointAt(pos)
  if (cp === undefined)
    return null
  const char = String.fromCodePoint(cp)
  if (!re.test(char))
    return null

  return {
    char,
    nextIndex: pos + (cp > 0xFFFF ? 2 : 1),
    isEscape: false,
  }
}

function readIdentifier(code: string, start: number): { value: string, end: number, hasEscape: boolean } | null {
  const first = readIdentifierChar(code, start, true)
  if (!first)
    return null

  let value = first.char
  let end = first.nextIndex
  let hasEscape = first.isEscape

  while (end < code.length) {
    const next = readIdentifierChar(code, end, false)
    if (!next)
      break
    value += next.char
    end = next.nextIndex
    if (next.isEscape)
      hasEscape = true
  }

  return { value, end, hasEscape }
}

const FOR_OF_NON_LHS_KEYWORDS = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'export',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'let',
  'new',
  'null',
  'return',
  'super',
  'switch',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
])

const FOR_COND_SAFE_PUNCTS = new Set(['.', '?.', '#', '(', ')', '[', ']', '{', '}'])

function tokenizeModule(code: string): ModuleToken[] {
  const tokens: ModuleToken[] = []
  const braceKinds: Array<'block' | 'obj' | 'expr-block' | 'template'> = []
  const parenKinds: Array<{
    kind: 'cond' | 'for-cond' | 'expr'
    braceDepth: number
    parenDepth: number
    bracketDepth: number
    hasOf?: boolean
    hasSemicolon?: boolean
    hasNonLhsOp?: boolean
  }> = []
  const pendingHeaderBraces: Array<{
    kind: 'block' | 'expr-block'
    isClassBody?: boolean
    braceDepth: number
    parenDepth: number
    bracketDepth: number
  }> = []
  const ternaryStack: Array<{
    braceDepth: number
    parenDepth: number
    bracketDepth: number
  }> = []
  const braceContexts: Array<{
    context: 'obj' | 'class' | 'other'
    parenDepth: number
    bracketDepth: number
  }> = []
  let braceDepth = 0
  let parenDepth = 0
  let bracketDepth = 0
  let inModuleDecl: 'import' | 'export' | null = null
  const getCurrentMemberContainer = (): 'obj' | 'class' | undefined => {
    const top = braceContexts[braceContexts.length - 1]
    if (!top || top.parenDepth !== parenDepth || top.bracketDepth !== bracketDepth)
      return undefined
    return (top.context === 'obj' || top.context === 'class') ? top.context : undefined
  }
  let i = 0

  if (code.startsWith('#!')) {
    const lineEnd = code.search(HAS_LINE_TERMINATOR_RE)
    i = lineEnd === -1 ? code.length : lineEnd
  }

  const scanTemplateSegment = (segStart: number, isHead: boolean): number => {
    let pos = isHead ? segStart + 1 : segStart
    while (pos < code.length) {
      const ch = code[pos]
      if (ch === '\\') {
        pos = Math.min(code.length, pos + 2)
        continue
      }
      if (ch === '$' && code[pos + 1] === '{') {
        tokens.push({
          type: 'punct',
          value: '${',
          start: pos,
          end: pos + 2,
          braceDepth,
          parenDepth,
          bracketDepth,
        })
        braceKinds.push('template')
        braceContexts.push({ context: 'other', parenDepth, bracketDepth })
        braceDepth += 1
        return pos + 2
      }
      if (ch === '`') {
        tokens.push({
          type: 'template',
          value: '`',
          start: segStart,
          end: pos + 1,
          braceDepth,
          parenDepth,
          bracketDepth,
        })
        return pos + 1
      }
      pos += 1
    }
    return code.length
  }

  while (i < code.length) {
    i = skipWhitespaceAndComments(code, i)
    if (i >= code.length)
      break

    const ch = code[i]
    const prev = tokens[tokens.length - 1]
    const prevPrev = tokens[tokens.length - 2]
    const isTopLevel = braceDepth === 0 && parenDepth === 0 && bracketDepth === 0

    if (ch === '`') {
      if (isTopLevel)
        inModuleDecl = null
      i = scanTemplateSegment(i, true)
      continue
    }

    if (ch === '\'' || ch === '"') {
      const literal = readStringLiteral(code, i)
      if (!literal)
        return tokens
      const isQuotedExportAsName = isTopLevel
        && inModuleDecl === 'export'
        && prev?.type === 'ident'
        && !prev.hasEscape
        && prev.value === 'as'
      const isModuleSpecifierString = isTopLevel && Boolean(
        inModuleDecl
        && prev?.type === 'ident'
        && !prev.hasEscape
        && (
          (inModuleDecl === 'import' && (prev.value === 'import' || prev.value === 'from'))
          || (inModuleDecl === 'export' && prev.value === 'from')
        ),
      )
      if (isTopLevel && !isQuotedExportAsName)
        inModuleDecl = null
      tokens.push({
        type: 'string',
        value: literal.value,
        start: literal.start,
        end: literal.end,
        specifier: literal,
        canRegexAfter: isModuleSpecifierString || undefined,
        braceDepth,
        parenDepth,
        bracketDepth,
      })
      i = literal.end
      continue
    }

    if (ch === '/' && canStartRegex(tokens, code)) {
      const regexEnd = readRegexLiteral(code, i)
      if (regexEnd !== null) {
        if (isTopLevel)
          inModuleDecl = null
        tokens.push({
          type: 'regex',
          value: code.slice(i, regexEnd),
          start: i,
          end: regexEnd,
          braceDepth,
          parenDepth,
          bracketDepth,
        })
        i = regexEnd
        continue
      }
    }

    if (ch === '#') {
      const privateIdent = readIdentifier(code, i + 1)
      if (privateIdent) {
        if (isTopLevel)
          inModuleDecl = null
        tokens.push({
          type: 'ident',
          value: `#${privateIdent.value}`,
          start: i,
          end: privateIdent.end,
          hasEscape: privateIdent.hasEscape || undefined,
          braceDepth,
          parenDepth,
          bracketDepth,
        })
        i = privateIdent.end
        continue
      }
    }

    const ident = readIdentifier(code, i)
    if (ident) {
      const identValue = ident.value
      const end = ident.end
      const isExportAsBinding = isTopLevel
        && inModuleDecl === 'export'
        && prev?.type === 'ident'
        && !prev.hasEscape
        && prev.value === 'as'
      if (isTopLevel) {
        const isMemberAccess = prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.' || prev.value === '#')
        if (!ident.hasEscape && !isMemberAccess && !isExportAsBinding && identValue === 'import') {
          inModuleDecl = 'import'
        }
        else if (!ident.hasEscape && !isMemberAccess && !isExportAsBinding && identValue === 'export') {
          inModuleDecl = 'export'
        }
        else if (inModuleDecl === 'export') {
          const isPrevAfterAs = prevPrev?.type === 'ident' && !prevPrev.hasEscape && prevPrev.value === 'as'
          const isExportDeclHead = prev?.type === 'ident' && !prev.hasEscape && prev.value === 'export' && !isPrevAfterAs
          const isAfterNamedExportList = prev?.type === 'punct' && prev.value === '}'
          const isUnescapedFrom = !ident.hasEscape && identValue === 'from'
          if (isExportDeclHead || (isAfterNamedExportList && !isUnescapedFrom))
            inModuleDecl = null
        }
      }
      if (!ident.hasEscape && !isExportAsBinding && (identValue === 'function' || identValue === 'class')) {
        const isAsyncFn = identValue === 'function'
          && prev?.type === 'ident'
          && !prev.hasEscape
          && prev.value === 'async'
          && prevPrev?.value !== '.'
          && prevPrev?.value !== '?.'
          && prevPrev?.value !== '#'
          && !HAS_LINE_TERMINATOR_RE.test(code.slice(prev.end, i))
        const keywordStart = isAsyncFn && prev ? prev.start : i
        const nextPos = skipWhitespaceAndComments(code, end)
        const nextCh = code[nextPos]
        const currentMemberContainer = getCurrentMemberContainer()
        const isClassElementName = identValue === 'class' && (
          nextCh === '(' || nextCh === '=' || nextCh === ':' || nextCh === ';' || nextCh === ',' || nextCh === '}'
          || (
            currentMemberContainer === 'class'
            && !(
              prev?.type === 'punct'
              && (prev.value === '=' || prev.value === '?' || (prev.value === ':' && Boolean(prev.isExprColon)) || prev.value === '&&' || prev.value === '||' || prev.value === '??' || prev.value === '=>' || prev.value === '(' || prev.value === '[')
            )
          )
        )
        const headerKind = isClassElementName
          ? null
          : classifyFnOrClassBraceKind(tokens, braceKinds, isAsyncFn, code, keywordStart)
        if (headerKind) {
          pendingHeaderBraces.push({
            kind: headerKind,
            isClassBody: identValue === 'class',
            braceDepth,
            parenDepth,
            bracketDepth,
          })
        }
      }
      let isForOfKeyword: boolean | undefined
      if (!ident.hasEscape && identValue === 'of') {
        const topParen = parenKinds[parenKinds.length - 1]
        const isMemberProp = prevPrev?.type === 'punct' && (prevPrev.value === '.' || prevPrev.value === '?.' || prevPrev.value === '#')
        const isNonLhsKeyword = Boolean(
          prev?.type === 'ident'
          && !prev.hasEscape
          && !isMemberProp
          && FOR_OF_NON_LHS_KEYWORDS.has(prev.value),
        )
        const isAsyncHeadKeyword = Boolean(
          prev?.type === 'ident'
          && !prev.hasEscape
          && !isMemberProp
          && prev.value === 'async'
          && (!prevPrev || prevPrev.type !== 'ident' || prevPrev.hasEscape || (prevPrev.value !== 'const' && prevPrev.value !== 'let' && prevPrev.value !== 'var')),
        )
        const isLhsPrev = Boolean(
          prev
          && (
            (prev.type === 'ident' && !isNonLhsKeyword && !isAsyncHeadKeyword)
            || (prev.type === 'punct' && (prev.value === ']' || prev.value === '}' || prev.value === ')'))
          ),
        )
        if (
          topParen
          && topParen.kind === 'for-cond'
          && !topParen.hasOf
          && !topParen.hasSemicolon
          && !topParen.hasNonLhsOp
          && topParen.braceDepth === braceDepth
          && topParen.parenDepth === parenDepth
          && topParen.bracketDepth === bracketDepth
          && isLhsPrev
        ) {
          topParen.hasOf = true
          isForOfKeyword = true
        }
      }
      tokens.push({
        type: 'ident',
        value: identValue,
        start: i,
        end,
        hasEscape: ident.hasEscape || undefined,
        isForOfKeyword,
        memberContainer: getCurrentMemberContainer(),
        braceDepth,
        parenDepth,
        bracketDepth,
      })
      i = end
      continue
    }

    if (/\d/.test(ch)) {
      if (isTopLevel)
        inModuleDecl = null
      let end = i + 1
      while (end < code.length && /[\w.]/.test(code[end]))
        end += 1
      tokens.push({
        type: 'ident',
        value: code.slice(i, end),
        start: i,
        end,
        braceDepth,
        parenDepth,
        bracketDepth,
      })
      i = end
      continue
    }

    if (ch === '{') {
      const topHeader = pendingHeaderBraces[pendingHeaderBraces.length - 1]
      const poppedHeader = (
        topHeader
        && topHeader.braceDepth === braceDepth
        && topHeader.parenDepth === parenDepth
        && topHeader.bracketDepth === bracketDepth
      )
        ? pendingHeaderBraces.pop()
        : undefined
      const braceKind = poppedHeader
        ? poppedHeader.kind
        : (isObjectLiteralBrace(tokens, code, i) ? 'obj' : 'block')
      const braceContext: 'obj' | 'class' | 'other' = poppedHeader
        ? (poppedHeader.isClassBody ? 'class' : 'other')
        : (braceKind === 'obj' ? 'obj' : 'other')
      if (isTopLevel && inModuleDecl) {
        const canKeepDecl = (inModuleDecl === 'import' && (prev?.value === 'import' || prev?.value === ','))
          || (inModuleDecl === 'export' && prev?.value === 'export')
        if (!canKeepDecl)
          inModuleDecl = null
      }
      tokens.push({
        type: 'punct',
        value: '{',
        start: i,
        end: i + 1,
        braceDepth,
        parenDepth,
        bracketDepth,
      })
      braceKinds.push(braceKind)
      braceContexts.push({ context: braceContext, parenDepth, bracketDepth })
      braceDepth += 1
      i += 1
      continue
    }

    if (ch === '}') {
      const kind = braceKinds.pop()
      braceContexts.pop()
      braceDepth = Math.max(0, braceDepth - 1)
      while (pendingHeaderBraces.length > 0 && pendingHeaderBraces[pendingHeaderBraces.length - 1].braceDepth > braceDepth)
        pendingHeaderBraces.pop()
      while (ternaryStack.length > 0 && ternaryStack[ternaryStack.length - 1].braceDepth > braceDepth)
        ternaryStack.pop()
      if (kind === 'template') {
        i = scanTemplateSegment(i + 1, false)
        continue
      }
      tokens.push({
        type: 'punct',
        value: '}',
        start: i,
        end: i + 1,
        canRegexAfter: kind === 'block',
        braceDepth,
        parenDepth,
        bracketDepth,
      })
      i += 1
      continue
    }

    let matchedPunct = ch
    for (const op of MULTI_CHAR_PUNCTS) {
      if (op === '?.' && i + 2 < code.length && /\d/.test(code[i + 2]))
        continue
      if (code.startsWith(op, i)) {
        matchedPunct = op
        break
      }
    }

    if (isTopLevel && inModuleDecl) {
      const canStayInModuleDecl = (matchedPunct === '*' && prev?.value !== '}')
        || (matchedPunct === ',' && inModuleDecl === 'import' && prev?.value !== '}')
      if (!canStayInModuleDecl)
        inModuleDecl = null
    }

    const activeForParen = parenKinds[parenKinds.length - 1]
    if (
      activeForParen
      && activeForParen.kind === 'for-cond'
      && activeForParen.braceDepth === braceDepth
      && activeForParen.parenDepth === parenDepth
      && activeForParen.bracketDepth === bracketDepth
      && !FOR_COND_SAFE_PUNCTS.has(matchedPunct)
    ) {
      activeForParen.hasNonLhsOp = true
    }

    let canRegexAfter: boolean | undefined
    let isExprColon: boolean | undefined
    if (matchedPunct === '(') {
      const prev3 = tokens[tokens.length - 3]
      const notMember = prevPrev?.value !== '.' && prevPrev?.value !== '?.' && prevPrev?.value !== '#'
      const isForHeader = prev?.type === 'ident'
        && !prev.hasEscape
        && (
          (prev.value === 'for' && notMember)
          || (prev.value === 'await' && prevPrev?.type === 'ident' && !prevPrev.hasEscape && prevPrev.value === 'for' && prev3?.value !== '.' && prev3?.value !== '?.' && prev3?.value !== '#')
        )
      const isCondKeyword = prev?.type === 'ident' && !prev.hasEscape && COND_PAREN_KEYWORDS.has(prev.value) && notMember
      parenKinds.push({
        kind: isForHeader ? 'for-cond' : (isCondKeyword ? 'cond' : 'expr'),
        braceDepth,
        parenDepth: parenDepth + 1,
        bracketDepth,
      })
      parenDepth += 1
    }
    else if (matchedPunct === ')') {
      const closedParen = parenKinds.pop()
      parenDepth = Math.max(0, parenDepth - 1)
      while (pendingHeaderBraces.length > 0 && pendingHeaderBraces[pendingHeaderBraces.length - 1].parenDepth > parenDepth)
        pendingHeaderBraces.pop()
      while (ternaryStack.length > 0 && ternaryStack[ternaryStack.length - 1].parenDepth > parenDepth)
        ternaryStack.pop()
      canRegexAfter = closedParen?.kind === 'cond' || closedParen?.kind === 'for-cond'
    }
    else if (matchedPunct === '[') {
      bracketDepth += 1
    }
    else if (matchedPunct === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1)
      while (pendingHeaderBraces.length > 0 && pendingHeaderBraces[pendingHeaderBraces.length - 1].bracketDepth > bracketDepth)
        pendingHeaderBraces.pop()
      while (ternaryStack.length > 0 && ternaryStack[ternaryStack.length - 1].bracketDepth > bracketDepth)
        ternaryStack.pop()
    }
    else if (matchedPunct === ';') {
      const topParen = parenKinds[parenKinds.length - 1]
      if (
        topParen
        && topParen.kind === 'for-cond'
        && topParen.braceDepth === braceDepth
        && topParen.parenDepth === parenDepth
        && topParen.bracketDepth === bracketDepth
      ) {
        topParen.hasSemicolon = true
      }
      while (pendingHeaderBraces.length > 0) {
        const top = pendingHeaderBraces[pendingHeaderBraces.length - 1]
        if (top.braceDepth >= braceDepth && top.parenDepth >= parenDepth && top.bracketDepth >= bracketDepth)
          pendingHeaderBraces.pop()
        else
          break
      }
      while (ternaryStack.length > 0) {
        const top = ternaryStack[ternaryStack.length - 1]
        if (top.braceDepth >= braceDepth && top.parenDepth >= parenDepth && top.bracketDepth >= bracketDepth)
          ternaryStack.pop()
        else
          break
      }
    }
    else if (matchedPunct === ',') {
      const top = pendingHeaderBraces[pendingHeaderBraces.length - 1]
      if (top && top.braceDepth === braceDepth && top.parenDepth === parenDepth && top.bracketDepth === bracketDepth)
        pendingHeaderBraces.pop()
      const topTernary = ternaryStack[ternaryStack.length - 1]
      if (
        topTernary
        && topTernary.braceDepth === braceDepth
        && topTernary.parenDepth === parenDepth
        && topTernary.bracketDepth === bracketDepth
      ) {
        ternaryStack.pop()
      }
    }
    else if (matchedPunct === '=') {
      const top = pendingHeaderBraces[pendingHeaderBraces.length - 1]
      if (top && top.braceDepth === braceDepth && top.parenDepth === parenDepth && top.bracketDepth === bracketDepth)
        pendingHeaderBraces.pop()
    }
    else if (matchedPunct === '?') {
      ternaryStack.push({
        braceDepth,
        parenDepth,
        bracketDepth,
      })
    }
    else if (matchedPunct === ':') {
      const top = pendingHeaderBraces[pendingHeaderBraces.length - 1]
      if (
        top
        && top.braceDepth === braceDepth
        && top.parenDepth === parenDepth
        && top.bracketDepth === bracketDepth
        && prev?.type === 'ident'
        && !prev.hasEscape
        && (prev.value === 'function' || prev.value === 'class')
      ) {
        pendingHeaderBraces.pop()
      }
      const topTernary = ternaryStack[ternaryStack.length - 1]
      const matchesTernary = Boolean(
        topTernary
        && topTernary.braceDepth === braceDepth
        && topTernary.parenDepth === parenDepth
        && topTernary.bracketDepth === bracketDepth,
      )
      if (matchesTernary)
        ternaryStack.pop()
      isExprColon = matchesTernary || braceKinds[braceKinds.length - 1] === 'obj'
    }

    tokens.push({
      type: 'punct',
      value: matchedPunct,
      start: i,
      end: i + matchedPunct.length,
      canRegexAfter,
      isExprColon,
      braceDepth,
      parenDepth,
      bracketDepth,
    })

    i += matchedPunct.length
  }

  return tokens
}

function matchNamedSpecClause(tokens: ModuleToken[], start: number): number {
  if (tokens[start]?.type !== 'punct' || tokens[start].value !== '{')
    return -1

  let i = start + 1
  while (i < tokens.length) {
    const tok = tokens[i]
    if (tok.type === 'punct' && tok.value === '}')
      return i + 1

    if (tok.type === 'ident' || tok.type === 'string' || (tok.type === 'punct' && tok.value === ',')) {
      i += 1
      continue
    }

    return -1
  }

  return -1
}

function matchNamespaceClause(tokens: ModuleToken[], start: number): number {
  if (tokens[start]?.type !== 'punct' || tokens[start].value !== '*')
    return -1
  if (tokens[start + 1]?.type !== 'ident' || tokens[start + 1].hasEscape || tokens[start + 1].value !== 'as')
    return -1
  if (tokens[start + 2]?.type !== 'ident')
    return -1
  return start + 3
}

function matchFromString(tokens: ModuleToken[], start: number): { specifier: StaticModuleSpecifier, nextIndex: number } | null {
  if (tokens[start]?.type !== 'ident' || tokens[start].hasEscape || tokens[start].value !== 'from')
    return null
  const strTok = tokens[start + 1]
  if (strTok?.type !== 'string' || !strTok.specifier)
    return null
  return {
    specifier: strTok.specifier,
    nextIndex: start + 2,
  }
}

function skipOptionalAttributesAndSemicolon(tokens: ModuleToken[], start: number): number {
  let i = start
  const attrTok = tokens[i]
  if (attrTok?.type === 'ident' && !attrTok.hasEscape && (attrTok.value === 'with' || attrTok.value === 'assert')) {
    if (tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '{') {
      let depth = 1
      let j = i + 2
      while (j < tokens.length && depth > 0) {
        if (tokens[j].type === 'punct' && tokens[j].value === '{')
          depth += 1
        else if (tokens[j].type === 'punct' && tokens[j].value === '}')
          depth -= 1
        j += 1
      }
      i = j
    }
  }
  if (tokens[i]?.type === 'punct' && tokens[i].value === ';')
    return i + 1
  return i
}

function extractStaticModuleSpecifiersFromTokens(tokens: ModuleToken[]): StaticModuleSpecifier[] {
  const specifiers: StaticModuleSpecifier[] = []
  let i = 0

  while (i < tokens.length) {
    const tok = tokens[i]
    const prev = tokens[i - 1]
    const isTopLevel = tok.braceDepth === 0 && tok.parenDepth === 0 && tok.bracketDepth === 0
    const isMemberAccess = prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.')

    if (!isTopLevel || isMemberAccess || tok.type !== 'ident' || tok.hasEscape) {
      i += 1
      continue
    }

    if (tok.value === 'import') {
      const next = tokens[i + 1]
      if (!next || (next.type === 'punct' && (next.value === '(' || next.value === '.'))) {
        i += 1
        continue
      }

      if (next.type === 'string' && next.specifier) {
        specifiers.push(next.specifier)
        i = skipOptionalAttributesAndSemicolon(tokens, i + 2)
        continue
      }

      const nsEnd = matchNamespaceClause(tokens, i + 1)
      if (nsEnd !== -1) {
        const matched = matchFromString(tokens, nsEnd)
        if (matched) {
          specifiers.push(matched.specifier)
          i = skipOptionalAttributesAndSemicolon(tokens, matched.nextIndex)
          continue
        }
      }

      const namedEnd = matchNamedSpecClause(tokens, i + 1)
      if (namedEnd !== -1) {
        const matched = matchFromString(tokens, namedEnd)
        if (matched) {
          specifiers.push(matched.specifier)
          i = skipOptionalAttributesAndSemicolon(tokens, matched.nextIndex)
          continue
        }
      }

      if (next.type === 'ident') {
        const direct = matchFromString(tokens, i + 2)
        if (direct) {
          specifiers.push(direct.specifier)
          i = skipOptionalAttributesAndSemicolon(tokens, direct.nextIndex)
          continue
        }

        if (tokens[i + 2]?.type === 'punct' && tokens[i + 2].value === ',') {
          const comboNsEnd = matchNamespaceClause(tokens, i + 3)
          if (comboNsEnd !== -1) {
            const matched = matchFromString(tokens, comboNsEnd)
            if (matched) {
              specifiers.push(matched.specifier)
              i = skipOptionalAttributesAndSemicolon(tokens, matched.nextIndex)
              continue
            }
          }

          const comboNamedEnd = matchNamedSpecClause(tokens, i + 3)
          if (comboNamedEnd !== -1) {
            const matched = matchFromString(tokens, comboNamedEnd)
            if (matched) {
              specifiers.push(matched.specifier)
              i = skipOptionalAttributesAndSemicolon(tokens, matched.nextIndex)
              continue
            }
          }
        }
      }

      i += 1
      continue
    }

    if (tok.value === 'export') {
      const next = tokens[i + 1]
      if (!next || next.type !== 'punct') {
        i += 1
        continue
      }

      if (next.value === '*') {
        let q = i + 2
        if (tokens[q]?.type === 'ident' && !tokens[q].hasEscape && tokens[q].value === 'as') {
          if (tokens[q + 1]?.type === 'ident' || tokens[q + 1]?.type === 'string')
            q += 2
        }
        const matched = matchFromString(tokens, q)
        if (matched) {
          specifiers.push(matched.specifier)
          i = skipOptionalAttributesAndSemicolon(tokens, matched.nextIndex)
          continue
        }
      }
      else if (next.value === '{') {
        const clauseEnd = matchNamedSpecClause(tokens, i + 1)
        if (clauseEnd !== -1) {
          const matched = matchFromString(tokens, clauseEnd)
          if (matched) {
            specifiers.push(matched.specifier)
            i = skipOptionalAttributesAndSemicolon(tokens, matched.nextIndex)
            continue
          }
        }
      }

      i += 1
      continue
    }

    i += 1
  }

  return specifiers
}

const CLASS_FIELD_NON_TERMINAL_KEYWORDS = new Set([
  'await',
  'case',
  'class',
  'delete',
  'do',
  'else',
  'extends',
  'function',
  'in',
  'instanceof',
  'new',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
])

function canEndClassFieldBeforeMethod(tokens: ModuleToken[], prevIndex: number): boolean {
  const prev = tokens[prevIndex]
  if (!prev)
    return false
  const prevPrev = tokens[prevIndex - 1]
  if (prevPrev?.type === 'punct' && (prevPrev.value === '.' || prevPrev.value === '?.' || prevPrev.value === '#'))
    return true
  if (prev.type === 'string' || prev.type === 'template' || prev.type === 'regex')
    return true
  if (prev.type === 'punct')
    return prev.value === ']' || prev.value === ')' || prev.value === '}' || prev.value === '++' || prev.value === '--'
  return prev.hasEscape ? true : !CLASS_FIELD_NON_TERMINAL_KEYWORDS.has(prev.value)
}

function isImportMethodDeclaration(tokens: ModuleToken[], importIndex: number, source: string): boolean {
  const tok = tokens[importIndex]
  if (!tok || tok.braceDepth <= 0)
    return false
  if (tok.memberContainer !== 'obj' && tok.memberContainer !== 'class')
    return false

  const prev = tokens[importIndex - 1]
  if (tok.memberContainer === 'obj') {
    const isValidObjPrevPunct = prev?.type === 'punct' && (prev.value === '{' || prev.value === ',' || prev.value === '*')
    const isValidObjPrevIdent = prev?.type === 'ident' && !prev.hasEscape && (prev.value === 'async' || prev.value === 'get' || prev.value === 'set')
    if (!isValidObjPrevPunct && !isValidObjPrevIdent)
      return false
  }
  else {
    const isValidClassPrevPunct = prev?.type === 'punct' && (prev.value === '{' || prev.value === ';' || prev.value === '}' || prev.value === '*')
    const isValidClassPrevIdent = prev?.type === 'ident' && !prev.hasEscape && (prev.value === 'static' || prev.value === 'async' || prev.value === 'get' || prev.value === 'set')
    const isAsiClassFieldBoundary = Boolean(
      prev
      && HAS_LINE_TERMINATOR_RE.test(source.slice(prev.end, tok.start))
      && canEndClassFieldBeforeMethod(tokens, importIndex - 1),
    )
    if (!isValidClassPrevPunct && !isValidClassPrevIdent && !isAsiClassFieldBoundary)
      return false
  }

  const openParenIndex = importIndex + 1
  const openParen = tokens[openParenIndex]
  if (!openParen || openParen.type !== 'punct' || openParen.value !== '(')
    return false

  const firstParam = tokens[openParenIndex + 1]
  if (!firstParam)
    return false
  if (!(firstParam.type === 'punct' && (firstParam.value === ')' || firstParam.value === '{' || firstParam.value === '[' || firstParam.value === '...')) && firstParam.type !== 'ident')
    return false

  const targetParenDepth = openParen.parenDepth
  for (let j = openParenIndex + 1; j < tokens.length; j += 1) {
    const cur = tokens[j]
    if (cur.type === 'punct' && cur.value === ')' && cur.parenDepth === targetParenDepth - 1) {
      const afterClose = tokens[j + 1]
      return Boolean(afterClose && afterClose.type === 'punct' && afterClose.value === '{')
    }
  }
  return false
}

function hasUnsupportedBlobRuntimeSemantics(tokens: ModuleToken[], source: string): boolean {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]
    if (tok.type !== 'ident' || tok.hasEscape || tok.value !== 'import')
      continue

    const prev = tokens[i - 1]
    if (prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.' || prev.value === '#'))
      continue

    const next = tokens[i + 1]
    if (!next)
      continue

    if (next.type === 'punct' && next.value === '(') {
      if (isImportMethodDeclaration(tokens, i, source))
        continue
      return true
    }

    if (next.type === 'punct' && next.value === '.') {
      const afterDot = tokens[i + 2]
      if (afterDot?.type === 'ident' && !afterDot.hasEscape && afterDot.value === 'meta')
        return true
    }
  }
  return false
}

/**
 * Extract specifiers from static top-level ES module `import` and re-export declarations
 * across the entire module while ignoring strings, templates, regexes, and nested blocks.
 */
export function extractStaticModuleSpecifiers(code: string): StaticModuleSpecifier[] {
  return extractStaticModuleSpecifiersFromTokens(tokenizeModule(code))
}

function resolveSameOriginDepUrl(
  specifier: string,
  parentUrl: string,
  baseOrigin: string,
): string | null {
  if (
    !specifier.startsWith('./')
    && !specifier.startsWith('../')
    && !specifier.startsWith('/')
    && !/^https?:\/\//i.test(specifier)
  ) {
    return null
  }

  try {
    const resolved = new URL(specifier, parentUrl)
    if (resolved.origin !== baseOrigin)
      return null
    return stripLazyRetryFromUrl(resolved)
  }
  catch {
    return null
  }
}

class ModuleSourceFetchError extends Error {
  cause?: unknown

  constructor(message: string, cause?: unknown) {
    super(message)
    this.name = 'ModuleSourceFetchError'
    if (cause !== undefined)
      this.cause = cause
  }
}

function isNonRecoverableModuleError(error: unknown): boolean {
  if (error instanceof SyntaxError)
    return true
  if (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'SyntaxError')
    return true
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /does not provide an export|ambiguous indirect export|cannot use import statement|unexpected token|unexpected identifier|unexpected end of input/i.test(message)
}

const JS_MIME_TYPES = new Set([
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
])

const RE_IMPORTING_MODULE_SCRIPT_FAILED = /^importing a module script failed\.?$/i
const RE_FAILED_TO_LOAD_MODULE_SCRIPT = /^failed to load module script(?::\s*(?:expected a javascript|strict mime type|the server responded)\b[^\r\n]*|\.?)$/i
const RE_DYNAMIC_IMPORT_URL_ERROR = /^(?:failed to fetch dynamically imported module|error loading dynamically imported module)(?:\.?|:\s*(\S+))$/i
const RE_LOADING_MODULE_BLOCKED = /^loading module from\s+(?:"([^"\s]+)"|'([^'\s]+)'|([^\s"']+))\s+was blocked(?:\s+because of\b[^\r\n]*|\.?)$/i

function isValidModuleDiagnosticUrl(rawTarget: string): boolean {
  const trimmed = rawTarget.trim()
  if (!trimmed)
    return false
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i)
    if (code <= 0x1F || code === 0x7F || code === 0x5C)
      return false
  }
  const candidate = trimmed.endsWith('.') && !trimmed.endsWith('/.') && !trimmed.endsWith('/..')
    ? trimmed.slice(0, -1)
    : trimmed
  if (!candidate)
    return false

  try {
    if (/^https?:\/\//i.test(candidate)) {
      const parsed = new URL(candidate)
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0
    }
    if (/^blob:/i.test(candidate)) {
      if (new URL(candidate).protocol !== 'blob:')
        return false
      const inner = candidate.slice(5)
      if (inner.startsWith('null/') && inner.length > 5)
        return true
      const innerParsed = new URL(inner)
      return (innerParsed.protocol === 'http:' || innerParsed.protocol === 'https:') && innerParsed.hostname.length > 0
    }
    if (/^data:/i.test(candidate)) {
      if (!/^data:[^,\s]*,/i.test(candidate))
        return false
      return new URL(candidate).protocol === 'data:'
    }
    if (candidate.startsWith('//')) {
      const parsed = new URL(`https:${candidate}`)
      return parsed.hostname.length > 0
    }
    if (candidate.startsWith('/') || candidate.startsWith('./') || candidate.startsWith('../')) {
      return Boolean(new URL(candidate, 'https://example.invalid/').href)
    }
    return false
  }
  catch {
    return false
  }
}

/**
 * Return true only when `error` indicates a module fetch/load/linking failure rather than top-level evaluation.
 */
export function isRecoverableModuleLoadError(error: unknown): boolean {
  if (error && typeof error === 'object' && getNonReplayableEvalErrors().has(error))
    return false
  if (error instanceof ReservationReleasedError || error instanceof ReservationYieldError)
    return false
  if (isNonRecoverableModuleError(error))
    return false
  if (error instanceof ModuleSourceFetchError)
    return true
  if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ERR_MODULE_NOT_FOUND')
    return true
  const isTypeError = error instanceof TypeError
    || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'TypeError')
  if (!isTypeError)
    return false
  const message = (error instanceof Error ? error.message : String(error ?? '')).trim()
  if (RE_IMPORTING_MODULE_SCRIPT_FAILED.test(message) || RE_FAILED_TO_LOAD_MODULE_SCRIPT.test(message))
    return true
  const dynamicMatch = RE_DYNAMIC_IMPORT_URL_ERROR.exec(message)
  if (dynamicMatch)
    return dynamicMatch[1] ? isValidModuleDiagnosticUrl(dynamicMatch[1]) : true
  const blockedMatch = RE_LOADING_MODULE_BLOCKED.exec(message)
  if (blockedMatch) {
    const target = blockedMatch[1] ?? blockedMatch[2] ?? blockedMatch[3]
    return Boolean(target && isValidModuleDiagnosticUrl(target))
  }
  return false
}

function isModuleFetchError(error: unknown): boolean {
  return isRecoverableModuleLoadError(error)
}

function extractMatchingUrlFromError(
  error: unknown,
  candidates: Iterable<string>,
  baseOrigin: string,
): string | null {
  const candidateSet = new Set(candidates)
  if (candidateSet.size === 0)
    return null

  const message = error instanceof Error ? error.message : String(error ?? '')
  for (const match of message.matchAll(/https?:\/\/[^\s'"]+/gi)) {
    const rawToken = match[0]
    for (const token of [rawToken, rawToken.replace(/[.,;:)\]]+$/, '')]) {
      try {
        const parsed = new URL(token, baseOrigin)
        if (parsed.origin !== baseOrigin)
          continue
        const canonical = stripLazyRetryFromUrl(parsed)
        if (candidateSet.has(canonical))
          return canonical
        if (candidateSet.has(parsed.href))
          return parsed.href
      }
      catch {}
    }
  }
  return null
}

function rewriteSpecifiers(
  code: string,
  replacements: Array<{ specifier: StaticModuleSpecifier, resolvedUrl: string }>,
): string {
  if (replacements.length === 0)
    return code

  let output = code
  for (let i = replacements.length - 1; i >= 0; i -= 1) {
    const { specifier, resolvedUrl } = replacements[i]
    output = `${output.slice(0, specifier.start)}${JSON.stringify(resolvedUrl)}${output.slice(specifier.end)}`
  }
  return output
}

const SRI_TOKEN_RE = /^(sha256|sha384|sha512)-([A-Za-z0-9+/=]+)(?:\?.*)?$/
const SRI_ALG_RANK: Record<'sha256' | 'sha384' | 'sha512', { subtleName: 'SHA-256' | 'SHA-384' | 'SHA-512', rank: number }> = {
  sha256: { subtleName: 'SHA-256', rank: 1 },
  sha384: { subtleName: 'SHA-384', rank: 2 },
  sha512: { subtleName: 'SHA-512', rank: 3 },
}

const EVAL_MARKS_KEY = '__valaxyLazyEvalMarks__'

function getEvalMarksMap(): Map<string, () => void> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[EVAL_MARKS_KEY] instanceof Map))
    scope[EVAL_MARKS_KEY] = new Map<string, () => void>()
  return scope[EVAL_MARKS_KEY] as Map<string, () => void>
}

export function resolveModuleIntegrityPolicy(
  canonicalUrl: string,
  doc?: Document,
  baseOrigin?: string,
  integrityMap?: ReadonlyMap<string, string> | Record<string, string>,
): { integrity: string | null, extraIntegrities?: string[], uncertain: boolean } {
  const authMap = normalizeAuthoritativeIntegrityMap(integrityMap, baseOrigin)
  const authIntegrity = authMap?.get(canonicalUrl) ?? null
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!targetDoc) {
    return {
      integrity: authIntegrity,
      uncertain: false,
    }
  }
  const snapshot = captureDocumentImportMapState(targetDoc, baseOrigin)
  const domIntegrity = snapshot?.integrityByUrl.get(canonicalUrl) ?? null
  if (authMap !== null) {
    const extraIntegrities = domIntegrity && authIntegrity && normalizeIntegrityTokens(domIntegrity) !== normalizeIntegrityTokens(authIntegrity)
      ? [domIntegrity]
      : undefined
    return {
      integrity: authIntegrity ?? domIntegrity,
      ...(extraIntegrities ? { extraIntegrities } : {}),
      uncertain: Boolean(snapshot?.hasUncertainIntegrity),
    }
  }
  return {
    integrity: domIntegrity,
    uncertain: true,
  }
}

export function resolveModuleIntegrityMetadata(
  canonicalUrl: string,
  doc?: Document,
  baseOrigin?: string,
  integrityMap?: ReadonlyMap<string, string> | Record<string, string>,
): string | null {
  return resolveModuleIntegrityPolicy(canonicalUrl, doc, baseOrigin, integrityMap).integrity
}

async function verifySubresourceIntegrity(bytes: ArrayBuffer, expectedIntegrity: string): Promise<boolean> {
  const tokens = expectedIntegrity.trim().split(/\s+/).filter(Boolean)
  let maxRank = 0
  const parsedTokens: Array<{ alg: 'sha256' | 'sha384' | 'sha512', rank: number, digest: string }> = []
  for (const token of tokens) {
    const match = SRI_TOKEN_RE.exec(token)
    if (!match)
      continue
    const alg = match[1] as 'sha256' | 'sha384' | 'sha512'
    const rank = SRI_ALG_RANK[alg].rank
    if (rank > maxRank)
      maxRank = rank
    parsedTokens.push({ alg, rank, digest: match[2] })
  }
  if (parsedTokens.length === 0 || maxRank === 0)
    return false

  const subtle = globalThis.crypto?.subtle
  if (!subtle || typeof subtle.digest !== 'function' || typeof btoa !== 'function')
    return false

  const strongestTokens = parsedTokens.filter(item => item.rank === maxRank)
  const algName = SRI_ALG_RANK[strongestTokens[0].alg].subtleName
  const hashBuffer = await subtle.digest(algName, bytes)
  const uint8 = new Uint8Array(hashBuffer)
  let binary = ''
  for (let i = 0; i < uint8.length; i += 0x8000)
    binary += String.fromCharCode(...uint8.subarray(i, i + 0x8000))
  const actualDigest = btoa(binary)
  return strongestTokens.some(item => item.digest === actualDigest)
}

async function fetchModuleSource(
  fetchUrl: string,
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
  baseOrigin: string,
  expectedIntegrity?: string | null,
  extraIntegrities?: string[],
): Promise<{ source: string, bytes: ArrayBuffer, responseUrl: string | null }> {
  let res: Response
  try {
    res = await fetchFn(
      fetchUrl,
      expectedIntegrity ? { credentials: 'same-origin', integrity: expectedIntegrity } : { credentials: 'same-origin' },
    )
  }
  catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err ?? '')
    if (expectedIntegrity && /\b(?:integrity|digest|hash|subresource|sri)\b/i.test(errMsg))
      throw new Error(`Subresource integrity check failed for recovered module: ${fetchUrl}`)
    throw new ModuleSourceFetchError(`Failed to fetch module: ${fetchUrl}`, err)
  }
  if (res.type === 'opaque' || res.type === 'opaqueredirect')
    throw new ModuleSourceFetchError(`Refused opaque module response: ${fetchUrl}`)
  if (!res.ok)
    throw new ModuleSourceFetchError(`Failed to fetch module (${res.status}): ${fetchUrl}`)

  const rawResponseUrl = typeof res.url === 'string' && res.url.length > 0 ? res.url : null
  let responseUrl: string | null = null
  if (rawResponseUrl) {
    responseUrl = canonicalizeSameOriginModuleUrl(rawResponseUrl, baseOrigin)
    if (!responseUrl)
      throw new Error(`Refused cross-origin module response during Blob recovery: ${rawResponseUrl}`)
  }

  const contentType = res.headers?.get('content-type') ?? ''
  const mimeEssence = contentType.split(';', 1)[0].trim().toLowerCase()
  if (!JS_MIME_TYPES.has(mimeEssence))
    throw new ModuleSourceFetchError(`Unexpected module content-type (${contentType || 'unknown'}): ${fetchUrl}`)

  let buffer: ArrayBuffer
  let decodedSource: string
  try {
    if (typeof res.arrayBuffer === 'function') {
      buffer = await res.arrayBuffer()
      decodedSource = new TextDecoder().decode(buffer)
    }
    else {
      decodedSource = await res.text()
      buffer = new TextEncoder().encode(decodedSource).buffer
    }
  }
  catch (err) {
    throw new ModuleSourceFetchError(`Failed to read module source: ${fetchUrl}`, err)
  }

  const allExpectedIntegrities = [expectedIntegrity, ...(extraIntegrities ?? [])]
    .filter((item): item is string => Boolean(item))
  for (const hash of allExpectedIntegrities) {
    const integrityValid = await verifySubresourceIntegrity(buffer, hash)
    if (!integrityValid)
      throw new Error(`Subresource integrity check failed for recovered module: ${fetchUrl}`)
  }
  return {
    source: decodedSource,
    bytes: buffer,
    responseUrl,
  }
}

/**
 * Probe whether `moduleUrl` already fetched and linked cleanly (without executing top-level code)
 * by attempting a static named-export link of a sentinel identifier against a temporary Blob.
 */
export async function probeCanonicalModuleLinkState(
  moduleUrl: string,
  deps?: Pick<LazyModuleRetryDeps, 'importModule' | 'createObjectURL' | 'revokeObjectURL' | 'origin'> & { requireSentinelMatch?: boolean },
): Promise<'linked' | 'link-error' | 'unloadable' | 'unknown'> {
  const createObjectURL = deps?.createObjectURL ?? (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    ? (blob: Blob) => URL.createObjectURL(blob)
    : undefined)
  const revokeObjectURL = deps?.revokeObjectURL ?? (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
    ? (url: string) => URL.revokeObjectURL(url)
    : undefined)
  if (!createObjectURL || !revokeObjectURL)
    return 'unknown'

  const baseOrigin = getDefaultOrigin(deps?.origin)
  let probeTargetUrl = moduleUrl
  if (baseOrigin) {
    try {
      probeTargetUrl = new URL(moduleUrl, baseOrigin).href
    }
    catch {}
  }
  const importModule = deps?.importModule ?? ((url: string) => import(/* @vite-ignore */ url))
  const probeUrl = createObjectURL(
    new Blob([`import { __valaxy_link_probe_nonexistent__ } from ${JSON.stringify(probeTargetUrl)};`], { type: 'text/javascript' }),
  )
  let probeRevoked = false
  const revokeProbe = () => {
    if (!probeRevoked) {
      probeRevoked = true
      revokeObjectURL(probeUrl)
    }
  }
  try {
    await importModule(probeUrl)
    return 'unknown'
  }
  catch (probeErr) {
    if (isNonRecoverableModuleError(probeErr)) {
      if (deps?.requireSentinelMatch) {
        const probeMsg = probeErr instanceof Error ? probeErr.message : String(probeErr)
        if (probeMsg.includes('__valaxy_link_probe_nonexistent__'))
          return 'linked'
        const isSyntax = probeErr instanceof SyntaxError
          || (typeof probeErr === 'object' && probeErr !== null && (probeErr as { name?: unknown }).name === 'SyntaxError')
        if (isSyntax && !probeMsg.includes(probeUrl))
          return 'link-error'
        return 'unknown'
      }
      return 'linked'
    }
    if (isRecoverableModuleLoadError(probeErr)) {
      revokeProbe()
      const sanityUrl = createObjectURL(
        new Blob(['export const __valaxy_blob_probe_ok__ = 1;'], { type: 'text/javascript' }),
      )
      try {
        await importModule(sanityUrl)
      }
      catch {
        return 'unknown'
      }
      finally {
        revokeObjectURL(sanityUrl)
      }
      return 'unloadable'
    }
    return 'unknown'
  }
  finally {
    revokeProbe()
  }
}

/**
 * Retry a failed same-origin ESM widget chunk while preserving live bindings and singleton
 * identity across callers and bypassing Chromium's failed ModuleMap cache. Healthy cyclic
 * dependencies continue resolving natively via canonical imports; unrecoverably poisoned
 * cyclic subgraphs fail fast instead of deadlocking or linking stale retry URLs.
 */
export async function importModuleWithRetry(
  entryUrl: string,
  attempt: number,
  deps?: LazyModuleRetryDeps,
): Promise<unknown> {
  const importModule = deps?.importModule ?? ((url: string) => import(/* @vite-ignore */ url))
  const baseOrigin = getDefaultOrigin(deps?.origin)
  const canonicalEntryUrl = canonicalizeModuleUrl(entryUrl, baseOrigin || undefined)
  const recoveredMap = deps?.recoveredMap ?? getGlobalMap<string, string>(RECOVERED_URLS_KEY)
  const inFlightRecoveries = deps?.inFlightRecoveries ?? getGlobalMap<string, Promise<string>>(IN_FLIGHT_RECOVERIES_KEY)
  interface RecoveredVariantRecord {
    canonicalUrl: string
    resolvedUrl: string
    verifiedUrls: Map<string, Set<string>>
    unverifiedUrls: Set<string>
    onlyForEmptyPolicy?: boolean
  }
  interface InFlightVariantMeta {
    entryUrl: string
    entryHashes: Set<string>
    policySignature: string
    record?: RecoveredVariantRecord
  }
  const recoveredVariantsMap = getScopedMap<Map<string, RecoveredVariantRecord[]>>(RECOVERED_VARIANTS_KEY, recoveredMap)
  const inFlightMetaMap = getScopedMap<Map<Promise<string>, InFlightVariantMeta>>(IN_FLIGHT_VARIANTS_KEY, inFlightRecoveries)
  const getRequiredPolicyHashes = (policy: { integrity: string | null, extraIntegrities?: string[] }): Set<string> => {
    const hashes = new Set<string>()
    if (policy.integrity)
      hashes.add(normalizeIntegrityTokens(policy.integrity))
    for (const extra of policy.extraIntegrities ?? [])
      hashes.add(normalizeIntegrityTokens(extra))
    return hashes
  }
  const areHashSetsEqual = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
    if (a.size !== b.size)
      return false
    for (const item of a) {
      if (!b.has(item))
        return false
    }
    return true
  }
  const getVerifiedHashesSignature = (record: Pick<RecoveredVariantRecord, 'verifiedUrls' | 'unverifiedUrls' | 'onlyForEmptyPolicy'>): string => {
    const verified = Array.from(record.verifiedUrls.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([u, hashes]) => `${u}=${Array.from(hashes).sort().join(' ')}`)
      .join('\n')
    const unverified = Array.from(record.unverifiedUrls).sort().join('\n')
    return `${record.onlyForEmptyPolicy ? 'empty-only' : 'graph'}\0${verified}\0${unverified}`
  }
  const mergeVerifiedUrls = (target: Map<string, Set<string>>, addition: ReadonlyMap<string, Set<string>>): void => {
    for (const [url, hashes] of addition) {
      const existingSet = target.get(url)
      if (!existingSet) {
        target.set(url, new Set(hashes))
      }
      else {
        for (const h of hashes)
          existingSet.add(h)
      }
    }
  }
  const mergeUnverifiedUrls = (target: Set<string>, addition: Iterable<string>): void => {
    for (const url of addition)
      target.add(url)
  }
  const importMapSnapshot: DocumentImportMapSnapshot | null = captureDocumentImportMapState(deps?.doc, baseOrigin || undefined)
  const authIntegrityMap = normalizeAuthoritativeIntegrityMap(deps?.integrityMap, baseOrigin || undefined)
  const callerHasAnyIntegrity = Boolean(
    (authIntegrityMap && authIntegrityMap.size > 0)
    || (importMapSnapshot && importMapSnapshot.integrityByUrl.size > 0),
  )
  const callerPolicySignature = getEffectiveIntegrityPolicyKey(deps?.integrityMap, deps?.doc, baseOrigin || undefined)
  const isVariantCompatible = (record: RecoveredVariantRecord): boolean => {
    if (record.onlyForEmptyPolicy) {
      if (importMapSnapshot?.hasUncertainIntegrity)
        throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${record.canonicalUrl}`)
      return !callerHasAnyIntegrity
    }
    for (const unverifiedUrl of record.unverifiedUrls) {
      const callerPolicy = resolveModuleIntegrityPolicy(unverifiedUrl, deps?.doc, baseOrigin, deps?.integrityMap)
      if (callerPolicy.uncertain)
        throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${unverifiedUrl}`)
      if (getRequiredPolicyHashes(callerPolicy).size > 0)
        return false
    }
    for (const [depUrl, verifiedHashes] of record.verifiedUrls) {
      const callerPolicy = resolveModuleIntegrityPolicy(depUrl, deps?.doc, baseOrigin, deps?.integrityMap)
      if (callerPolicy.uncertain)
        throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${depUrl}`)
      if (!areHashSetsEqual(verifiedHashes, getRequiredPolicyHashes(callerPolicy)))
        return false
    }
    return true
  }
  const findCompatibleRecoveredVariant = (canonicalUrl: string): RecoveredVariantRecord | null => {
    if (!recoveredMap.has(canonicalUrl)) {
      recoveredVariantsMap.delete(canonicalUrl)
      return null
    }
    const variants = recoveredVariantsMap.get(canonicalUrl)
    if (variants && variants.length > 0) {
      for (let i = variants.length - 1; i >= 0; i -= 1) {
        const variant = variants[i]
        if (isVariantCompatible(variant))
          return variant
      }
      return null
    }
    const legacyReady = recoveredMap.get(canonicalUrl)
    if (!legacyReady)
      return null
    const policy = resolveModuleIntegrityPolicy(canonicalUrl, deps?.doc, baseOrigin, deps?.integrityMap)
    if (policy.uncertain || importMapSnapshot?.hasUncertainIntegrity)
      throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${canonicalUrl}`)
    if (callerHasAnyIntegrity)
      return null
    return {
      canonicalUrl,
      resolvedUrl: legacyReady,
      verifiedUrls: new Map([[canonicalUrl, new Set()]]),
      unverifiedUrls: new Set(),
      onlyForEmptyPolicy: true,
    }
  }
  const saveRecoveredVariant = (
    canonicalUrl: string,
    resolvedUrl: string,
    verifiedUrls: Map<string, Set<string>>,
    unverifiedUrls: Set<string> = new Set(),
    onlyForEmptyPolicy = false,
  ): RecoveredVariantRecord => {
    if (recoveredMap.size === 0)
      recoveredVariantsMap.clear()
    const record: RecoveredVariantRecord = {
      canonicalUrl,
      resolvedUrl,
      verifiedUrls: new Map(Array.from(verifiedUrls.entries()).map(([u, h]) => [u, new Set(h)])),
      unverifiedUrls: new Set(unverifiedUrls),
      ...(onlyForEmptyPolicy ? { onlyForEmptyPolicy: true } : {}),
    }
    const signature = getVerifiedHashesSignature(record)
    let list = recoveredVariantsMap.get(canonicalUrl)
    if (!list) {
      list = []
      recoveredVariantsMap.set(canonicalUrl, list)
    }
    const idx = list.findIndex(item => getVerifiedHashesSignature(item) === signature)
    if (idx !== -1)
      list[idx] = record
    else
      list.push(record)
    recoveredMap.set(canonicalUrl, resolvedUrl)
    return record
  }
  const removeRecoveredVariant = (canonicalUrl: string, resolvedUrl?: string): void => {
    const list = recoveredVariantsMap.get(canonicalUrl)
    if (list && resolvedUrl !== undefined) {
      const filtered = list.filter(item => item.resolvedUrl !== resolvedUrl)
      if (filtered.length > 0) {
        recoveredVariantsMap.set(canonicalUrl, filtered)
        if (recoveredMap.get(canonicalUrl) === resolvedUrl)
          recoveredMap.set(canonicalUrl, filtered[filtered.length - 1].resolvedUrl)
      }
      else {
        recoveredVariantsMap.delete(canonicalUrl)
        recoveredMap.delete(canonicalUrl)
      }
      return
    }
    recoveredVariantsMap.delete(canonicalUrl)
    recoveredMap.delete(canonicalUrl)
  }
  const knownPoisonedUrls = new Set<string>()
  for (const depUrl of deps?.initialFailedDepUrls ?? []) {
    const canonicalDep = canonicalizeSameOriginModuleUrl(depUrl, baseOrigin || undefined)
    if (canonicalDep && canonicalDep !== canonicalEntryUrl)
      knownPoisonedUrls.add(canonicalDep)
  }
  const terminalErrors = deps?.terminalErrors ?? getGlobalMap<string, unknown>(TERMINAL_MODULE_ERRORS_KEY)
  const entryIntegrityPolicy = resolveModuleIntegrityPolicy(canonicalEntryUrl, deps?.doc, baseOrigin, deps?.integrityMap)
  if (entryIntegrityPolicy.uncertain)
    throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${canonicalEntryUrl}`)
  const entryIntegrity = entryIntegrityPolicy.integrity
  const parsedSourceCache = new Map<string, {
    source: string
    ownVerifiedUrls: Map<string, Set<string>>
    resolvedSpecs: Array<{
      specifier: StaticModuleSpecifier
      canonicalDepUrl: string | null
      directReplacementUrl: string | null
    }>
  }>()

  const recoverAsBlobGraph = async (entryRetryError: unknown, rootOwner: symbol): Promise<{ url: string, record: RecoveredVariantRecord }> => {
    const fetchFn = deps?.fetchFn ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined)
    const createObjectURL = deps?.createObjectURL ?? (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? (blob: Blob) => URL.createObjectURL(blob)
      : undefined)
    const revokeObjectURL = deps?.revokeObjectURL ?? (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
      ? (url: string) => URL.revokeObjectURL(url)
      : undefined)

    if (!baseOrigin || !fetchFn || !createObjectURL || !revokeObjectURL) {
      if (entryIntegrity)
        throw new RecoveryFallbackToCanonicalError(`Cannot preserve module integrity policy during recovery: ${canonicalEntryUrl}`)
      throw entryRetryError
    }

    const waitGraph = getWaitGraph(inFlightRecoveries)
    const depOwnerMap = getDepOwnerMap(inFlightRecoveries)
    const ownerWaitGraph = getOwnerWaitGraph(inFlightRecoveries)
    let evalTokenSeq = 0

    interface PendingRecoveryItem {
      canonicalUrl: string
      resolvedUrl: string
      evalToken: string
      verifiedUrls: Map<string, Set<string>>
      unverifiedUrls: Set<string>
      hasUninspectedCanonicalDep: boolean
      promise: Promise<string>
      resolve: (url: string) => void
      reject: (err: unknown) => void
    }

    const loadParsedModule = async (canonicalUrl: string) => {
      const cached = parsedSourceCache.get(canonicalUrl)
      if (cached)
        return cached

      const fetchUrl = withRetryQuery(canonicalUrl, attempt)
      const depPolicy = resolveModuleIntegrityPolicy(canonicalUrl, deps?.doc, baseOrigin, deps?.integrityMap)
      if (depPolicy.uncertain)
        throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${canonicalUrl}`)
      const depIntegrity = depPolicy.integrity
      const ownVerifiedUrls = new Map<string, Set<string>>([
        [canonicalUrl, getRequiredPolicyHashes(depPolicy)],
      ])
      const { source, bytes, responseUrl } = await fetchModuleSource(fetchUrl, fetchFn, baseOrigin, depIntegrity, depPolicy.extraIntegrities)
      if (responseUrl && responseUrl !== canonicalUrl) {
        const redirectPolicy = resolveModuleIntegrityPolicy(responseUrl, deps?.doc, baseOrigin, deps?.integrityMap)
        if (redirectPolicy.uncertain)
          throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${responseUrl}`)
        const redirectIntegrity = redirectPolicy.integrity
        const extraRedirectHashes = redirectPolicy.extraIntegrities ?? []
        const hashesToVerify = [
          ...(redirectIntegrity && redirectIntegrity !== depIntegrity ? [redirectIntegrity] : []),
          ...extraRedirectHashes,
        ]
        if (hashesToVerify.length > 0) {
          for (const hash of hashesToVerify) {
            if (!(await verifySubresourceIntegrity(bytes, hash)))
              throw new Error(`Subresource integrity check failed for recovered module: ${responseUrl}`)
          }
        }
        ownVerifiedUrls.set(responseUrl, getRequiredPolicyHashes(redirectPolicy))
      }
      const effectiveParentUrl = responseUrl ?? canonicalUrl
      const tokens = tokenizeModule(source)
      if (hasUnsupportedBlobRuntimeSemantics(tokens, source))
        throw new RecoveryFallbackToCanonicalError(`Cannot preserve original module URL semantics via Blob recovery: ${canonicalUrl}`)
      const specifiers = extractStaticModuleSpecifiersFromTokens(tokens)
      const resolvedSpecs = specifiers.map((specifier) => {
        const isUrlLike = isUrlLikeModuleSpecifier(specifier.value)
        const needsBaseResolution = specifier.value.startsWith('./')
          || specifier.value.startsWith('../')
          || specifier.value.startsWith('/')
        const canonicalDepUrl = isUrlLike ? resolveSameOriginDepUrl(specifier.value, effectiveParentUrl, baseOrigin) : null
        if (!canonicalDepUrl && needsBaseResolution) {
          if (specifier.value.startsWith('//'))
            throw new RecoveryFallbackToCanonicalError(`Cannot resolve protocol-relative cross-origin ESM dependency "${specifier.value}" via Blob recovery: ${canonicalUrl}`)
          throw new RecoveryFallbackToCanonicalError(`Cannot resolve same-origin ESM dependency "${specifier.value}" via Blob recovery: ${canonicalUrl}`)
        }
        let directReplacementUrl: string | null = null
        let scopedCanonicalDepUrl = canonicalDepUrl
        if (importMapSnapshot?.hasAnyImportMap) {
          if (!isUrlLike && importMapSnapshot.hasUncertainScopes)
            throw new RecoveryFallbackToCanonicalError(`Cannot preserve scoped import-map resolution via Blob recovery: ${specifier.value}`)
          const { resolved, matched } = resolveImportMapBareSpecifier(specifier.value, effectiveParentUrl, importMapSnapshot)
          if (matched) {
            if (importMapSnapshot.hasUncertainScopes)
              throw new RecoveryFallbackToCanonicalError(`Cannot preserve scoped import-map resolution via Blob recovery: ${specifier.value}`)
            if (!resolved)
              throw new RecoveryFallbackToCanonicalError(`Blocked specifier via import-map null entry during Blob recovery: ${specifier.value}`)
            const canonicalMapped = canonicalizeSameOriginModuleUrl(resolved, baseOrigin)
            if (canonicalMapped) {
              scopedCanonicalDepUrl = canonicalMapped
              directReplacementUrl = null
            }
            else {
              scopedCanonicalDepUrl = null
              directReplacementUrl = resolved
            }
          }
        }
        if (directReplacementUrl && wouldImportMapRemapUrl(directReplacementUrl, importMapSnapshot))
          throw new RecoveryFallbackToCanonicalError(`Cannot prevent chained import-map resolution during Blob recovery: ${directReplacementUrl}`)
        return { specifier, canonicalDepUrl: scopedCanonicalDepUrl, directReplacementUrl }
      })
      const entry = { source, ownVerifiedUrls, resolvedSpecs }
      parsedSourceCache.set(canonicalUrl, entry)
      return entry
    }

    while (true) {
      const createdBlobUrls: string[] = []
      const inProgressSameCall = new Map<string, Promise<{ url: string, verifiedUrls: Map<string, Set<string>>, unverifiedUrls: Set<string>, hasUninspectedCanonicalDep: boolean }>>()
      const activeStack = new Set<string>([canonicalEntryUrl])
      const speculativeCanonicalUrls = new Set<string>()
      const canonicalSubtreeUrls = new Set<string>()
      const usedRecoveredEntries = new Map<string, string>()
      const pendingRecoveries: PendingRecoveryItem[] = []
      const evaluatedTokens = new Set<string>()
      const registeredEvalTokens: string[] = []
      const evalMarks = getEvalMarksMap()

      const commitPendingItem = (item: PendingRecoveryItem) => {
        const record = saveRecoveredVariant(item.canonicalUrl, item.resolvedUrl, item.verifiedUrls, item.unverifiedUrls, item.hasUninspectedCanonicalDep)
        const pendingMeta = inFlightMetaMap.get(item.promise)
        if (pendingMeta)
          pendingMeta.record = record
        if (inFlightRecoveries.get(item.canonicalUrl) === item.promise) {
          inFlightRecoveries.delete(item.canonicalUrl)
          inFlightMetaMap.delete(item.promise)
        }
        if (depOwnerMap.get(item.canonicalUrl) === rootOwner)
          depOwnerMap.delete(item.canonicalUrl)
        item.resolve(item.resolvedUrl)
      }

      const commitPendingRecoveries = () => {
        for (const item of pendingRecoveries)
          commitPendingItem(item)
        pendingRecoveries.length = 0
      }

      const releasePendingRecoveries = (reason: unknown, revokeBlobs: boolean) => {
        for (const item of pendingRecoveries) {
          if (inFlightRecoveries.get(item.canonicalUrl) === item.promise)
            inFlightRecoveries.delete(item.canonicalUrl)
          inFlightMetaMap.delete(item.promise)
          if (depOwnerMap.get(item.canonicalUrl) === rootOwner)
            depOwnerMap.delete(item.canonicalUrl)
          item.reject(reason)
        }
        pendingRecoveries.length = 0
        inProgressSameCall.clear()
        if (revokeBlobs) {
          for (const url of createdBlobUrls)
            revokeObjectURL(url)
          createdBlobUrls.length = 0
        }
      }

      const verifyCanonicalSubtree = async (rootDepUrl: string): Promise<{
        canUseCanonical: boolean
        verifiedUrls: Map<string, Set<string>>
        unverifiedUrls: Set<string>
        visitedUrls: Set<string>
      }> => {
        const visitedUrls = new Set<string>()
        const subtreeVerifiedUrls = new Map<string, Set<string>>()
        const subtreeUnverifiedUrls = new Set<string>()
        let hasRequiredHash = false
        const queue: string[] = [rootDepUrl]
        while (queue.length > 0) {
          const url = queue.shift()!
          if (knownPoisonedUrls.has(url) || activeStack.has(url))
            return { canUseCanonical: false, verifiedUrls: new Map(), unverifiedUrls: new Set(), visitedUrls }
          if (visitedUrls.has(url))
            continue
          visitedUrls.add(url)
          if (wouldImportMapRemapUrl(url, importMapSnapshot))
            throw new RecoveryFallbackToCanonicalError(`Cannot prevent chained import-map resolution during Blob recovery: ${url}`)
          const parsed = await loadParsedModule(url)
          mergeVerifiedUrls(subtreeVerifiedUrls, parsed.ownVerifiedUrls)
          for (const hashSet of parsed.ownVerifiedUrls.values()) {
            if (hashSet.size > 0)
              hasRequiredHash = true
          }
          for (const { canonicalDepUrl: childDepUrl, directReplacementUrl } of parsed.resolvedSpecs) {
            if (directReplacementUrl) {
              const directPolicy = resolveModuleIntegrityPolicy(directReplacementUrl, deps?.doc, baseOrigin, deps?.integrityMap)
              if (directPolicy.uncertain)
                throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${directReplacementUrl}`)
              if (getRequiredPolicyHashes(directPolicy).size > 0)
                throw new RecoveryFallbackToCanonicalError(`Cannot verify integrity of external mapped dependency during Blob recovery: ${directReplacementUrl}`)
              subtreeUnverifiedUrls.add(directReplacementUrl)
              continue
            }
            if (!childDepUrl)
              continue
            if (knownPoisonedUrls.has(childDepUrl) || activeStack.has(childDepUrl))
              return { canUseCanonical: false, verifiedUrls: new Map(), unverifiedUrls: new Set(), visitedUrls }
            if (!visitedUrls.has(childDepUrl))
              queue.push(childDepUrl)
          }
        }
        // If any node in this subtree requires SRI verification and is not known-poisoned,
        // decline canonical reuse rather than trusting unverified cached canonical bytes
        // or duplicating an already-loaded canonical singleton into a Blob.
        if (hasRequiredHash)
          throw new RecoveryFallbackToCanonicalError(`Cannot verify cached canonical module bytes while preserving singleton identity for dependency: ${rootDepUrl}`)
        return {
          canUseCanonical: true,
          verifiedUrls: subtreeVerifiedUrls,
          unverifiedUrls: subtreeUnverifiedUrls,
          visitedUrls,
        }
      }

      let resolveDependencyUrl: (canonicalDepUrl: string) => Promise<{ url: string, verifiedUrls: Map<string, Set<string>>, unverifiedUrls: Set<string>, hasUninspectedCanonicalDep: boolean }>

      const buildBlobUrl = async (canonicalUrl: string): Promise<{ blobUrl: string, evalToken: string, verifiedUrls: Map<string, Set<string>>, unverifiedUrls: Set<string>, hasUninspectedCanonicalDep: boolean }> => {
        const { source, ownVerifiedUrls, resolvedSpecs } = await loadParsedModule(canonicalUrl)
        const verifiedUrls = new Map<string, Set<string>>()
        const unverifiedUrls = new Set<string>()
        let hasUninspectedCanonicalDep = false
        mergeVerifiedUrls(verifiedUrls, ownVerifiedUrls)
        const replacements: Array<{ specifier: StaticModuleSpecifier, resolvedUrl: string }> = []

        for (const { specifier, canonicalDepUrl, directReplacementUrl } of resolvedSpecs) {
          if (directReplacementUrl) {
            const directPolicy = resolveModuleIntegrityPolicy(directReplacementUrl, deps?.doc, baseOrigin, deps?.integrityMap)
            if (directPolicy.uncertain)
              throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${directReplacementUrl}`)
            if (getRequiredPolicyHashes(directPolicy).size > 0)
              throw new RecoveryFallbackToCanonicalError(`Cannot verify integrity of external mapped dependency during Blob recovery: ${directReplacementUrl}`)
            unverifiedUrls.add(directReplacementUrl)
            replacements.push({ specifier, resolvedUrl: directReplacementUrl })
            continue
          }
          if (!canonicalDepUrl)
            continue

          const depResolution = await resolveDependencyUrl(canonicalDepUrl)
          mergeVerifiedUrls(verifiedUrls, depResolution.verifiedUrls)
          mergeUnverifiedUrls(unverifiedUrls, depResolution.unverifiedUrls)
          if (depResolution.hasUninspectedCanonicalDep)
            hasUninspectedCanonicalDep = true
          replacements.push({ specifier, resolvedUrl: depResolution.url })
        }

        const evalToken = `eval_${attempt}_${++evalTokenSeq}_${Math.random().toString(36).slice(2)}`
        evalMarks.set(evalToken, () => {
          evaluatedTokens.add(evalToken)
        })
        registeredEvalTokens.push(evalToken)
        const sentinelStmt = `globalThis.${EVAL_MARKS_KEY}?.get(${JSON.stringify(evalToken)})?.();\n`
        const rewritten = rewriteSpecifiers(source, replacements)
        const instrumented = rewritten.startsWith('#!')
          ? (() => {
              const nlIdx = rewritten.indexOf('\n')
              return nlIdx === -1
                ? `${rewritten}\n${sentinelStmt}`
                : `${rewritten.slice(0, nlIdx + 1)}${sentinelStmt}${rewritten.slice(nlIdx + 1)}`
            })()
          : `${sentinelStmt}${rewritten}`
        const blob = new Blob([instrumented], { type: 'text/javascript' })
        const blobUrl = createObjectURL(blob)
        createdBlobUrls.push(blobUrl)
        return { blobUrl, evalToken, verifiedUrls, unverifiedUrls, hasUninspectedCanonicalDep }
      }

      resolveDependencyUrl = async (canonicalDepUrl: string): Promise<{ url: string, verifiedUrls: Map<string, Set<string>>, unverifiedUrls: Set<string>, hasUninspectedCanonicalDep: boolean }> => {
        if (activeStack.has(canonicalDepUrl))
          throw new Error(`Cannot recover cyclic static ESM dependency via Blob graph: ${canonicalDepUrl}`)

        const existingSameCall = inProgressSameCall.get(canonicalDepUrl)
        if (existingSameCall)
          return await existingSameCall

        const promise = (async () => {
          while (true) {
            const readyVariant = findCompatibleRecoveredVariant(canonicalDepUrl)
            if (readyVariant) {
              usedRecoveredEntries.set(readyVariant.resolvedUrl, canonicalDepUrl)
              return {
                url: readyVariant.resolvedUrl,
                verifiedUrls: readyVariant.verifiedUrls,
                unverifiedUrls: readyVariant.unverifiedUrls,
                hasUninspectedCanonicalDep: Boolean(readyVariant.onlyForEmptyPolicy),
              }
            }

            const pendingRecovery = inFlightRecoveries.get(canonicalDepUrl)
            if (pendingRecovery) {
              if (wouldCreateCycle(waitGraph, canonicalDepUrl, activeStack))
                throw new Error(`Cannot recover cyclic static ESM dependency via Blob graph: ${canonicalDepUrl}`)

              const targetOwner = depOwnerMap.get(canonicalDepUrl)
              if (
                targetOwner
                && targetOwner !== rootOwner
                && wouldCreateCycle(ownerWaitGraph, targetOwner, new Set([rootOwner]))
              ) {
                throw new ReservationYieldError(pendingRecovery)
              }

              const callerDepPolicy = resolveModuleIntegrityPolicy(canonicalDepUrl, deps?.doc, baseOrigin, deps?.integrityMap)
              if (callerDepPolicy.uncertain)
                throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${canonicalDepUrl}`)
              const callerDepHashes = getRequiredPolicyHashes(callerDepPolicy)
              const pendingMeta = inFlightMetaMap.get(pendingRecovery)

              const releaseDepEdges = addGraphEdges(waitGraph, activeStack, canonicalDepUrl)
              const releaseOwnerEdges = targetOwner && targetOwner !== rootOwner
                ? addGraphEdges(ownerWaitGraph, new Set([rootOwner]), targetOwner)
                : []
              try {
                if (pendingMeta && (pendingMeta.policySignature !== callerPolicySignature || (pendingMeta.entryUrl === canonicalDepUrl && !areHashSetsEqual(pendingMeta.entryHashes, callerDepHashes)))) {
                  await pendingRecovery.catch(() => {})
                  continue
                }
                const resolvedUrl = await pendingRecovery
                const settledRecord = pendingMeta?.record
                if (settledRecord && isVariantCompatible(settledRecord)) {
                  return {
                    url: resolvedUrl,
                    verifiedUrls: settledRecord.verifiedUrls,
                    unverifiedUrls: settledRecord.unverifiedUrls,
                    hasUninspectedCanonicalDep: Boolean(settledRecord.onlyForEmptyPolicy),
                  }
                }
                continue
              }
              catch (waitErr) {
                if (waitErr instanceof ReservationYieldError)
                  throw waitErr
                continue
              }
              finally {
                for (const release of releaseOwnerEdges)
                  release()
                for (const release of releaseDepEdges)
                  release()
              }
            }

            if (wouldImportMapRemapUrl(canonicalDepUrl, importMapSnapshot))
              throw new RecoveryFallbackToCanonicalError(`Cannot prevent chained import-map resolution during Blob recovery: ${canonicalDepUrl}`)

            // Preserve canonical module identity (singletons) for unpoisoned dependencies while verifying
            // transitive dependency hashes whenever the caller declares an integrity policy.
            const specPolicy = resolveModuleIntegrityPolicy(canonicalDepUrl, deps?.doc, baseOrigin, deps?.integrityMap)
            if (specPolicy.uncertain)
              throw new RecoveryFallbackToCanonicalError(`Cannot verify module integrity policy during recovery: ${canonicalDepUrl}`)
            if (!knownPoisonedUrls.has(canonicalDepUrl)) {
              if (!callerHasAnyIntegrity) {
                speculativeCanonicalUrls.add(canonicalDepUrl)
                return {
                  url: canonicalDepUrl,
                  verifiedUrls: new Map(),
                  unverifiedUrls: new Set([canonicalDepUrl]),
                  hasUninspectedCanonicalDep: true,
                }
              }
              const canonicalCheck = await verifyCanonicalSubtree(canonicalDepUrl)
              if (canonicalCheck.canUseCanonical) {
                speculativeCanonicalUrls.add(canonicalDepUrl)
                for (const visitedUrl of canonicalCheck.visitedUrls)
                  canonicalSubtreeUrls.add(visitedUrl)
                return {
                  url: canonicalDepUrl,
                  verifiedUrls: canonicalCheck.verifiedUrls,
                  unverifiedUrls: canonicalCheck.unverifiedUrls,
                  hasUninspectedCanonicalDep: false,
                }
              }
              if (findCompatibleRecoveredVariant(canonicalDepUrl) || inFlightRecoveries.has(canonicalDepUrl))
                continue
            }

            const depSelfPolicy = specPolicy
            activeStack.add(canonicalDepUrl)
            let resolveDeferred: (url: string) => void = () => {}
            let rejectDeferred: (err: unknown) => void = () => {}
            const deferredPromise = new Promise<string>((res, rej) => {
              resolveDeferred = res
              rejectDeferred = rej
            })
            deferredPromise.catch(() => {})
            inFlightRecoveries.set(canonicalDepUrl, deferredPromise)
            inFlightMetaMap.set(deferredPromise, {
              entryUrl: canonicalDepUrl,
              entryHashes: getRequiredPolicyHashes(depSelfPolicy),
              policySignature: callerPolicySignature,
            })
            depOwnerMap.set(canonicalDepUrl, rootOwner)
            try {
              const { blobUrl: resolvedUrl, evalToken, verifiedUrls, unverifiedUrls, hasUninspectedCanonicalDep } = await buildBlobUrl(canonicalDepUrl)
              pendingRecoveries.push({
                canonicalUrl: canonicalDepUrl,
                resolvedUrl,
                evalToken,
                verifiedUrls,
                unverifiedUrls,
                hasUninspectedCanonicalDep,
                promise: deferredPromise,
                resolve: resolveDeferred,
                reject: rejectDeferred,
              })
              return { url: resolvedUrl, verifiedUrls, unverifiedUrls, hasUninspectedCanonicalDep }
            }
            catch (buildErr) {
              if (inFlightRecoveries.get(canonicalDepUrl) === deferredPromise)
                inFlightRecoveries.delete(canonicalDepUrl)
              inFlightMetaMap.delete(deferredPromise)
              if (depOwnerMap.get(canonicalDepUrl) === rootOwner)
                depOwnerMap.delete(canonicalDepUrl)
              rejectDeferred(new ReservationReleasedError())
              throw buildErr
            }
            finally {
              activeStack.delete(canonicalDepUrl)
            }
          }
        })()

        inProgressSameCall.set(canonicalDepUrl, promise)
        try {
          return await promise
        }
        catch (err) {
          inProgressSameCall.delete(canonicalDepUrl)
          throw err
        }
      }

      let rootBlobUrl = ''
      let rootVerifiedUrls = new Map<string, Set<string>>()
      let rootUnverifiedUrls = new Set<string>()
      let rootHasUninspectedCanonicalDep = false
      let importedRootBlob = false
      try {
        const builtRoot = await buildBlobUrl(canonicalEntryUrl)
        rootBlobUrl = builtRoot.blobUrl
        rootVerifiedUrls = builtRoot.verifiedUrls
        rootUnverifiedUrls = builtRoot.unverifiedUrls
        rootHasUninspectedCanonicalDep = builtRoot.hasUninspectedCanonicalDep
        importedRootBlob = true
        await importModule(rootBlobUrl)
        commitPendingRecoveries()
        const rootRecord = saveRecoveredVariant(canonicalEntryUrl, rootBlobUrl, rootVerifiedUrls, rootUnverifiedUrls, rootHasUninspectedCanonicalDep)
        return { url: rootBlobUrl, record: rootRecord }
      }
      catch (err) {
        if (err instanceof ReservationYieldError) {
          releasePendingRecoveries(new ReservationReleasedError(), true)
          throw err
        }

        if (!isRecoverableModuleLoadError(err)) {
          if (importedRootBlob) {
            const isSyntax = err instanceof SyntaxError || (typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'SyntaxError')
            let graphWasLinked = evaluatedTokens.size > 0 || !isSyntax
            if (!graphWasLinked && rootBlobUrl) {
              const linkState = await probeCanonicalModuleLinkState(rootBlobUrl, {
                importModule,
                createObjectURL,
                revokeObjectURL,
                origin: baseOrigin,
                requireSentinelMatch: true,
              })
              if (linkState === 'link-error')
                markRetryableLinkError(err)
              else
                graphWasLinked = true
            }
            if (graphWasLinked) {
              commitPendingRecoveries()
              markNonReplayableEvalError(err)
              recordTerminalModuleError(canonicalEntryUrl, err, baseOrigin, terminalErrors)
            }
          }
          releasePendingRecoveries(new ReservationReleasedError(), true)
          throw err
        }

        const failedCachedUrl = extractMatchingUrlFromError(err, usedRecoveredEntries.keys(), baseOrigin)
        if (failedCachedUrl) {
          const canonicalFailed = usedRecoveredEntries.get(failedCachedUrl)!
          removeRecoveredVariant(canonicalFailed, failedCachedUrl)
          knownPoisonedUrls.add(canonicalFailed)
          releasePendingRecoveries(new ReservationReleasedError(), true)
          continue
        }

        const failedSpecUrl = extractMatchingUrlFromError(
          err,
          new Set([...speculativeCanonicalUrls, ...canonicalSubtreeUrls]),
          baseOrigin,
        )
        if (failedSpecUrl && !knownPoisonedUrls.has(failedSpecUrl)) {
          knownPoisonedUrls.add(failedSpecUrl)
          releasePendingRecoveries(new ReservationReleasedError(), true)
          continue
        }

        if (isModuleFetchError(err)) {
          // Fallback for runtimes whose dynamic import error omits the failing specifier URL.
          let blobImportsWorking: boolean | null = null
          const checkBlobImportsWorking = async (): Promise<boolean> => {
            if (blobImportsWorking !== null)
              return blobImportsWorking
            const sanityUrl = createObjectURL(
              new Blob(['export const __valaxy_blob_probe_ok__ = 1;'], { type: 'text/javascript' }),
            )
            try {
              await importModule(sanityUrl)
              blobImportsWorking = true
            }
            catch {
              blobImportsWorking = false
            }
            finally {
              revokeObjectURL(sanityUrl)
            }
            return blobImportsWorking
          }

          let discoveredPoisoned = false
          for (const specUrl of speculativeCanonicalUrls) {
            if (knownPoisonedUrls.has(specUrl))
              continue
            const probeUrl = createObjectURL(
              new Blob([`import { __valaxy_link_probe_nonexistent__ } from ${JSON.stringify(specUrl)};`], { type: 'text/javascript' }),
            )
            let probeRevoked = false
            const revokeProbe = () => {
              if (!probeRevoked) {
                probeRevoked = true
                revokeObjectURL(probeUrl)
              }
            }
            try {
              await importModule(probeUrl)
            }
            catch (probeErr) {
              const probeMsg = probeErr instanceof Error ? probeErr.message : String(probeErr)
              if (isNonRecoverableModuleError(probeErr)) {
                if (!probeMsg.includes('__valaxy_link_probe_nonexistent__')) {
                  releasePendingRecoveries(new ReservationReleasedError(), true)
                  throw probeErr
                }
              }
              else if (isModuleFetchError(probeErr)) {
                if (!probeMsg.includes(probeUrl)) {
                  knownPoisonedUrls.add(specUrl)
                  discoveredPoisoned = true
                }
                else {
                  revokeProbe()
                  if (await checkBlobImportsWorking()) {
                    knownPoisonedUrls.add(specUrl)
                    discoveredPoisoned = true
                  }
                }
              }
            }
            finally {
              revokeProbe()
            }
          }
          if (discoveredPoisoned) {
            releasePendingRecoveries(new ReservationReleasedError(), true)
            continue
          }
        }

        if (rootBlobUrl && isRecoverableModuleLoadError(err)) {
          const blobLinkState = await probeCanonicalModuleLinkState(rootBlobUrl, {
            importModule,
            createObjectURL,
            revokeObjectURL,
            origin: baseOrigin,
          })
          if (blobLinkState === 'linked') {
            markNonReplayableEvalError(err)
            recordTerminalModuleError(canonicalEntryUrl, err, baseOrigin, terminalErrors)
            commitPendingRecoveries()
          }
        }
        releasePendingRecoveries(new ReservationReleasedError(), true)
        throw err
      }
      finally {
        for (const token of registeredEvalTokens)
          evalMarks.delete(token)
        registeredEvalTokens.length = 0
        for (const item of pendingRecoveries) {
          if (inFlightRecoveries.get(item.canonicalUrl) === item.promise)
            inFlightRecoveries.delete(item.canonicalUrl)
          inFlightMetaMap.delete(item.promise)
          if (depOwnerMap.get(item.canonicalUrl) === rootOwner)
            depOwnerMap.delete(item.canonicalUrl)
        }
        for (const blobUrl of createdBlobUrls)
          revokeObjectURL(blobUrl)
        createdBlobUrls.length = 0
      }
    }
  }

  const hasExactEntryImportMapScope = Boolean(
    importMapSnapshot?.hasUncertainScopes
    || importMapSnapshot?.scopes.some(scopeEntry => scopeEntry.prefix === canonicalEntryUrl),
  )
  let triedBustedEntry = knownPoisonedUrls.size > 0 || callerHasAnyIntegrity || hasExactEntryImportMapScope
  while (true) {
    if (terminalErrors.has(canonicalEntryUrl))
      throw terminalErrors.get(canonicalEntryUrl)

    const cachedEntryVariant = findCompatibleRecoveredVariant(canonicalEntryUrl)
    if (cachedEntryVariant) {
      try {
        return await importModule(cachedEntryVariant.resolvedUrl)
      }
      catch (cachedErr) {
        if (!isRecoverableModuleLoadError(cachedErr)) {
          recordTerminalModuleError(canonicalEntryUrl, cachedErr, baseOrigin, terminalErrors)
          throw cachedErr
        }
        removeRecoveredVariant(canonicalEntryUrl, cachedEntryVariant.resolvedUrl)
      }
    }

    const pendingEntryRecovery = inFlightRecoveries.get(canonicalEntryUrl)
    if (pendingEntryRecovery) {
      const pendingMeta = inFlightMetaMap.get(pendingEntryRecovery)
      const entryHashes = getRequiredPolicyHashes(entryIntegrityPolicy)
      if (pendingMeta && (pendingMeta.policySignature !== callerPolicySignature || (pendingMeta.entryUrl === canonicalEntryUrl && !areHashSetsEqual(pendingMeta.entryHashes, entryHashes)))) {
        await pendingEntryRecovery.catch(() => {})
        continue
      }
      let resolvedEntryUrl: string
      try {
        resolvedEntryUrl = await pendingEntryRecovery
      }
      catch (pendingErr) {
        if (pendingErr instanceof ReservationReleasedError)
          continue
        if (pendingMeta && pendingMeta.policySignature !== callerPolicySignature)
          continue
        throw pendingErr
      }
      const settledRecord = pendingMeta?.record
      if (!settledRecord || !isVariantCompatible(settledRecord))
        continue
      try {
        return await importModule(resolvedEntryUrl)
      }
      catch (importErr) {
        if (!isRecoverableModuleLoadError(importErr)) {
          recordTerminalModuleError(canonicalEntryUrl, importErr, baseOrigin, terminalErrors)
          throw importErr
        }
        removeRecoveredVariant(canonicalEntryUrl, resolvedEntryUrl)
        continue
      }
    }

    const rootOwner = Symbol(canonicalEntryUrl)
    const depOwnerMap = getDepOwnerMap(inFlightRecoveries)
    let resolveEntryDeferred!: (url: string) => void
    let rejectEntryDeferred!: (err: unknown) => void
    const entryDeferred = new Promise<string>((res, rej) => {
      resolveEntryDeferred = res
      rejectEntryDeferred = rej
    })
    entryDeferred.catch(() => {})
    const entryMeta: InFlightVariantMeta = {
      entryUrl: canonicalEntryUrl,
      entryHashes: getRequiredPolicyHashes(entryIntegrityPolicy),
      policySignature: callerPolicySignature,
    }
    inFlightRecoveries.set(canonicalEntryUrl, entryDeferred)
    inFlightMetaMap.set(entryDeferred, entryMeta)
    depOwnerMap.set(canonicalEntryUrl, rootOwner)

    let recoveredEntry: { url: string, record: RecoveredVariantRecord }
    try {
      let entryRetryError: unknown
      if (!triedBustedEntry) {
        triedBustedEntry = true
        const bustedEntryUrl = withRetryQuery(canonicalEntryUrl, attempt)
        try {
          await importModule(bustedEntryUrl)
          if (inFlightRecoveries.get(canonicalEntryUrl) === entryDeferred)
            inFlightRecoveries.delete(canonicalEntryUrl)
          inFlightMetaMap.delete(entryDeferred)
          if (depOwnerMap.get(canonicalEntryUrl) === rootOwner)
            depOwnerMap.delete(canonicalEntryUrl)
          const bustedVerifiedUrls = new Map([[canonicalEntryUrl, getRequiredPolicyHashes(entryIntegrityPolicy)]])
          entryMeta.record = saveRecoveredVariant(canonicalEntryUrl, bustedEntryUrl, bustedVerifiedUrls, new Set(), true)
          resolveEntryDeferred(bustedEntryUrl)
          return await importModule(bustedEntryUrl)
        }
        catch (err) {
          if (isRecoverableModuleLoadError(err) && !extractMatchingUrlFromError(err, [bustedEntryUrl], baseOrigin)) {
            const retryLinkState = await probeCanonicalModuleLinkState(bustedEntryUrl, {
              importModule,
              createObjectURL: deps?.createObjectURL,
              revokeObjectURL: deps?.revokeObjectURL,
              origin: baseOrigin,
            })
            if (retryLinkState !== 'unloadable') {
              if (retryLinkState === 'linked') {
                markNonReplayableEvalError(err)
                recordTerminalModuleError(canonicalEntryUrl, err, baseOrigin, terminalErrors)
              }
              throw err
            }
          }
          if (!isRecoverableModuleLoadError(err)) {
            const isSyntax = err instanceof SyntaxError || (typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'SyntaxError')
            let shouldRecordTerminal = !isSyntax
            if (isSyntax) {
              const linkState = await probeCanonicalModuleLinkState(bustedEntryUrl, {
                importModule,
                createObjectURL: deps?.createObjectURL,
                revokeObjectURL: deps?.revokeObjectURL,
                origin: baseOrigin,
                requireSentinelMatch: true,
              })
              if (linkState === 'link-error')
                markRetryableLinkError(err)
              else
                shouldRecordTerminal = true
            }
            if (shouldRecordTerminal) {
              markNonReplayableEvalError(err)
              recordTerminalModuleError(canonicalEntryUrl, err, baseOrigin, terminalErrors)
            }
            throw err
          }
          entryRetryError = err
        }
      }
      else {
        entryRetryError = new TypeError(`Failed to fetch dynamically imported module: ${canonicalEntryUrl}`)
      }

      recoveredEntry = await recoverAsBlobGraph(entryRetryError, rootOwner)
      entryMeta.record = recoveredEntry.record
    }
    catch (entryErr) {
      if (inFlightRecoveries.get(canonicalEntryUrl) === entryDeferred)
        inFlightRecoveries.delete(canonicalEntryUrl)
      inFlightMetaMap.delete(entryDeferred)
      if (depOwnerMap.get(canonicalEntryUrl) === rootOwner)
        depOwnerMap.delete(canonicalEntryUrl)
      rejectEntryDeferred(entryErr instanceof ReservationYieldError ? new ReservationReleasedError() : entryErr)
      if (entryErr instanceof ReservationYieldError) {
        await entryErr.blockingPromise.catch(() => {})
        continue
      }
      throw entryErr
    }

    if (inFlightRecoveries.get(canonicalEntryUrl) === entryDeferred)
      inFlightRecoveries.delete(canonicalEntryUrl)
    inFlightMetaMap.delete(entryDeferred)
    if (depOwnerMap.get(canonicalEntryUrl) === rootOwner)
      depOwnerMap.delete(canonicalEntryUrl)
    resolveEntryDeferred(recoveredEntry.url)
    return await importModule(recoveredEntry.url)
  }
}
