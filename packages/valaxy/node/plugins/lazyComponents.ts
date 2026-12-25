import type { Plugin } from 'vite'
import fs from 'node:fs'
import MagicString from 'magic-string'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from 'pathe'
import picomatch from 'picomatch'
import { toAtFS } from '../utils/resolve'

export const LAZY_COMPONENT_PREFIX = 'Lazy'
export const LAZY_COMPONENT_VIRTUAL_PREFIX = 'virtual:valaxy-lazy-component/'
const RESOLVED_VIRTUAL_PREFIX = `\0${LAZY_COMPONENT_VIRTUAL_PREFIX}`
const VIEWPORT_COMPONENT_NAME = 'ValaxyLazyViewport'

function toImportId(filePath: string): string {
  const normalized = normalize(filePath)
  return normalized.startsWith('/@fs/') ? normalized : toAtFS(normalized)
}

function resolveCanonicalPath(filePath: string): string {
  const normalized = normalize(filePath)
  const suffix: string[] = []
  let current = normalized
  let prev = ''
  while (current !== prev) {
    try {
      const real = normalize(fs.realpathSync(current))
      return suffix.length > 0 ? join(real, ...suffix.reverse()) : real
    }
    catch {
      prev = current
      suffix.push(basename(current))
      current = dirname(current)
    }
  }
  return normalized
}

/**
 * Convert a component filename stem to PascalCase matching `valaxy:components`.
 */
function toPascalCase(input: string): string {
  if (!input)
    return ''
  return input
    .split(/[^a-z0-9]+/i)
    .filter(Boolean)
    .map(segment => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join('')
}

function isViewportFilePath(filePath: string): boolean {
  const cleanId = normalize(filePath.split('?', 1)[0])
  if (!cleanId.endsWith('.vue'))
    return false
  const rawStem = basename(cleanId, '.vue')
  const stem = rawStem === 'index' ? basename(dirname(cleanId)) : rawStem
  return toPascalCase(stem) === VIEWPORT_COMPONENT_NAME
}

/**
 * Scan one or more component directories (ordered from lowest to highest priority,
 * e.g. core -> theme -> addons -> user) for `.vue` files eligible for `<Lazy* />` wrappers.
 * Follows `valaxy:components` precedence: later roots override earlier roots, and within
 * a single root sorted by normalized file path, the last match wins.
 * Skips hidden directories (e.g. `.exclude`), `covers/`, top-level `index.vue`, and `ValaxyLazyViewport` overrides.
 */
export function scanLazyComponents(componentDirs: string | string[]): Map<string, string> {
  const dirs = Array.isArray(componentDirs) ? componentDirs : [componentDirs]
  const result = new Map<string, string>()

  for (const rawRootDir of dirs) {
    const rootDir = normalize(resolve(rawRootDir))
    const collected: Array<{ componentName: string, fullPath: string }> = []

    const walk = (dir: string) => {
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      }
      catch {
        return
      }

      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (entry.name.startsWith('.'))
          continue

        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === 'covers')
            continue
          walk(fullPath)
          continue
        }

        if (!entry.isFile() || !entry.name.endsWith('.vue'))
          continue

        const rawStem = basename(entry.name, '.vue')
        if (rawStem === 'index' && normalize(dir) === rootDir)
          continue

        const stem = rawStem === 'index' ? basename(dir) : rawStem
        const componentName = toPascalCase(stem)
        if (!componentName || componentName === VIEWPORT_COMPONENT_NAME)
          continue
        collected.push({ componentName, fullPath: normalize(fullPath) })
      }
    }

    walk(rootDir)
    collected.sort((a, b) => a.fullPath.localeCompare(b.fullPath))
    for (const { componentName, fullPath } of collected) {
      result.delete(componentName)
      result.set(componentName, fullPath)
    }
  }

  return result
}

/**
 * Resolve `ValaxyLazyViewport` overrides following Valaxy's component override hierarchy
 * (highest priority root first, falling back to `fallbackPath`).
 */
export function resolveLazyViewportPath(componentDirs: string[], fallbackPath?: string): string {
  for (let i = componentDirs.length - 1; i >= 0; i -= 1) {
    const rootDir = normalize(resolve(componentDirs[i]))
    const matches: string[] = []
    const walk = (dir: string) => {
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      }
      catch {
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.'))
          continue
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === 'covers')
            continue
          walk(fullPath)
          continue
        }
        if (!entry.isFile() || !entry.name.endsWith('.vue'))
          continue
        const rawStem = basename(entry.name, '.vue')
        if (rawStem === 'index' && normalize(dir) === rootDir)
          continue
        if (isViewportFilePath(fullPath))
          matches.push(normalize(fullPath))
      }
    }
    walk(rootDir)
    if (matches.length > 0) {
      matches.sort((a, b) => a.localeCompare(b))
      return matches[matches.length - 1]
    }
  }
  if (fallbackPath)
    return normalize(resolve(fallbackPath))
  return componentDirs.length > 0
    ? normalize(resolve(join(componentDirs[0], `${VIEWPORT_COMPONENT_NAME}.vue`)))
    : `${VIEWPORT_COMPONENT_NAME}.vue`
}

/**
 * Generate the wrapper module for a `<LazyComponentName />` virtual import.
 * Keeps the dynamic `import(...)` as a literal `/@fs/...` path so Vite splits each component into its own chunk.
 */
export function createLazyComponentCode(
  targetName: string,
  targetFilePath: string,
  lazyViewportPath: string,
): string {
  const wrapperName = `${LAZY_COMPONENT_PREFIX}${targetName}`
  return [
    'import { defineComponent, h } from \'vue\'',
    `import ${VIEWPORT_COMPONENT_NAME} from ${JSON.stringify(toImportId(lazyViewportPath))}`,
    '',
    `const loadComponent = () => import(${JSON.stringify(toImportId(targetFilePath))})`,
    `loadComponent[Symbol.for('valaxy.lazy.loader')] = true`,
    'const loaderBaseUrl = typeof import.meta !== \'undefined\' ? import.meta.url : undefined',
    '',
    'export default defineComponent({',
    `  name: ${JSON.stringify(wrapperName)},`,
    '  inheritAttrs: false,',
    '  props: {',
    '    lazyMinHeight: { type: String, default: undefined },',
    '    lazyRootMargin: { type: String, default: undefined },',
    '    lazyEager: { type: Boolean, default: false },',
    '    lazyLabel: { type: String, default: undefined },',
    '    lazyInline: { type: Boolean, default: false },',
    '  },',
    '  setup(props, { attrs, slots }) {',
    `    return () => h(${VIEWPORT_COMPONENT_NAME}, {`,
    '      loader: loadComponent,',
    '      loaderBaseUrl,',
    `      componentName: ${JSON.stringify(targetName)},`,
    '      componentProps: attrs,',
    '      minHeight: props.lazyMinHeight,',
    '      rootMargin: props.lazyRootMargin,',
    '      eager: props.lazyEager,',
    '      label: props.lazyLabel,',
    '      inline: props.lazyInline,',
    '    }, slots)',
    '  },',
    '})',
    '',
  ].join('\n')
}

export interface StaleCustomComponentEntry {
  name: string
  from?: string
}

export interface ComponentsPluginApiLike {
  getComponentNameMap?: () => Record<string, { as?: string, from: string }>
  getComponentUsageMap?: () => Record<string, Set<string>>
  getComponentCustomMap?: () => Record<string, { as?: string, from: string }>
  removeCustomComponents?: (names: Array<string | StaleCustomComponentEntry>) => void
  addDeclarationPruner?: (pruner: (name: string, declaration: string, filepath: string) => boolean) => void
  matchesComponentGlob?: (filePath: string) => boolean
  resolveImportPath?: (importPath: string) => string | null
  stringifyDeclaration?: (filepath: string, info: { as?: string, from: string, name?: string }) => string | undefined
  isExcludedName?: (name: string) => boolean
  getComponentNameFromPath?: (filePath: string) => string
  getOptions?: () => {
    root?: string
    resolvedDirs?: string[]
    extensions?: string[]
    globs?: string[]
    globsExclude?: string[]
    excludeNames?: string | RegExp | Array<string | RegExp>
    importPathTransform?: (path: string) => string | void
  }
}

export interface LazyComponentsIntegration {
  resolver: {
    type: 'component'
    resolve: (name: string) => { from: string } | undefined
  }
  plugin: Plugin | Plugin[]
  bindComponentsPlugin: (pluginOrApi: ComponentsPluginApiLike | { api?: object }) => void
}

export interface LazyComponentsOptions {
  /** Fallback path to built-in `ValaxyLazyViewport.vue` (e.g. `resolve(options.clientRoot, 'components/ValaxyLazyViewport.vue')`). */
  lazyViewportPath?: string
}

function replaceOnceRequired(
  source: string,
  pattern: RegExp,
  replacement: string,
): string | null {
  const match = pattern.exec(source)
  if (!match)
    return null
  return `${source.slice(0, match.index)}${replacement.replace('$&', () => match[0]).replace(/\$(\d+)/g, (_, idx) => match[Number(idx)] ?? '')}${source.slice(match.index + match[0].length)}`
}

/**
 * Patch Vite's built-in preload helper (`\0vite/preload-helper.js`) so CSS preloads
 * never trust stale `seen[href]` entries, detect failed or disabled `<link>` nodes, bound
 * externally-owned pending waits, remove failed `<link>` nodes, and bust caches on retry across
 * component instances and SPA navigations.
 */
export function patchVitePreloadHelper(code: string): string {
  if (!code.includes('Unable to preload CSS for') || /\bconst\s+__getCssRetryTokens\s*=\s*\(\)\s*=>/.test(code))
    return code

  const exportPos = code.lastIndexOf('export const __vitePreload =')
  if (exportPos === -1)
    return code

  const beforeExport = code.slice(0, exportPos)
  const preloadOnceRe = /const preloadOnce\s*=\s*function(?:\s+preloadOnce)?\s*\(\s*seen\s*,\s*href\s*,\s*preload\s*\)\s*\{/g
  let preloadOnceMatch: RegExpExecArray | null = null
  let nextMatch = preloadOnceRe.exec(beforeExport)
  while (nextMatch) {
    preloadOnceMatch = nextMatch
    nextMatch = preloadOnceRe.exec(beforeExport)
  }
  if (!preloadOnceMatch)
    return code

  const prefix = code.slice(0, preloadOnceMatch.index)
  if (!/\bseen\b/.test(prefix) || !prefix.includes('isCssPreloadUrl'))
    return code

  const helperInit = [
    'const __getSharedCssInFlight = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyInFlightStylesheets__ instanceof Map)) scope.__valaxyLazyInFlightStylesheets__ = new Map();',
    '  return scope.__valaxyLazyInFlightStylesheets__;',
    '};',
    'const __getCssInFlightMeta = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyInFlightStylesheetMeta__ instanceof WeakMap)) scope.__valaxyLazyInFlightStylesheetMeta__ = new WeakMap();',
    '  return scope.__valaxyLazyInFlightStylesheetMeta__;',
    '};',
    'const __getModuleCssDepsMap = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyModuleCssDeps__ instanceof WeakMap)) scope.__valaxyLazyModuleCssDeps__ = new WeakMap();',
    '  return scope.__valaxyLazyModuleCssDeps__;',
    '};',
    'const __getErrorCssDepsMap = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyErrorCssDeps__ instanceof WeakMap)) scope.__valaxyLazyErrorCssDeps__ = new WeakMap();',
    '  return scope.__valaxyLazyErrorCssDeps__;',
    '};',
    'const __attachCssDeps = (map, target, urls) => {',
    '  if (!target || (typeof target !== "object" && typeof target !== "function") || !urls || urls.length === 0) return;',
    '  let set = map.get(target);',
    '  if (!(set instanceof Set)) { set = new Set(); map.set(target, set); }',
    '  for (const url of urls) set.add(url);',
    '};',
    'const __getFailedCssLinks = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyFailedCssLinks__ instanceof WeakSet)) scope.__valaxyLazyFailedCssLinks__ = new WeakSet();',
    '  return scope.__valaxyLazyFailedCssLinks__;',
    '};',
    'const __getManagedCssLinks = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyManagedCssLinks__ instanceof WeakSet)) scope.__valaxyLazyManagedCssLinks__ = new WeakSet();',
    '  return scope.__valaxyLazyManagedCssLinks__;',
    '};',
    'const __getCssLinkAttrsByDoc = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyCssLinkAttrsByDoc__ instanceof WeakMap)) scope.__valaxyLazyCssLinkAttrsByDoc__ = new WeakMap();',
    '  return scope.__valaxyLazyCssLinkAttrsByDoc__;',
    '};',
    'const __getCssPreloadErrors = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyCssPreloadErrors__ instanceof WeakSet)) scope.__valaxyLazyCssPreloadErrors__ = new WeakSet();',
    '  return scope.__valaxyLazyCssPreloadErrors__;',
    '};',
    'const __markCssPreloadError = (err) => {',
    '  if (err && typeof err === "object") __getCssPreloadErrors().add(err);',
    '  return err;',
    '};',
    'const __getCssLinkAttrsMap = () => {',
    '  const doc = typeof document !== "undefined" ? document : null;',
    '  if (!doc || typeof doc !== "object") return null;',
    '  const byDoc = __getCssLinkAttrsByDoc();',
    '  let map = byDoc.get(doc);',
    '  if (!(map instanceof Map)) { map = new Map(); byDoc.set(doc, map); }',
    '  return map;',
    '};',
    'const __readCssLinkAttr = (link, attrName, propName) => {',
    '  const attrVal = typeof link.getAttribute === "function" ? link.getAttribute(attrName) : null;',
    '  if (typeof attrVal === "string" && attrVal.length > 0) return attrVal;',
    '  const propVal = propName ? link[propName] : void 0;',
    '  return typeof propVal === "string" && propVal.length > 0 ? propVal : "";',
    '};',
    'const __readCssLinkBlocking = (link) => {',
    '  const attrVal = typeof link.getAttribute === "function" ? link.getAttribute("blocking") : null;',
    '  if (typeof attrVal === "string" && attrVal.length > 0) return attrVal;',
    '  if (typeof link.blocking === "string" && link.blocking.length > 0) return link.blocking;',
    '  if (link.blocking && typeof link.blocking.value === "string" && link.blocking.value.length > 0) return link.blocking.value;',
    '  return "";',
    '};',
    'const __extractCssLinkAttrs = (link) => {',
    '  const attrCO = typeof link.getAttribute === "function" ? link.getAttribute("crossorigin") : null;',
    '  const hasAttrCO = typeof link.hasAttribute === "function" ? link.hasAttribute("crossorigin") : false;',
    '  const propCO = typeof link.crossOrigin === "string" ? link.crossOrigin : null;',
    '  const hasCrossOrigin = hasAttrCO || attrCO !== null || propCO !== null;',
    '  const crossOrigin = attrCO !== null ? attrCO : (hasCrossOrigin ? (propCO ?? "") : null);',
    '  return {',
    '    integrity: __readCssLinkAttr(link, "integrity", "integrity"),',
    '    hasCrossOrigin,',
    '    crossOrigin,',
    '    referrerPolicy: __readCssLinkAttr(link, "referrerpolicy", "referrerPolicy"),',
    '    fetchPriority: __readCssLinkAttr(link, "fetchpriority", "fetchPriority"),',
    '    media: __readCssLinkAttr(link, "media", "media"),',
    '    title: __readCssLinkAttr(link, "title", "title"),',
    '    blocking: __readCssLinkBlocking(link),',
    '    nonce: __readCssLinkAttr(link, "nonce", "nonce"),',
    '  };',
    '};',
    'const __normalizeCssIntegrity = (integrity) => {',
    '  return [...new Set(String(integrity || "").trim().split(/\\s+/).filter(Boolean))].sort().join(" ");',
    '};',
    'const __normalizeCssCorsMode = (attrs) => {',
    '  if (!attrs || !attrs.hasCrossOrigin) return "none";',
    '  return String(attrs.crossOrigin ?? "").trim().toLowerCase() === "use-credentials" ? "use-credentials" : "anonymous";',
    '};',
    'const __isCssLinkCompatible = (link, requiredAttrs) => {',
    '  if (!requiredAttrs) return true;',
    '  if (!link) return false;',
    '  const candidate = __extractCssLinkAttrs(link);',
    '  const requiredIntegrity = __normalizeCssIntegrity(requiredAttrs.integrity);',
    '  if (requiredIntegrity && __normalizeCssIntegrity(candidate.integrity) !== requiredIntegrity) return false;',
    '  if (__normalizeCssCorsMode(candidate) !== __normalizeCssCorsMode(requiredAttrs)) return false;',
    '  if (candidate.referrerPolicy.trim().toLowerCase() !== requiredAttrs.referrerPolicy.trim().toLowerCase()) return false;',
    '  return true;',
    '};',
    'const __rememberCssLinkAttrs = (link, canonicalHrefArg, fromFailed = false) => {',
    '  if (!link || __getManagedCssLinks().has(link)) return;',
    '  const rawHref = canonicalHrefArg || link.href || link.getAttribute?.("href") || "";',
    '  if (!rawHref) return;',
    '  const canonicalHref = __stripLazyRetry(rawHref);',
    '  const map = __getCssLinkAttrsMap();',
    '  if (!map) return;',
    '  const next = __extractCssLinkAttrs(link);',
    '  next.fromFailed = Boolean(fromFailed || __getFailedCssLinks().has(link));',
    '  const prev = map.get(canonicalHref);',
    '  const prevRank = prev ? (__normalizeCssIntegrity(prev.integrity) ? 2 : 0) + (prev.fromFailed ? 1 : 0) : -1;',
    '  const nextRank = (__normalizeCssIntegrity(next.integrity) ? 2 : 0) + (next.fromFailed ? 1 : 0);',
    '  if (prev && prevRank > nextRank) return;',
    '  map.set(canonicalHref, next);',
    '};',
    'const __applyCssLinkAttrs = (link, canonicalHref) => {',
    '  const map = __getCssLinkAttrsMap();',
    '  const attrs = map ? map.get(canonicalHref) : void 0;',
    '  if (!attrs) return;',
    '  if (attrs.integrity) {',
    '    link.setAttribute?.("integrity", attrs.integrity);',
    '    try { link.integrity = attrs.integrity; } catch {}',
    '  }',
    '  if (attrs.hasCrossOrigin) {',
    '    const coVal = attrs.crossOrigin ?? "";',
    '    link.setAttribute?.("crossorigin", coVal);',
    '    try { link.crossOrigin = coVal; } catch {}',
    '  } else {',
    '    if (typeof link.removeAttribute === "function") link.removeAttribute("crossorigin");',
    '    else if (link.attrs && typeof link.attrs === "object") delete link.attrs.crossorigin;',
    '    try { link.crossOrigin = null; } catch {}',
    '  }',
    '  if (attrs.referrerPolicy) {',
    '    link.setAttribute?.("referrerpolicy", attrs.referrerPolicy);',
    '    try { link.referrerPolicy = attrs.referrerPolicy; } catch {}',
    '  }',
    '  if (attrs.fetchPriority) {',
    '    link.setAttribute?.("fetchpriority", attrs.fetchPriority);',
    '    try { link.fetchPriority = attrs.fetchPriority; } catch {}',
    '  }',
    '  if (attrs.media) {',
    '    link.setAttribute?.("media", attrs.media);',
    '    try { link.media = attrs.media; } catch {}',
    '  }',
    '  if (attrs.title) {',
    '    link.setAttribute?.("title", attrs.title);',
    '    try { link.title = attrs.title; } catch {}',
    '  }',
    '  if (attrs.blocking) {',
    '    link.setAttribute?.("blocking", attrs.blocking);',
    '    try { link.blocking = attrs.blocking; } catch {}',
    '  }',
    '  if (attrs.nonce) {',
    '    link.setAttribute?.("nonce", attrs.nonce);',
    '    try { link.nonce = attrs.nonce; } catch {}',
    '  }',
    '};',
    'const __getBootUnloadedCssLinks = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyBootUnloadedCssLinks__ instanceof Set)) scope.__valaxyLazyBootUnloadedCssLinks__ = new Set();',
    '  return scope.__valaxyLazyBootUnloadedCssLinks__;',
    '};',
    'const __getPendingBootCssWaiters = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyPendingBootCssWaiters__ instanceof Map)) scope.__valaxyLazyPendingBootCssWaiters__ = new Map();',
    '  return scope.__valaxyLazyPendingBootCssWaiters__;',
    '};',
    'const __isMediaApplicable = (link) => {',
    '  const media = (typeof link.media === "string" ? link.media : link.getAttribute?.("media") || "").trim();',
    '  if (!media || /^all$/i.test(media)) return true;',
    '  if (/^print$/i.test(media)) return false;',
    '  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {',
    '    try { return Boolean(window.matchMedia(media).matches); } catch { return false; }',
    '  }',
    '  return /^screen$/i.test(media);',
    '};',
    'const __isStylesheetRel = (rel) => typeof rel === "string" && rel.trim().toLowerCase().split(/\\s+/).includes("stylesheet");',
    'const __isUsableStylesheetLink = (link) => Boolean(link && __isStylesheetRel(link.getAttribute?.("rel") ?? link.rel) && !link.disabled && !link.hasAttribute?.("disabled") && !link.sheet?.disabled && __isMediaApplicable(link));',
    'const __isStylesheetLinkLoaded = (link) => Boolean(__isUsableStylesheetLink(link) && link.sheet && !link.sheet.disabled);',
    'const __markBootCssLinksSettled = () => {',
    '  const bootUnloaded = __getBootUnloadedCssLinks();',
    '  const bootWaiters = __getPendingBootCssWaiters();',
    '  const failed = __getFailedCssLinks();',
    '  for (const l of Array.from(bootUnloaded)) {',
    '    bootUnloaded.delete(l);',
    '    if (!__isStylesheetLinkLoaded(l)) {',
    '      failed.add(l);',
    '      const cbs = bootWaiters.get(l);',
    '      if (cbs) {',
    '        bootWaiters.delete(l);',
    '        for (const cb of Array.from(cbs)) cb();',
    '      }',
    '    }',
    '  }',
    '};',
    'const __ensureCssLinkTracking = () => {',
    '  const scope = globalThis;',
    '  const doc = typeof document !== "undefined" ? document : null;',
    '  if ("__valaxyLazyCssTrackingDoc__" in scope && scope.__valaxyLazyCssTrackingDoc__ === doc) {',
    '    if (doc && doc.readyState === "complete") __markBootCssLinksSettled();',
    '    return;',
    '  }',
    '  if (typeof scope.__valaxyLazyCssTrackingCleanup__ === "function") {',
    '    try { scope.__valaxyLazyCssTrackingCleanup__(); } catch {}',
    '  }',
    '  scope.__valaxyLazyCssTrackingDoc__ = doc;',
    '  const bootUnloaded = new Set();',
    '  scope.__valaxyLazyBootUnloadedCssLinks__ = bootUnloaded;',
    '  const bootWaiters = new Map();',
    '  scope.__valaxyLazyPendingBootCssWaiters__ = bootWaiters;',
    '  const failed = __getFailedCssLinks();',
    '  const cleanups = [];',
    '  if (doc) {',
    '    if (typeof doc.getElementsByTagName === "function") {',
    '      const initialLinks = doc.getElementsByTagName("link");',
    '      for (let i = 0; i < initialLinks.length; i++) {',
    '        const l = initialLinks[i];',
    '        if (__isUsableStylesheetLink(l)) {',
    '          const __isBootFailed = failed.has(l);',
    '          __rememberCssLinkAttrs(l, void 0, __isBootFailed);',
    '          if (!__isStylesheetLinkLoaded(l) && !__isBootFailed) bootUnloaded.add(l);',
    '        }',
    '      }',
    '    }',
    '    if (typeof doc.addEventListener === "function") {',
    '      const onCaptureError = (e) => {',
    '        const t = e && e.target;',
    '        if (t && (t.tagName === "LINK" || t.tagName === void 0) && __isStylesheetRel(t.getAttribute?.("rel") ?? t.rel)) {',
    '          failed.add(t);',
    '          __rememberCssLinkAttrs(t, void 0, true);',
    '        }',
    '      };',
    '      const onCaptureLoad = (e) => {',
    '        const t = e && e.target;',
    '        if (t && (t.tagName === "LINK" || t.tagName === void 0) && __isStylesheetRel(t.getAttribute?.("rel") ?? t.rel)) {',
    '          __rememberCssLinkAttrs(t);',
    '          __observeLinkRetryToken(t);',
    '          bootUnloaded.delete(t);',
    '          bootWaiters.delete(t);',
    '          failed.delete(t);',
    '        }',
    '      };',
    '      doc.addEventListener("error", onCaptureError, true);',
    '      doc.addEventListener("load", onCaptureLoad, true);',
    '      cleanups.push(() => {',
    '        doc.removeEventListener?.("error", onCaptureError, true);',
    '        doc.removeEventListener?.("load", onCaptureLoad, true);',
    '      });',
    '    }',
    '    if (doc.readyState === "complete") {',
    '      __markBootCssLinksSettled();',
    '    } else if (typeof window !== "undefined" && typeof window.addEventListener === "function") {',
    '      window.addEventListener("load", __markBootCssLinksSettled, { once: true });',
    '      cleanups.push(() => { window.removeEventListener?.("load", __markBootCssLinksSettled); });',
    '    }',
    '  }',
    '  scope.__valaxyLazyCssTrackingCleanup__ = () => { for (const fn of cleanups) fn(); };',
    '};',
    'globalThis.__valaxyLazyEnsureCssLinkTracking__ = __ensureCssLinkTracking;',
    'const __getCssRetryTokens = () => {',
    '  const scope = globalThis;',
    '  if (!(scope.__valaxyLazyCssRetryTokens__ instanceof Map)) scope.__valaxyLazyCssRetryTokens__ = new Map();',
    '  return scope.__valaxyLazyCssRetryTokens__;',
    '};',
    'const __getHrefRetryAttempt = (href) => {',
    '  const m = typeof href === "string" ? href.match(/[?&]lazy-retry=(\\d+)/) : null;',
    '  return m ? Number(m[1]) : 0;',
    '};',
    'const __stripLazyRetry = (href) => {',
    '  try {',
    '    const u = new URL(href);',
    '    if (!u.search) return u.href;',
    '    const rawParts = u.search.slice(1).split("&");',
    '    const kept = rawParts.filter((p) => !/^lazy-retry(?:=|$)/.test(p));',
    '    if (kept.length === rawParts.length) return u.href;',
    '    const nextSearch = kept.length > 0 ? "?" + kept.join("&") : "";',
    '    const qIdx = u.href.indexOf("?");',
    '    const pfx = qIdx === -1 ? u.href : u.href.slice(0, qIdx);',
    '    return pfx + nextSearch + u.hash;',
    '  } catch { return href; }',
    '};',
    'const __withLazyRetry = (href, count) => {',
    '  if (!count) return href;',
    '  try {',
    '    const u = new URL(href);',
    '    const parts = u.search ? u.search.slice(1).split("&").filter((p) => !/^lazy-retry(?:=|$)/.test(p)) : [];',
    '    parts.push("lazy-retry=" + String(count));',
    '    const baseEnd = u.href.search(/[?#]/);',
    '    const pfx = baseEnd === -1 ? u.href : u.href.slice(0, baseEnd);',
    '    return pfx + "?" + parts.join("&") + u.hash;',
    '  } catch { return href; }',
    '};',
    'const __observeCssRetryToken = (canonicalHref, observedRetry = 0) => {',
    '  const tokens = __getCssRetryTokens();',
    '  const prev = tokens.get(canonicalHref);',
    '  const next = prev === undefined ? Math.max(0, observedRetry) : Math.max(prev, observedRetry);',
    '  tokens.set(canonicalHref, next);',
    '  return next;',
    '};',
    'const __observeLinkRetryToken = (link) => {',
    '  if (!link) return;',
    '  const href = link.href || link.getAttribute?.("href") || "";',
    '  if (!href) return;',
    '  const retry = __getHrefRetryAttempt(href);',
    '  if (retry <= 0) return;',
    '  try {',
    '    const u = new URL(href);',
    '    if (!__isStylesheetRel(link.getAttribute?.("rel") ?? link.rel) && !isCssPreloadUrl(u)) return;',
    '    __observeCssRetryToken(__stripLazyRetry(u.href), retry);',
    '  } catch {}',
    '};',
    'const __syncInFlightCssRetryTokens = () => {',
    '  const inFlight = __getSharedCssInFlight();',
    '  const metaMap = __getCssInFlightMeta();',
    '  for (const p of inFlight.values()) {',
    '    const m = metaMap.get(p);',
    '    if (m && m.link) __observeLinkRetryToken(m.link);',
    '  }',
    '};',
    'const __nextCssHref = (href) => {',
    '  __syncInFlightCssRetryTokens();',
    '  const canonicalHref = __stripLazyRetry(href);',
    '  const tokens = __getCssRetryTokens();',
    '  const observed = __getHrefRetryAttempt(href);',
    '  if (!tokens.has(canonicalHref)) {',
    '    tokens.set(canonicalHref, observed);',
    '    return observed ? __withLazyRetry(canonicalHref, observed) : href;',
    '  }',
    '  const next = Math.max(tokens.get(canonicalHref) || 0, observed) + 1;',
    '  tokens.set(canonicalHref, next);',
    '  return __withLazyRetry(canonicalHref, next);',
    '};',
    'const __isLinkConnected = (link) => {',
    '  if (!link || typeof document === "undefined" || typeof document.getElementsByTagName !== "function") return false;',
    '  const __links = document.getElementsByTagName("link");',
    '  for (let i = __links.length - 1; i >= 0; i--) { if (__links[i] === link) return true; }',
    '  return false;',
    '};',
    'const __isLinkActiveForHref = (link, canonicalHref) => Boolean(__isUsableStylesheetLink(link) && __stripLazyRetry(link.href) === canonicalHref && __isLinkConnected(link) && __isCssLinkCompatible(link, __getCssLinkAttrsMap()?.get(canonicalHref)));',
    'const __createFreshCssLink = (dep) => {',
    '  const link = document.createElement("link");',
    '  link.rel = "stylesheet";',
    '  link.crossOrigin = "";',
    '  __applyCssLinkAttrs(link, __stripLazyRetry(dep.href));',
    '  if (!link.getAttribute?.("nonce") && !link.nonce) {',
    '    const cspMeta = document.querySelector?.("meta[property=csp-nonce]");',
    '    const nonce = cspMeta?.nonce || cspMeta?.getAttribute?.("nonce");',
    '    if (nonce) link.setAttribute("nonce", nonce);',
    '  }',
    '  __getManagedCssLinks().add(link);',
    '  link.href = __nextCssHref(dep.href);',
    '  document.head.appendChild(link);',
    '  return link;',
    '};',
    'const __awaitCssLink = (dep, initialLink, initialIsExternal = false) => {',
    '  const canonicalHref = __stripLazyRetry(dep.href);',
    '  let activeLink = initialLink;',
    '  let settled = false;',
    '  let cleanupActive = () => {};',
    '  let resolveOuter = () => {};',
    '  let rejectOuter = () => {};',
    '  let recheckCount = 0;',
    '  const meta = { get link() { return activeLink; }, canonicalHref, recheck: () => {} };',
    '  const settleOk = (val) => {',
    '    if (settled) return;',
    '    settled = true;',
    '    cleanupActive();',
    '    resolveOuter(val);',
    '  };',
    '  const settleErr = (err) => {',
    '    if (settled) return;',
    '    settled = true;',
    '    cleanupActive();',
    '    rejectOuter(err);',
    '  };',
    '  const attach = (link, isExternal = false) => {',
    '    cleanupActive();',
    '    activeLink = link;',
    '    const __failed = __getFailedCssLinks();',
    '    __rememberCssLinkAttrs(link, canonicalHref);',
    '    __observeLinkRetryToken(link);',
    '    if (__isStylesheetLinkLoaded(link) && !__failed.has(link) && __isLinkActiveForHref(link, canonicalHref)) {',
    '      settleOk(void 0);',
    '      return;',
    '    }',
    '    let removeBootWaiter = () => {};',
    '    let externalTimer = null;',
    '    let observer = null;',
    '    const cleanupThis = () => {',
    '      link.removeEventListener("load", handleSettle);',
    '      link.removeEventListener("error", handleSettle);',
    '      removeBootWaiter();',
    '      if (externalTimer !== null) {',
    '        clearTimeout(externalTimer);',
    '        externalTimer = null;',
    '      }',
    '      observer?.disconnect?.();',
    '      observer = null;',
    '    };',
    '    cleanupActive = cleanupThis;',
    '    const failActive = () => {',
    '      if (!__isLinkActiveForHref(link, canonicalHref)) {',
    '        __observeLinkRetryToken(link);',
    '        recheck(null);',
    '        return;',
    '      }',
    '      __rememberCssLinkAttrs(link, canonicalHref, true);',
    '      __failed.add(link);',
    '      __observeCssRetryToken(canonicalHref, __getHrefRetryAttempt(link.href));',
    '      if (typeof link.remove === "function") link.remove();',
    '      else link.parentNode?.removeChild?.(link);',
    '      settleErr(__markCssPreloadError(new Error("Unable to preload CSS for " + dep)));',
    '    };',
    '    const handleSettle = (e) => {',
    '      if (!__isLinkActiveForHref(link, canonicalHref)) {',
    '        __observeLinkRetryToken(link);',
    '        recheck(null);',
    '        return;',
    '      }',
    '      if (e && e.type === "error") {',
    '        failActive();',
    '      } else {',
    '        __observeLinkRetryToken(link);',
    '        __failed.delete(link);',
    '        settleOk(e);',
    '      }',
    '    };',
    '    link.addEventListener("load", handleSettle);',
    '    link.addEventListener("error", handleSettle);',
    '    if (__getBootUnloadedCssLinks().has(link)) {',
    '      const bootWaiters = __getPendingBootCssWaiters();',
    '      let cbs = bootWaiters.get(link);',
    '      if (!cbs) { cbs = new Set(); bootWaiters.set(link, cbs); }',
    '      cbs.add(failActive);',
    '      removeBootWaiter = () => {',
    '        const s = bootWaiters.get(link);',
    '        if (s) { s.delete(failActive); if (s.size === 0) bootWaiters.delete(link); }',
    '      };',
    '      if (typeof document !== "undefined" && document.readyState === "complete" && !__isStylesheetLinkLoaded(link)) {',
    '        __getBootUnloadedCssLinks().delete(link);',
    '        failActive();',
    '        return;',
    '      }',
    '    }',
    '    if (!settled) {',
    '      const __timeoutMs = isExternal',
    '        ? (typeof globalThis.__valaxyLazyExternalCssTimeoutMs__ === "number" ? globalThis.__valaxyLazyExternalCssTimeoutMs__ : 15000)',
    '        : (typeof globalThis.__valaxyLazyCssTimeoutMs__ === "number" ? globalThis.__valaxyLazyCssTimeoutMs__ : 30000);',
    '      externalTimer = setTimeout(() => {',
    '        externalTimer = null;',
    '        if (settled) return;',
    '        if (!__isLinkActiveForHref(link, canonicalHref)) {',
    '          __observeLinkRetryToken(link);',
    '          recheck(null);',
    '        } else if (__isStylesheetLinkLoaded(link) && !__failed.has(link)) {',
    '          __observeLinkRetryToken(link);',
    '          __failed.delete(link);',
    '          settleOk(void 0);',
    '        } else {',
    '          failActive();',
    '        }',
    '      }, __timeoutMs);',
    '    }',
    '    if (typeof MutationObserver === "function") {',
    '      const observeTarget = (typeof document !== "undefined" ? (document.documentElement || document.head) : null) || link.parentNode;',
    '      if (observeTarget) {',
    '        try {',
    '          observer = new MutationObserver(() => {',
    '            if (!settled) {',
    '              __observeLinkRetryToken(link);',
    '              if (!__isLinkActiveForHref(link, canonicalHref)) recheck(null);',
    '            }',
    '          });',
    '          observer.observe(observeTarget, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "rel", "disabled", "media"] });',
    '        } catch { observer = null; }',
    '      }',
    '    }',
    '  };',
    '  const recheck = (replacementPromise) => {',
    '    if (settled) return;',
    '    __observeLinkRetryToken(activeLink);',
    '    cleanupActive();',
    '    if (replacementPromise) {',
    '      replacementPromise.then(settleOk, settleErr);',
    '      return;',
    '    }',
    '    __ensureCssLinkTracking();',
    '    const links = typeof document !== "undefined" && typeof document.getElementsByTagName === "function" ? document.getElementsByTagName("link") : [];',
    '    const failed = __getFailedCssLinks();',
    '    const attrsMap = __getCssLinkAttrsMap();',
    '    for (let i = links.length - 1; i >= 0; i--) {',
    '      const l = links[i];',
    '      if (!__isUsableStylesheetLink(l) || __stripLazyRetry(l.href) !== canonicalHref) continue;',
    '      __rememberCssLinkAttrs(l, canonicalHref, failed.has(l));',
    '    }',
    '    const requiredAttrs = attrsMap ? attrsMap.get(canonicalHref) : void 0;',
    '    let loadedMatch = null;',
    '    let pendingMatch = null;',
    '    const failedMatches = [];',
    '    for (let i = links.length - 1; i >= 0; i--) {',
    '      const l = links[i];',
    '      if (!__isUsableStylesheetLink(l) || __stripLazyRetry(l.href) !== canonicalHref) continue;',
    '      const __lRetry = __getHrefRetryAttempt(l.href);',
    '      if (__lRetry > 0) __observeCssRetryToken(canonicalHref, __lRetry);',
    '      if (failed.has(l)) {',
    '        failedMatches.push(l);',
    '        continue;',
    '      }',
    '      if (!__isCssLinkCompatible(l, requiredAttrs)) continue;',
    '      if (__isStylesheetLinkLoaded(l)) {',
    '        if (!loadedMatch) loadedMatch = l;',
    '      } else if (!pendingMatch) {',
    '        pendingMatch = l;',
    '      }',
    '    }',
    '    if (failedMatches.length > 0) {',
    '      let maxRetry = 0;',
    '      for (const fl of failedMatches) {',
    '        __rememberCssLinkAttrs(fl, canonicalHref, true);',
    '        maxRetry = Math.max(maxRetry, __getHrefRetryAttempt(fl.href));',
    '        if (typeof fl.remove === "function") fl.remove();',
    '        else fl.parentNode?.removeChild?.(fl);',
    '      }',
    '      __observeCssRetryToken(canonicalHref, maxRetry);',
    '    }',
    '    if (loadedMatch) {',
    '      settleOk(void 0);',
    '      return;',
    '    }',
    '    if (pendingMatch) {',
    '      attach(pendingMatch, true);',
    '      return;',
    '    }',
    '    if (recheckCount >= 4) {',
    '      settleErr(__markCssPreloadError(new Error("Unable to preload CSS for " + dep)));',
    '      return;',
    '    }',
    '    recheckCount += 1;',
    '    const freshLink = __createFreshCssLink(dep);',
    '    if (!__isLinkConnected(freshLink)) {',
    '      settleErr(__markCssPreloadError(new Error("Unable to preload CSS for " + dep)));',
    '      return;',
    '    }',
    '    attach(freshLink, false);',
    '  };',
    '  meta.recheck = recheck;',
    '  const promise = new Promise((res, rej) => {',
    '    resolveOuter = res;',
    '    rejectOuter = rej;',
    '    attach(initialLink, initialIsExternal);',
    '  });',
    '  __getCssInFlightMeta().set(promise, meta);',
    '  return promise;',
    '};',
    '__ensureCssLinkTracking();',
  ].join('\n')

  let tail: string | null = `${helperInit}\n${code.slice(preloadOnceMatch.index)}`
  const steps: Array<[RegExp, string]> = [
    [
      /if\s*\(href in seen\)\s*return seen\[href\];/,
      [
        'let __isCss = false;',
        'try { __isCss = isCssPreloadUrl(new URL(href)); } catch {}',
        'const __canonicalHref = __isCss ? __stripLazyRetry(href) : href;',
        'if (__isCss && globalThis.__valaxyLazyCssDepCollector__ instanceof Set) globalThis.__valaxyLazyCssDepCollector__.add(__canonicalHref);',
        'const __sharedCssInFlight = __isCss ? __getSharedCssInFlight() : null;',
        'let __staleMeta = null;',
        'if (__isCss) {',
        '  __ensureCssLinkTracking();',
        '  __syncInFlightCssRetryTokens();',
        '}',
        'if (__sharedCssInFlight && __sharedCssInFlight.has(__canonicalHref)) {',
        '  const __inFlightPromise = __sharedCssInFlight.get(__canonicalHref);',
        '  const __meta = __getCssInFlightMeta().get(__inFlightPromise);',
        '  if (__meta && __meta.link) __observeLinkRetryToken(__meta.link);',
        '  if (!__meta || (__isLinkActiveForHref(__meta.link, __canonicalHref) && !__getFailedCssLinks().has(__meta.link))) return __inFlightPromise;',
        '  __sharedCssInFlight.delete(__canonicalHref);',
        '  __staleMeta = __meta;',
        '}',
        'if (!__isCss && href in seen) return seen[href];',
      ].join('\n'),
    ],
    [
      /if\s*\(!promise\)\s*\{\s*seen\[href\]\s*=\s*(?:void 0|undefined);\s*return;\s*\}/,
      'if (!promise) { if (!__isCss) seen[href] = void 0; if (__staleMeta) __staleMeta.recheck(null); return; }',
    ],
    [
      /\(\)\s*=>\s*\{\s*seen\[href\]\s*=\s*(?:void 0|undefined);\s*\}/,
      [
        '() => {',
        '  if (!__isCss) seen[href] = void 0;',
        '  else delete seen[href];',
        '  if (__sharedCssInFlight && __sharedCssInFlight.get(__canonicalHref) === preloadPromise) __sharedCssInFlight.delete(__canonicalHref);',
        '}',
      ].join('\n'),
    ],
    [
      /(?:seen\[href\]\s*=\s*(?:void 0|undefined)|delete seen\[href\]);(?=\s*throw\b)/,
      'delete seen[href]; if (__sharedCssInFlight && __sharedCssInFlight.get(__canonicalHref) === preloadPromise) __sharedCssInFlight.delete(__canonicalHref);',
    ],
    [
      /seen\[href\]\s*=\s*preloadPromise;/,
      [
        'if (!__isCss) seen[href] = preloadPromise;',
        'if (__sharedCssInFlight) {',
        '  const __cssMeta = __getCssInFlightMeta().get(promise);',
        '  if (__cssMeta) __getCssInFlightMeta().set(preloadPromise, __cssMeta);',
        '  __sharedCssInFlight.set(__canonicalHref, preloadPromise);',
        '}',
        'if (__staleMeta) __staleMeta.recheck(preloadPromise);',
      ].join('\n'),
    ],
    [
      /let promise\s*=\s*Promise\.resolve\(\);/,
      'let promise = Promise.resolve();\nconst __preloadCssDeps = [];',
    ],
    [
      /const isCss\s*=\s*isCssPreloadUrl\(dep\);/,
      'const isCss = isCssPreloadUrl(dep);\nif (isCss) __preloadCssDeps.push(__stripLazyRetry(dep.href));',
    ],
    [
      /styles:\s*(?:\/\*\s*@__PURE__\s*\*\/\s*)?new Set\(\)/,
      '$&, pendingStyles: new Map(), failedStyles: new Map()',
    ],
    [
      /(failedStyles:\s*new Map\(\)\s*\};?\s*)(const links\s*=\s*document\.getElementsByTagName\(["']link["']\);)/,
      '$1__ensureCssLinkTracking();\n$2\nconst __attrsMap = __getCssLinkAttrsMap();\nfor (let __pi = links.length - 1; __pi >= 0; __pi--) {\n  const __pl = links[__pi];\n  if (__isUsableStylesheetLink(__pl)) __rememberCssLinkAttrs(__pl, __stripLazyRetry(__pl.href), __getFailedCssLinks().has(__pl));\n}',
    ],
    [
      /if\s*\(link\.rel\s*===\s*["']stylesheet["']\)\s*preloadedHrefs\.styles\.add\(link\.href\);/,
      [
        'if (__isUsableStylesheetLink(link)) {',
        '  const __linkBaseHref = __stripLazyRetry(link.href);',
        '  const __reqAttrs = __attrsMap ? __attrsMap.get(__linkBaseHref) : void 0;',
        '  __observeLinkRetryToken(link);',
        '  if (__getFailedCssLinks().has(link)) {',
        '    const __addFailed = (k) => {',
        '      let arr = preloadedHrefs.failedStyles.get(k);',
        '      if (!arr) { arr = []; preloadedHrefs.failedStyles.set(k, arr); }',
        '      arr.push(link);',
        '    };',
        '    __addFailed(link.href);',
        '    __addFailed(__linkBaseHref);',
        '  } else if (__isCssLinkCompatible(link, __reqAttrs)) {',
        '    if (__isStylesheetLinkLoaded(link)) {',
        '      preloadedHrefs.styles.add(link.href);',
        '      preloadedHrefs.styles.add(__linkBaseHref);',
        '    } else {',
        '      if (!preloadedHrefs.pendingStyles.has(link.href)) preloadedHrefs.pendingStyles.set(link.href, link);',
        '      if (!preloadedHrefs.pendingStyles.has(__linkBaseHref)) preloadedHrefs.pendingStyles.set(__linkBaseHref, link);',
        '    }',
        '  }',
        '}',
      ].join('\n'),
    ],
    [
      // Vite 8.4 names the href set and checks its own failed link before reusing it.
      /if\s*\((?:\(isCss\s*\?\s*preloadedHrefs\.styles\s*:\s*preloadedHrefs\.all\)|!failedCssLink\s*&&\s*preloadedHrefSet)\.has\(dep\.href\)\)\s*return;/,
      [
        '$&',
        'if (isCss) {',
        '  const __canonicalDepHref = __stripLazyRetry(dep.href);',
        '  const __existingPendingLink = preloadedHrefs.pendingStyles.get(dep.href) || preloadedHrefs.pendingStyles.get(__canonicalDepHref);',
        '  if (__existingPendingLink) {',
        '    __observeLinkRetryToken(__existingPendingLink);',
        '    if (__isStylesheetLinkLoaded(__existingPendingLink) && !__getFailedCssLinks().has(__existingPendingLink)) return;',
        '    return __awaitCssLink(dep, __existingPendingLink, true);',
        '  }',
        '  const __failedLinks = preloadedHrefs.failedStyles.get(dep.href) || preloadedHrefs.failedStyles.get(__canonicalDepHref);',
        '  if (__failedLinks && __failedLinks.length > 0) {',
        '    let __maxRetry = 0;',
        '    for (const __fl of __failedLinks) {',
        '      __rememberCssLinkAttrs(__fl, __canonicalDepHref, true);',
        '      __maxRetry = Math.max(__maxRetry, __getHrefRetryAttempt(__fl.href));',
        '      if (typeof __fl.remove === "function") __fl.remove();',
        '      else __fl.parentNode?.removeChild?.(__fl);',
        '    }',
        '    __observeCssRetryToken(__canonicalDepHref, __maxRetry);',
        '  }',
        '}',
      ].join('\n'),
    ],
    [
      /link\.href\s*=\s*dep\.href;/,
      'if (isCss) { __applyCssLinkAttrs(link, __stripLazyRetry(dep.href)); __getManagedCssLinks().add(link); }\nlink.href = isCss ? __nextCssHref(dep.href) : dep.href;',
    ],
    [
      /if\s*\(isCss\)\s*return new Promise\([\s\S]*?link\.addEventListener\(["']error["'],\s*handleSettle\);\s*\}\);/,
      'if (isCss) return __awaitCssLink(dep, link, false);',
    ],
    [
      /handlePreloadError\(item\.reason\);/,
      '__attachCssDeps(__getErrorCssDepsMap(), item.reason, __preloadCssDeps);\nhandlePreloadError(item.reason);',
    ],
    [
      /return baseModule\(\)\.catch\(handlePreloadError\);/,
      [
        'return baseModule().then((__mod) => {',
        '  if (__preloadCssDeps.length > 0) {',
        '    const __mMap = __getModuleCssDepsMap();',
        '    __attachCssDeps(__mMap, __mod, __preloadCssDeps);',
        '    if (__mod && typeof __mod === "object" && "default" in __mod) __attachCssDeps(__mMap, __mod.default, __preloadCssDeps);',
        '  }',
        '  return __mod;',
        '}, (__err) => {',
        '  __attachCssDeps(__getErrorCssDepsMap(), __err, __preloadCssDeps);',
        '  return handlePreloadError(__err);',
        '});',
      ].join('\n'),
    ],
  ]

  for (const [pattern, replacement] of steps) {
    tail = replaceOnceRequired(tail, pattern, replacement)
    if (tail === null)
      return code
  }

  return `${prefix}${tail}`
}

/**
 * Create the `valaxy:components` resolver and Vite virtual-module plugin for `<Lazy* />`.
 */
export function createLazyComponents(
  componentDirs: string | string[],
  options?: LazyComponentsOptions,
): LazyComponentsIntegration {
  const baseDirs = (Array.isArray(componentDirs) ? componentDirs : [componentDirs])
    .map(dir => normalize(resolve(dir)))
  let componentMap: Map<string, string> | undefined
  let componentsApi: ComponentsPluginApiLike | undefined
  const loadedTargets = new Map<string, { targetPath: string, viewportPath: string }>()

  interface ExplicitEntry {
    from: string
    canonicalFrom: string
  }

  interface RegistrySnapshot {
    explicitNames: Map<string, ExplicitEntry>
    lazyTargets: Map<string, string>
    viewportPath?: string
  }

  let cachedSnapshot: RegistrySnapshot | undefined
  let cachedNameMapRef: Record<string, { as?: string, from: string }> | undefined
  let cachedComponentMapRef: Map<string, string> | undefined

  function invalidateRegistryCache() {
    cachedSnapshot = undefined
    cachedNameMapRef = undefined
    cachedComponentMapRef = undefined
  }

  type ComponentOwner
    = | { kind: 'explicit', from: string, canonicalFrom: string }
      | { kind: 'virtual', targetPath: string }
      | { kind: 'none' }

  function getActiveDirs(): string[] {
    const pluginDirs = componentsApi?.getOptions?.()?.resolvedDirs
    if (pluginDirs && pluginDirs.length > 0)
      return pluginDirs.map(dir => normalize(resolve(dir)))
    return baseDirs
  }

  function isExcludedComponentName(name: string): boolean {
    if (componentsApi?.isExcludedName)
      return componentsApi.isExcludedName(name)
    const exclude = componentsApi?.getOptions?.()?.excludeNames
    if (!exclude)
      return false
    if (typeof exclude === 'string')
      return name === exclude
    const normalizeRe = (rule: RegExp) => rule.global || rule.sticky
      ? new RegExp(rule.source, rule.flags.replace(/[gy]/g, ''))
      : rule
    if (exclude instanceof RegExp)
      return normalizeRe(exclude).test(name)
    if (Array.isArray(exclude)) {
      return exclude.some(item =>
        typeof item === 'string'
          ? (name === item || Boolean(name.match(item)))
          : normalizeRe(item).test(name),
      )
    }
    return false
  }

  function extractGlobStaticRoots(
    globs: string[] | undefined,
    rootDir: string | undefined,
    extensions: string[],
  ): string[] {
    if (!Array.isArray(globs) || globs.length === 0)
      return []
    const baseRoot = rootDir ? normalize(resolve(rootDir)) : normalize(resolve('.'))
    const roots = new Set<string>()
    for (const rawPattern of globs) {
      if (typeof rawPattern !== 'string' || !rawPattern || rawPattern.startsWith('!'))
        continue
      const normalizedPattern = normalize(rawPattern)
      const scanGlob = (picomatch as unknown as { scan: (pattern: string) => { base: string, isGlob: boolean } }).scan
      const scanned = scanGlob(normalizedPattern)
      let staticPrefix = scanned.base.replace(/\\([()])/g, '$1')
      if (!scanned.isGlob) {
        if (extensions.some(ext => staticPrefix.endsWith(ext)))
          staticPrefix = dirname(staticPrefix)
      }
      else if (normalizedPattern.startsWith('/') && !staticPrefix) {
        staticPrefix = '/'
      }
      const resolvedRoot = staticPrefix
        ? (isAbsolute(staticPrefix) ? normalize(staticPrefix) : normalize(resolve(baseRoot, staticPrefix)))
        : baseRoot
      roots.add(resolvedRoot)
    }
    return [...roots]
  }

  function getRelevantExtensions(): string[] {
    const exts = componentsApi?.getOptions?.()?.extensions
    if (Array.isArray(exts) && exts.length > 0)
      return exts.map(ext => ext.startsWith('.') ? ext : `.${ext}`)
    return ['.vue']
  }

  function getComponentSearchRoots(): string[] {
    const roots = new Set<string>(getActiveDirs())
    const pluginOptions = componentsApi?.getOptions?.()
    for (const globRoot of extractGlobStaticRoots(pluginOptions?.globs, pluginOptions?.root, getRelevantExtensions()))
      roots.add(globRoot)
    return [...roots]
  }

  function isExcludedRelativeSegment(filePath: string, excludedSegments: readonly string[]): boolean {
    const normalizedFile = normalize(filePath)
    if (!normalizedFile.split('/').some(segment => excludedSegments.includes(segment)))
      return false
    const canonicalFile = resolveCanonicalPath(normalizedFile)
    for (const rootDir of getComponentSearchRoots()) {
      const canonicalRoot = resolveCanonicalPath(rootDir)
      for (const [baseDir, candidate] of [[rootDir, normalizedFile], [canonicalRoot, canonicalFile]] as const) {
        const rel = relative(baseDir, candidate)
        if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
          if (rel.split('/').some(segment => excludedSegments.includes(segment)))
            return true
        }
      }
    }
    return false
  }

  function getRegistrySnapshot(refresh = false): RegistrySnapshot {
    const nameMap = componentsApi?.getComponentNameMap?.()
    if (nameMap) {
      if (!refresh && cachedSnapshot && cachedNameMapRef === nameMap)
        return cachedSnapshot

      const explicitNames = new Map<string, ExplicitEntry>()
      const lazyTargets = new Map<string, string>()
      let viewportPath: string | undefined
      for (const [name, info] of Object.entries(nameMap)) {
        const normalizedFrom = normalize(info.from)
        if (name.startsWith(LAZY_COMPONENT_PREFIX) && name.length > LAZY_COMPONENT_PREFIX.length) {
          explicitNames.set(name, {
            from: normalizedFrom,
            canonicalFrom: resolveCanonicalPath(normalizedFrom),
          })
        }
        if (!normalizedFrom.endsWith('.vue'))
          continue
        if (isExcludedRelativeSegment(normalizedFrom, ['covers']))
          continue
        if (name === VIEWPORT_COMPONENT_NAME) {
          viewportPath = normalizedFrom
          continue
        }
        lazyTargets.set(name, normalizedFrom)
      }
      cachedSnapshot = { explicitNames, lazyTargets, viewportPath }
      cachedNameMapRef = nameMap
      cachedComponentMapRef = undefined
      return cachedSnapshot
    }

    if (!componentMap || refresh)
      componentMap = scanLazyComponents(baseDirs)
    if (!refresh && cachedSnapshot && cachedNameMapRef === undefined && cachedComponentMapRef === componentMap)
      return cachedSnapshot

    const explicitNames = new Map<string, ExplicitEntry>()
    const lazyTargets = new Map<string, string>()
    for (const [name, targetPath] of componentMap.entries()) {
      const normalizedFrom = normalize(targetPath)
      if (name.startsWith(LAZY_COMPONENT_PREFIX) && name.length > LAZY_COMPONENT_PREFIX.length) {
        explicitNames.set(name, {
          from: normalizedFrom,
          canonicalFrom: resolveCanonicalPath(normalizedFrom),
        })
      }
      lazyTargets.set(name, normalizedFrom)
    }
    cachedSnapshot = { explicitNames, lazyTargets }
    cachedNameMapRef = undefined
    cachedComponentMapRef = componentMap
    return cachedSnapshot
  }

  function resolveViewportForSnapshot(snapshot: RegistrySnapshot): string {
    if (componentsApi) {
      if (snapshot.viewportPath)
        return snapshot.viewportPath
      if (options?.lazyViewportPath) {
        return options.lazyViewportPath.startsWith('/@fs/')
          ? normalize(options.lazyViewportPath)
          : normalize(resolve(options.lazyViewportPath))
      }
      return `${VIEWPORT_COMPONENT_NAME}.vue`
    }
    return resolveLazyViewportPath(getActiveDirs(), options?.lazyViewportPath)
  }

  function classifyOwner(snapshot: RegistrySnapshot, targetName: string): ComponentOwner {
    const lazyName = `${LAZY_COMPONENT_PREFIX}${targetName}`
    const explicit = snapshot.explicitNames.get(lazyName)
    if (explicit)
      return { kind: 'explicit', from: explicit.from, canonicalFrom: explicit.canonicalFrom }
    const targetPath = snapshot.lazyTargets.get(targetName)
    if (targetPath && targetName !== VIEWPORT_COMPONENT_NAME && !isExcludedComponentName(lazyName))
      return { kind: 'virtual', targetPath }
    return { kind: 'none' }
  }

  function bindComponentsPlugin(pluginOrApi: ComponentsPluginApiLike | { api?: object }) {
    invalidateRegistryCache()
    componentsApi = ('api' in pluginOrApi
      ? pluginOrApi.api
      : pluginOrApi) as ComponentsPluginApiLike | undefined

    const isManagedComponentFile = (filePath: string) => {
      const normalized = normalize(filePath)
      const canonical = resolveCanonicalPath(normalized)
      if (isExcludedRelativeSegment(normalized, ['.exclude', 'covers']))
        return false
      if (componentsApi?.matchesComponentGlob) {
        return componentsApi.matchesComponentGlob(normalized)
          || componentsApi.matchesComponentGlob(canonical)
      }
      if (!getRelevantExtensions().some(ext => normalized.endsWith(ext)))
        return false
      for (const dir of getActiveDirs()) {
        const canonicalDir = resolveCanonicalPath(dir)
        for (const [baseDir, candidate] of [[dir, normalized], [canonicalDir, canonical]] as const) {
          const rel = relative(baseDir, candidate)
          if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
            const segments = rel.split('/')
            return !segments.some(segment => segment.startsWith('.')) && !segments.includes('covers')
          }
        }
      }
      return false
    }

    componentsApi?.addDeclarationPruner?.((name, declaration, filepath) => {
      const match = /typeof\s+import\((['"])([^'"]+)\1\)\[['"]default['"]\]/.exec(declaration)
      const importFrom = match?.[2]
      if (!importFrom)
        return false

      if (importFrom.startsWith(LAZY_COMPONENT_VIRTUAL_PREFIX)) {
        const targetName = importFrom.slice(LAZY_COMPONENT_VIRTUAL_PREFIX.length)
        if (!targetName)
          return true
        const snapshot = getRegistrySnapshot()
        const owner = classifyOwner(snapshot, targetName)
        return owner.kind !== 'virtual' || name !== `${LAZY_COMPONENT_PREFIX}${targetName}`
      }

      if (name.startsWith(LAZY_COMPONENT_PREFIX) && name.length > LAZY_COMPONENT_PREFIX.length) {
        const baseDir = filepath ? dirname(filepath) : resolve('.')
        const candidatePaths = new Set<string>()
        const addCandidatePath = (rawPath: string) => {
          if (!rawPath || rawPath.startsWith('\0'))
            return
          if (rawPath.startsWith('./') || rawPath.startsWith('../') || isAbsolute(rawPath)) {
            const absPath = normalize(isAbsolute(rawPath) ? rawPath : resolve(baseDir, rawPath))
            if (isManagedComponentFile(absPath))
              candidatePaths.add(absPath)
          }
        }

        addCandidatePath(importFrom)
        const aliasResolved = componentsApi?.resolveImportPath?.(importFrom)
        if (aliasResolved === null)
          return false
        if (aliasResolved && aliasResolved !== importFrom)
          addCandidatePath(aliasResolved)

        const pluginOptions = componentsApi?.getOptions?.()
        if (candidatePaths.size === 0 && pluginOptions?.importPathTransform && componentsApi?.stringifyDeclaration) {
          const relevantExts = getRelevantExtensions()
          const segments = normalize(importFrom).split('/').filter(Boolean)
          const searchRoots = new Set<string>(getActiveDirs())
          for (const globRoot of extractGlobStaticRoots(pluginOptions.globs, pluginOptions.root, relevantExts))
            searchRoots.add(globRoot)
          for (const dir of searchRoots) {
            if (isManagedComponentFile(dir) && componentsApi.getComponentNameFromPath?.(dir) === name) {
              if (componentsApi.stringifyDeclaration(filepath, { as: name, from: dir }) === declaration)
                candidatePaths.add(dir)
            }
          }
          for (let start = 0; start < segments.length; start += 1) {
            const suffix = segments.slice(start).join('/')
            if (!suffix || suffix.includes('..'))
              continue
            const candidateRelPaths = new Set<string>([suffix])
            if (!relevantExts.some(ext => suffix.endsWith(ext))) {
              for (const ext of relevantExts)
                candidateRelPaths.add(`${suffix}${ext}`)
            }
            for (const dir of searchRoots) {
              for (const relPath of candidateRelPaths) {
                const candidate = normalize(join(dir, relPath))
                if (!isManagedComponentFile(candidate))
                  continue
                if (componentsApi.getComponentNameFromPath && componentsApi.getComponentNameFromPath(candidate) !== name)
                  continue
                if (componentsApi.stringifyDeclaration(filepath, { as: name, from: candidate }) === declaration)
                  candidatePaths.add(candidate)
              }
            }
          }
        }

        if (candidatePaths.size === 0)
          return false

        const snapshot = getRegistrySnapshot()
        const explicitOwner = snapshot.explicitNames.get(name)
        for (const resolvedFrom of candidatePaths) {
          const canonicalFrom = resolveCanonicalPath(resolvedFrom)
          if (explicitOwner && (explicitOwner.from === resolvedFrom || explicitOwner.canonicalFrom === canonicalFrom))
            return false
          if (fs.existsSync(resolvedFrom) || fs.existsSync(canonicalFrom))
            return false
        }
        return true
      }

      return false
    })
  }

  const resolver: LazyComponentsIntegration['resolver'] = {
    type: 'component',
    resolve(name: string) {
      if (!name.startsWith(LAZY_COMPONENT_PREFIX) || name.length <= LAZY_COMPONENT_PREFIX.length)
        return undefined

      const targetName = name.slice(LAZY_COMPONENT_PREFIX.length)
      if (targetName === VIEWPORT_COMPONENT_NAME)
        return undefined

      let snapshot = getRegistrySnapshot()
      if (!componentsApi && !snapshot.explicitNames.has(name) && !snapshot.lazyTargets.has(targetName))
        snapshot = getRegistrySnapshot(true)

      const lazyName = `${LAZY_COMPONENT_PREFIX}${targetName}`
      // Never shadow an explicit Lazy* component or override configured excludeNames.
      if (isExcludedComponentName(lazyName) || snapshot.explicitNames.has(name))
        return undefined

      if (!snapshot.lazyTargets.has(targetName))
        return undefined

      return {
        from: `${LAZY_COMPONENT_VIRTUAL_PREFIX}${targetName}`,
      }
    },
  }

  const ALREADY_PATCHED_PRELOAD_RE = /\bconst\s+__getCssRetryTokens\s*=\s*\(\)\s*=>/
  const preloadSelectToken = '__valaxyLazySelectPreload__'
  interface RenderOutputState {
    emittedCssByChunkFileName: Map<string, Set<string>>
    collectedChunkFiles: Set<string>
    expectedChunks: number | null
    resolveAllChunksCollected: () => void
    allChunksCollectedPromise: Promise<void>
  }
  const renderOutputStates = new WeakMap<object, RenderOutputState>()
  const fallbackOutputKey = {}
  function createRenderOutputState(): RenderOutputState {
    let resolveAllChunksCollected: () => void = () => {}
    const allChunksCollectedPromise = new Promise<void>((resolve) => {
      resolveAllChunksCollected = resolve
    })
    return {
      emittedCssByChunkFileName: new Map(),
      collectedChunkFiles: new Set(),
      expectedChunks: null,
      resolveAllChunksCollected,
      allChunksCollectedPromise,
    }
  }
  function getRenderOutputState(keyObj: object | undefined): RenderOutputState {
    const key = keyObj ?? fallbackOutputKey
    let state = renderOutputStates.get(key)
    if (!state) {
      state = createRenderOutputState()
      renderOutputStates.set(key, state)
    }
    return state
  }
  function resetRenderOutputState(keyObj: object | undefined): void {
    const key = keyObj ?? fallbackOutputKey
    renderOutputStates.get(key)?.resolveAllChunksCollected()
    renderOutputStates.set(key, createRenderOutputState())
  }
  let isBuildCommand = false
  let isCssCodeSplit = true
  function isEnvCssCodeSplit(pluginCtx?: unknown): boolean {
    const envCssSplit = (pluginCtx as { environment?: { config?: { build?: { cssCodeSplit?: boolean } } } } | undefined)?.environment?.config?.build?.cssCodeSplit
    return envCssSplit !== undefined ? envCssSplit !== false : isCssCodeSplit
  }

  function normalizeModuleFileId(fileId: string): string {
    let clean = normalize(fileId.split('?', 1)[0])
    if (clean.startsWith('/@fs/'))
      clean = clean.slice('/@fs'.length)
    if (/^\/[a-z]:\//i.test(clean))
      clean = clean.slice(1)
    return normalize(clean)
  }

  function isViewportModuleId(id: string): boolean {
    const queryIdx = id.indexOf('?')
    if (queryIdx !== -1) {
      const params = new URLSearchParams(id.slice(queryIdx + 1))
      if (params.has('raw') || params.has('url') || params.has('inline') || params.has('worker') || params.has('sharedworker'))
        return false
      if (!params.has('vue') && !params.has('v'))
        return false
    }
    const cleanId = normalizeModuleFileId(id)
    if (!cleanId.endsWith('.vue'))
      return false
    const snapshot = getRegistrySnapshot()
    const allowedPaths: string[] = []
    if (snapshot.viewportPath)
      allowedPaths.push(snapshot.viewportPath)
    if (options?.lazyViewportPath)
      allowedPaths.push(normalizeModuleFileId(options.lazyViewportPath))
    if (!componentsApi)
      allowedPaths.push(resolveLazyViewportPath(getActiveDirs(), options?.lazyViewportPath))

    let canonicalId: string | undefined
    for (const rawAllowed of allowedPaths) {
      const normalizedAllowed = normalizeModuleFileId(rawAllowed)
      if (cleanId === normalizedAllowed)
        return true
      canonicalId ??= resolveCanonicalPath(cleanId)
      if (canonicalId === resolveCanonicalPath(normalizedAllowed))
        return true
    }
    return false
  }

  function isRetainedLazyModuleId(id: string): boolean {
    return id.startsWith(RESOLVED_VIRTUAL_PREFIX) || isViewportModuleId(id)
  }

  function wrapConditionalPreloadHelper(originalCode: string, patchedCode: string): string {
    const thunkExportRe = /\nexport[ \t]+const[ \t]+__vitePreloadThunk[ \t]*=[^\n]+\n?$/
    const origThunk = originalCode.match(thunkExportRe)?.[0]
    const patchedThunk = patchedCode.match(thunkExportRe)?.[0]
    if (origThunk !== patchedThunk)
      return patchedCode
    const origCore = origThunk ? originalCode.slice(0, -origThunk.length) : originalCode
    const patchedCore = patchedThunk ? patchedCode.slice(0, -patchedThunk.length) : patchedCode
    const toFactoryBody = (source: string): string | null => {
      const exportMatches = source.match(/\bexport\s+const\s+__vitePreload\s*=/g)
      if (!exportMatches || exportMatches.length !== 1)
        return null
      if (/^\s*(?:import[\s{*'"]|export\s+(?!const\s+__vitePreload\s*=))/m.test(source))
        return null
      return `${source.replace(/\bexport\s+const\s+__vitePreload\s*=/, 'const __vitePreload =')}\nreturn __vitePreload;`
    }
    const origBody = toFactoryBody(origCore)
    const patchedBody = toFactoryBody(patchedCore)
    if (!origBody || !patchedBody)
      return patchedCode
    return [
      `export const __vitePreload = ${preloadSelectToken}(() => {`,
      origBody,
      '}, () => {',
      patchedBody,
      `});${origThunk ?? ''}`,
    ].join('\n')
  }

  function skipWsAndComments(source: string, idx: number): number {
    let i = idx
    while (i < source.length) {
      if (/\s/.test(source[i])) {
        i += 1
        continue
      }
      if (source[i] === '/' && (source[i + 1] === '/' || source[i + 1] === '*')) {
        const next = skipQuotedStringOrComment(source, i)
        if (next !== null && next > i) {
          i = next
          continue
        }
      }
      break
    }
    return i
  }

  interface RenderChunkMeta {
    fileName?: string
    isEntry?: boolean
    isImplicitEntry?: boolean
    imports?: string[]
    dynamicImports?: string[]
    modules?: Record<string, { renderedLength?: number } | undefined>
  }

  function hasDynamicCssPreloadDeps(
    chunksByFileName: Record<string, RenderChunkMeta> | undefined,
    emittedCssByChunkFileName: ReadonlyMap<string, Set<string>>,
  ): boolean {
    if (!chunksByFileName || emittedCssByChunkFileName.size === 0)
      return false
    for (const [sourceChunkId, sourceChunk] of Object.entries(chunksByFileName)) {
      const visited = new Set<string>([sourceChunkId])
      const dynQueue: string[] = []
      for (const dynId of sourceChunk?.dynamicImports ?? []) {
        if (!visited.has(dynId) || dynId === sourceChunkId) {
          visited.add(dynId)
          dynQueue.push(dynId)
        }
      }
      while (dynQueue.length > 0) {
        const currentId = dynQueue.pop()!
        const currentChunk = chunksByFileName[currentId]
        if (!currentChunk)
          continue
        if ((emittedCssByChunkFileName.get(currentChunk.fileName || currentId)?.size ?? 0) > 0)
          return true
        for (const nextId of [...(currentChunk.imports ?? []), ...(currentChunk.dynamicImports ?? [])]) {
          if (!visited.has(nextId)) {
            visited.add(nextId)
            dynQueue.push(nextId)
          }
        }
      }
    }
    return false
  }

  function skipQuotedStringOrComment(source: string, idx: number): number | null {
    const ch = source[idx]
    if (ch === '\'' || ch === '"' || ch === '`') {
      let i = idx + 1
      while (i < source.length) {
        const c = source[i]
        if (c === '\\') {
          i += 2
          continue
        }
        if (ch === '`' && c === '$' && source[i + 1] === '{') {
          i += 2
          let depth = 1
          while (i < source.length && depth > 0) {
            const innerSkipped = skipQuotedStringOrComment(source, i)
            if (innerSkipped !== null) {
              i = innerSkipped
              continue
            }
            if (source[i] === '{')
              depth += 1
            else if (source[i] === '}')
              depth -= 1
            i += 1
          }
          continue
        }
        if (c === ch)
          return i + 1
        i += 1
      }
      return source.length
    }
    if (ch === '/' && source[idx + 1] === '/') {
      const nl = source.indexOf('\n', idx + 2)
      return nl === -1 ? source.length : nl + 1
    }
    if (ch === '/' && source[idx + 1] === '*') {
      const close = source.indexOf('*/', idx + 2)
      return close === -1 ? source.length : close + 2
    }
    return null
  }

  interface PreloadTextEdit {
    start: number
    end: number
    replacement: string
  }

  function replacePreloadSelectCalls(
    source: string,
    activatePatched: boolean,
  ): { code: string, edits: PreloadTextEdit[] } {
    const edits: PreloadTextEdit[] = []
    let result = ''
    let searchFrom = 0
    while (searchFrom < source.length) {
      const callIdx = source.indexOf(preloadSelectToken, searchFrom)
      if (callIdx === -1)
        break
      const openIdx = callIdx + preloadSelectToken.length
      const prevCh = callIdx > 0 ? source[callIdx - 1] : ''
      const nextCh = source[openIdx] ?? ''
      if ((prevCh && /[\w$.]/.test(prevCh)) || (nextCh && /[\w$]/.test(nextCh))) {
        result += source.slice(searchFrom, openIdx)
        searchFrom = openIdx
        continue
      }
      const pStart = skipWsAndComments(source, openIdx)
      if (source[pStart] !== '(') {
        result += source.slice(searchFrom, openIdx)
        searchFrom = openIdx
        continue
      }
      let p = pStart + 1
      let parenDepth = 1
      let braceDepth = 0
      let bracketDepth = 0
      let commaIdx = -1
      const argsStart = p
      while (p < source.length && parenDepth > 0) {
        const innerSkip = skipQuotedStringOrComment(source, p)
        if (innerSkip !== null) {
          p = innerSkip
          continue
        }
        const ch = source[p]
        if (ch === '(')
          parenDepth += 1
        else if (ch === ')')
          parenDepth -= 1
        else if (ch === '{')
          braceDepth += 1
        else if (ch === '}' && braceDepth > 0)
          braceDepth -= 1
        else if (ch === '[')
          bracketDepth += 1
        else if (ch === ']' && bracketDepth > 0)
          bracketDepth -= 1
        else if (ch === ',' && parenDepth === 1 && braceDepth === 0 && bracketDepth === 0 && commaIdx === -1)
          commaIdx = p
        if (parenDepth === 0)
          break
        p += 1
      }
      if (parenDepth === 0 && commaIdx !== -1) {
        const origFactory = source.slice(argsStart, commaIdx).trim()
        const patchedFactory = source.slice(commaIdx + 1, p).trim()
        if (origFactory.includes('Unable to preload CSS for') && patchedFactory.includes('__valaxyLazyCssRetryTokens__')) {
          const replacement = `(${activatePatched ? patchedFactory : origFactory})()`
          edits.push({ start: callIdx, end: p + 1, replacement })
          result += source.slice(searchFrom, callIdx) + replacement
          searchFrom = p + 1
          continue
        }
      }
      result += source.slice(searchFrom, openIdx)
      searchFrom = openIdx
    }
    return {
      code: result + source.slice(searchFrom),
      edits,
    }
  }

  const corePlugin: Plugin = {
    name: 'valaxy:lazy-components',
    configResolved(config) {
      isBuildCommand = config.command === 'build'
      isCssCodeSplit = config.build?.cssCodeSplit !== false
    },
    resolveId(id) {
      if (id.startsWith(LAZY_COMPONENT_VIRTUAL_PREFIX))
        return `\0${id}`
    },
    load(id) {
      if (!id.startsWith(RESOLVED_VIRTUAL_PREFIX))
        return undefined

      const targetName = id.slice(RESOLVED_VIRTUAL_PREFIX.length)
      if (isExcludedComponentName(`${LAZY_COMPONENT_PREFIX}${targetName}`)) {
        loadedTargets.delete(targetName)
        return undefined
      }
      let snapshot = getRegistrySnapshot()
      if (!componentsApi && !snapshot.lazyTargets.has(targetName))
        snapshot = getRegistrySnapshot(true)

      const targetPath = snapshot.lazyTargets.get(targetName)
      if (!targetPath) {
        loadedTargets.delete(targetName)
        return undefined
      }

      const lazyViewportPath = resolveViewportForSnapshot(snapshot)
      loadedTargets.set(targetName, { targetPath, viewportPath: lazyViewportPath })
      return createLazyComponentCode(targetName, targetPath, lazyViewportPath)
    },
    transform(code, id) {
      if (id === '\0vite/preload-helper.js') {
        if (isBuildCommand && !isEnvCssCodeSplit(this))
          return undefined
        if (code.includes('Unable to preload CSS for') && !ALREADY_PATCHED_PRELOAD_RE.test(code)) {
          const patched = patchVitePreloadHelper(code)
          if (patched !== code) {
            return {
              code: isBuildCommand ? wrapConditionalPreloadHelper(code, patched) : patched,
              map: null,
            }
          }
          this.warn('[valaxy:lazy-components] Skipped patching Vite preload helper because its code shape did not match the expected helper.')
        }
      }
      return undefined
    },
    configureServer(server) {
      server.watcher.add(baseDirs)
      // Run as a post-hook so valaxy:components updates its registry before we diff state.
      return () => {
        const watchedDirs = getComponentSearchRoots()
        if (watchedDirs.length > 0)
          server.watcher.add(watchedDirs)

        let prevSnapshot = getRegistrySnapshot()
        let prevViewportPath = resolveViewportForSnapshot(prevSnapshot)

        const invalidateModules = (modIds: Iterable<string>, includeImporters: boolean) => {
          let invalidated = false
          for (const environment of Object.values(server.environments)) {
            for (const modId of modIds) {
              const virtualMod = environment.moduleGraph.getModuleById(modId)
              if (!virtualMod)
                continue
              const importers = includeImporters ? [...virtualMod.importers] : []
              environment.moduleGraph.invalidateModule(virtualMod)
              for (const importer of importers)
                environment.moduleGraph.invalidateModule(importer)
              invalidated = true
            }
          }
          return invalidated
        }

        const invalidateFiles = (files: Iterable<string>, includeImporters: boolean) => {
          let invalidated = false
          const candidates = new Set<string>()
          for (const rawFile of files) {
            if (!rawFile)
              continue
            const normalized = normalize(rawFile)
            candidates.add(normalized)
            candidates.add(resolveCanonicalPath(normalized))
            if (!isAbsolute(normalized)) {
              const absFromRoot = normalize(resolve(server.config.root, normalized))
              candidates.add(absFromRoot)
              candidates.add(resolveCanonicalPath(absFromRoot))
            }
          }
          for (const environment of Object.values(server.environments)) {
            for (const candidate of candidates) {
              const mods = environment.moduleGraph.getModulesByFile(candidate)
              if (!mods)
                continue
              for (const mod of mods) {
                const importers = includeImporters ? [...mod.importers] : []
                environment.moduleGraph.invalidateModule(mod)
                for (const importer of importers)
                  environment.moduleGraph.invalidateModule(importer)
                invalidated = true
              }
            }
          }
          return invalidated
        }

        const invalidateUsageConsumers = (lazyName: string) => {
          const usageMap = componentsApi?.getComponentUsageMap?.()
          if (!usageMap)
            return false
          const matchingConsumers: string[] = []
          for (const [sfcPath, used] of Object.entries(usageMap)) {
            if (used.has(lazyName))
              matchingConsumers.push(sfcPath)
          }
          return matchingConsumers.length > 0 ? invalidateFiles(matchingConsumers, false) : false
        }

        const isInsideDir = (dirPath: string, filePath: string) => {
          const rel = relative(dirPath, filePath)
          return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
        }

        const isRelevantFile = (normalizedFile: string) => {
          const segments = normalizedFile.split('/')
          if (segments.includes('.git'))
            return false
          if (isExcludedRelativeSegment(normalizedFile, ['.exclude', 'covers']))
            return false

          const activeDirs = getActiveDirs()
          const canonicalFile = resolveCanonicalPath(normalizedFile)
          if (componentsApi?.matchesComponentGlob) {
            return componentsApi.matchesComponentGlob(normalizedFile)
              || componentsApi.matchesComponentGlob(canonicalFile)
          }

          if (isViewportFilePath(normalizedFile)) {
            for (const dir of activeDirs) {
              const canonicalDir = resolveCanonicalPath(dir)
              if (isInsideDir(dir, normalizedFile) || isInsideDir(canonicalDir, canonicalFile))
                return true
            }
          }

          if (!getRelevantExtensions().some(ext => normalizedFile.endsWith(ext)))
            return false
          for (const dir of activeDirs) {
            const canonicalDir = resolveCanonicalPath(dir)
            const rel = isInsideDir(dir, normalizedFile)
              ? relative(dir, normalizedFile)
              : isInsideDir(canonicalDir, canonicalFile)
                ? relative(canonicalDir, canonicalFile)
                : ''
            if (rel) {
              const relSegments = rel.split('/')
              return !relSegments.some(segment => segment.startsWith('.')) && !relSegments.includes('covers')
            }
          }
          if (componentsApi)
            return !segments.includes('node_modules')
          return false
        }

        const collectTargetName = (set: Set<string>, componentName: string) => {
          if (componentName.startsWith(LAZY_COMPONENT_PREFIX) && componentName.length > LAZY_COMPONENT_PREFIX.length)
            set.add(componentName.slice(LAZY_COMPONENT_PREFIX.length))
        }

        const invalidate = (file: string) => {
          const normalizedFile = normalize(file)
          if (!isRelevantFile(normalizedFile))
            return

          invalidateRegistryCache()
          componentMap = undefined
          const nextSnapshot = getRegistrySnapshot(true)
          const nextViewportPath = resolveViewportForSnapshot(nextSnapshot)

          const candidateTargetNames = new Set<string>(loadedTargets.keys())
          for (const name of prevSnapshot.lazyTargets.keys())
            candidateTargetNames.add(name)
          for (const name of nextSnapshot.lazyTargets.keys())
            candidateTargetNames.add(name)
          for (const name of prevSnapshot.explicitNames.keys())
            collectTargetName(candidateTargetNames, name)
          for (const name of nextSnapshot.explicitNames.keys())
            collectTargetName(candidateTargetNames, name)
          for (const name of Object.keys(componentsApi?.getComponentCustomMap?.() ?? {}))
            collectTargetName(candidateTargetNames, name)
          for (const used of Object.values(componentsApi?.getComponentUsageMap?.() ?? {})) {
            for (const name of used)
              collectTargetName(candidateTargetNames, name)
          }

          let shouldReload = false
          const staleCustomEntries = new Map<string, StaleCustomComponentEntry>()
          const addStaleCustomEntry = (name: string, from?: string) => {
            if (!name || !from)
              return
            staleCustomEntries.set(`${name}\0${from}`, { name, from })
          }
          const customMap = componentsApi?.getComponentCustomMap?.()

          for (const targetName of candidateTargetNames) {
            const lazyName = `${LAZY_COMPONENT_PREFIX}${targetName}`
            const prevOwner = classifyOwner(prevSnapshot, targetName)
            const nextOwner = classifyOwner(nextSnapshot, targetName)

            if (prevOwner.kind === 'virtual' && nextOwner.kind !== 'virtual') {
              loadedTargets.delete(targetName)
              if (nextOwner.kind === 'none')
                addStaleCustomEntry(lazyName, `${LAZY_COMPONENT_VIRTUAL_PREFIX}${targetName}`)
              if (invalidateModules([`${RESOLVED_VIRTUAL_PREFIX}${targetName}`], true))
                shouldReload = true
            }
            else if (prevOwner.kind === 'virtual' && nextOwner.kind === 'virtual') {
              if (prevOwner.targetPath !== nextOwner.targetPath || prevViewportPath !== nextViewportPath) {
                if (loadedTargets.has(targetName))
                  loadedTargets.set(targetName, { targetPath: nextOwner.targetPath, viewportPath: nextViewportPath })
                if (invalidateModules([`${RESOLVED_VIRTUAL_PREFIX}${targetName}`], false))
                  shouldReload = true
              }
            }

            if (prevOwner.kind === 'explicit') {
              if (nextOwner.kind !== 'explicit' || prevOwner.from !== nextOwner.from) {
                if (invalidateFiles([prevOwner.from, prevOwner.canonicalFrom], true))
                  shouldReload = true
              }
              if (nextOwner.kind === 'none') {
                addStaleCustomEntry(lazyName, prevOwner.from)
                addStaleCustomEntry(lazyName, prevOwner.canonicalFrom)
              }
            }

            if (prevOwner.kind !== nextOwner.kind) {
              if (invalidateUsageConsumers(lazyName))
                shouldReload = true
            }
          }

          if (customMap) {
            for (const [customName, info] of Object.entries(customMap)) {
              if (!info.from.startsWith(LAZY_COMPONENT_VIRTUAL_PREFIX))
                continue
              const virtualTarget = info.from.slice(LAZY_COMPONENT_VIRTUAL_PREFIX.length)
              const owner = classifyOwner(nextSnapshot, virtualTarget)
              if (owner.kind !== 'virtual')
                addStaleCustomEntry(customName, info.from)
            }
          }

          if (staleCustomEntries.size > 0)
            componentsApi?.removeCustomComponents?.([...staleCustomEntries.values()])

          prevSnapshot = nextSnapshot
          prevViewportPath = nextViewportPath

          if (shouldReload)
            server.ws.send({ type: 'full-reload' })
        }

        const onAdd = (file: string) => invalidate(file)
        const onUnlink = (file: string) => invalidate(file)

        server.watcher.on('add', onAdd)
        server.watcher.on('unlink', onUnlink)
        server.httpServer?.once('close', () => {
          server.watcher.off('add', onAdd)
          server.watcher.off('unlink', onUnlink)
        })
      }
    },
  }

  const cssCollectorPlugin: Plugin = {
    name: 'valaxy:lazy-components-css-collector',
    enforce: 'post',
    renderStart(outputOptions) {
      if (isBuildCommand && isEnvCssCodeSplit(this))
        resetRenderOutputState(outputOptions)
    },
    renderChunk: {
      order: 'post',
      handler(_code, chunk, outputOptions, meta) {
        if (!isBuildCommand || !isEnvCssCodeSplit(this))
          return null
        const state = getRenderOutputState(outputOptions ?? meta?.chunks)
        state.emittedCssByChunkFileName.set(chunk.fileName, new Set(chunk.viteMetadata?.importedCss ?? []))
        state.collectedChunkFiles.add(chunk.fileName)
        if (state.expectedChunks === null)
          state.expectedChunks = Object.keys(meta?.chunks ?? {}).length
        if (state.expectedChunks > 0 && state.collectedChunkFiles.size >= state.expectedChunks)
          state.resolveAllChunksCollected()
        return null
      },
    },
  }

  const preloadFinalizePlugin: Plugin = {
    name: 'valaxy:lazy-components-preload-finalize',
    enforce: 'post',
    configResolved(config) {
      // Reposition collector + finalizer after all user post plugins and before Vite's build import analysis / minifier.
      if (Array.isArray(config.plugins) && !Object.isFrozen(config.plugins)) {
        const list = config.plugins as Plugin[]
        for (const p of [cssCollectorPlugin, preloadFinalizePlugin]) {
          const idx = list.indexOf(p)
          if (idx !== -1)
            list.splice(idx, 1)
        }
        const boundaryNames = new Set([
          'vite:build-import-analysis',
          'native:import-analysis-build',
          'vite:terser',
          'native:manifest',
          'native:reporter',
        ])
        const insertAt = list.findIndex(p => p && boundaryNames.has(p.name))
        list.splice(insertAt === -1 ? list.length : insertAt, 0, cssCollectorPlugin, preloadFinalizePlugin)
      }
    },
    renderChunk: {
      order: 'post',
      async handler(code, _chunk, outputOptions, meta) {
        if (!isBuildCommand || !code.includes(preloadSelectToken))
          return null

        const cssCodeSplitEnabled = isEnvCssCodeSplit(this)
        const chunkMap = cssCodeSplitEnabled
          ? meta?.chunks as Record<string, RenderChunkMeta> | undefined
          : undefined
        let shouldActivatePatchedPreload = false
        if (cssCodeSplitEnabled && chunkMap) {
          const state = getRenderOutputState(outputOptions ?? chunkMap)
          if (state.expectedChunks === null)
            state.expectedChunks = Object.keys(chunkMap).length
          if (state.expectedChunks > 0 && state.collectedChunkFiles.size < state.expectedChunks)
            await state.allChunksCollectedPromise

          const chunkOutputs = Object.values(chunkMap)
          let hasRetainedLazyUsage = false
          for (const chunkInfo of chunkOutputs) {
            for (const [modId, modInfo] of Object.entries(chunkInfo?.modules ?? {})) {
              const rendered = (modInfo as { renderedLength?: number } | undefined)?.renderedLength !== 0
              if (rendered && isRetainedLazyModuleId(modId)) {
                hasRetainedLazyUsage = true
                break
              }
            }
            if (hasRetainedLazyUsage)
              break
          }

          shouldActivatePatchedPreload = hasRetainedLazyUsage
            && hasDynamicCssPreloadDeps(chunkMap, state.emittedCssByChunkFileName)
        }

        const { edits } = replacePreloadSelectCalls(code, shouldActivatePatchedPreload)
        if (edits.length === 0)
          return null

        const s = new MagicString(code)
        for (const edit of edits)
          s.overwrite(edit.start, edit.end, edit.replacement)

        return {
          code: s.toString(),
          map: s.generateMap({ hires: true }),
        }
      },
    },
  }

  return {
    resolver,
    plugin: [corePlugin, cssCollectorPlugin, preloadFinalizePlugin],
    bindComponentsPlugin,
  }
}
