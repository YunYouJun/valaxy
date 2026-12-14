/**
 * TypeScript declaration (`components.d.ts`) and JSON metadata generation.
 * Derived from `unplugin-vue-components` (MIT, Copyright (c) 2020-PRESENT Anthony Fu).
 */
import type {
  ComponentInfo,
  DeclarationPruner,
  ResolvedComponentsOptions,
} from './types'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, normalize, relative, resolve } from 'node:path'
import process from 'node:process'
import { slash } from '@antfu/utils'
import { realpathPrefix, resolveTypeImports } from './options'
import { getTransformedPath } from './utils'

export interface ParsedDeclarationMember {
  key: string | null
  val: string | null
  raw: string
}

export interface ParsedDeclaration {
  component: Record<string, string>
  directive: Record<string, string>
  rawComponent: Record<string, string>
  rawDirective: Record<string, string>
  componentMembers: ParsedDeclarationMember[]
  directiveMembers: ParsedDeclarationMember[]
}

export interface DeclarationContextState {
  options: ResolvedComponentsOptions
  componentNameMap: Record<string, ComponentInfo>
  componentCustomMap: Record<string, ComponentInfo>
  directiveCustomMap: Record<string, ComponentInfo>
  prunedCustomDeclarations: Map<string, Set<string | null>>
  declarationPruners: Set<DeclarationPruner>
  dumpComponentsInfoPath: string | false
}

const IDENT_START_RE = /[\p{ID_Start}$_]/u
const IDENT_CONT_RE = /[\p{ID_Continue}$]/u

const TSX_GLOBAL_RESERVED_KEYWORDS = new Set([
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
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'new',
  'null',
  'return',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'implements',
  'interface',
  'let',
  'package',
  'private',
  'protected',
  'public',
  'static',
  'yield',
  'await',
  'any',
  'boolean',
  'number',
  'string',
  'symbol',
  'bigint',
  'unknown',
  'never',
  'object',
  'undefined',
])

function createNullMap<T = string>(source?: Record<string, T>): Record<string, T> {
  const map = Object.create(null) as Record<string, T>
  if (source) {
    for (const [key, val] of Object.entries(source)) {
      Object.defineProperty(map, key, {
        value: val,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  return map
}

function scanTemplateEnd(code: string, start: number): number {
  let i = start + 1
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`')
      return i + 1
    if (ch === '$' && code[i + 1] === '{') {
      i += 2
      let braceDepth = 1
      while (i < code.length && braceDepth > 0) {
        const inner = code[i]
        if (inner === '\\') {
          i += 2
          continue
        }
        if (inner === '\'' || inner === '"' || inner === '`') {
          i = scanStringEnd(code, i)
          continue
        }
        if (inner === '/' && code[i + 1] === '/') {
          const nl = code.indexOf('\n', i + 2)
          i = nl === -1 ? code.length : nl + 1
          continue
        }
        if (inner === '/' && code[i + 1] === '*') {
          const close = code.indexOf('*/', i + 2)
          i = close === -1 ? code.length : close + 2
          continue
        }
        if (inner === '{')
          braceDepth += 1
        else if (inner === '}')
          braceDepth -= 1
        i += 1
      }
      continue
    }
    i += 1
  }
  return code.length
}

function scanStringEnd(code: string, start: number): number {
  const quote = code[start]
  if (quote === '`')
    return scanTemplateEnd(code, start)
  for (let i = start + 1; i < code.length; i += 1) {
    const ch = code[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '\n' || ch === '\r')
      return i
    if (ch === quote)
      return i + 1
  }
  return code.length
}

function stripDeclarationComments(code: string): string {
  let out = ''
  for (let i = 0; i < code.length;) {
    const ch = code[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = scanStringEnd(code, i)
      out += code.slice(i, end)
      i = end
      continue
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2)
      i = nl === -1 ? code.length : nl
      continue
    }
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2)
      i = close === -1 ? code.length : close + 2
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function findInterfaceOpenBrace(code: string, interfaceName: string): number {
  const headerRE = new RegExp(`export\\s+interface\\s+${interfaceName}\\s*\\{`, 'y')
  for (let i = 0; i < code.length;) {
    const ch = code[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = scanStringEnd(code, i)
      continue
    }
    if (ch === 'e') {
      const prev = i > 0 ? code[i - 1] : ''
      if (!prev || !/[\w$]/.test(prev)) {
        headerRE.lastIndex = i
        const match = headerRE.exec(code)
        if (match)
          return match.index + match[0].length - 1
      }
    }
    i += 1
  }
  return -1
}

function extractInterfaceBody(code: string, interfaceName: string): string | undefined {
  const openBrace = findInterfaceOpenBrace(code, interfaceName)
  if (openBrace === -1)
    return undefined
  let depth = 0
  for (let i = openBrace; i < code.length;) {
    const ch = code[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = scanStringEnd(code, i)
      continue
    }
    if (ch === '{') {
      depth += 1
    }
    else if (ch === '}') {
      depth -= 1
      if (depth === 0)
        return code.slice(openBrace + 1, i)
    }
    i += 1
  }
  return undefined
}

function readCodePointAt(str: string, idx: number): { ch: string, len: number } {
  const cp = str.codePointAt(idx)
  if (cp === undefined)
    return { ch: '', len: 0 }
  const ch = String.fromCodePoint(cp)
  return { ch, len: ch.length }
}

function scanBalancedGroup(body: string, start: number, openCh: string, closeCh: string): number {
  if (body[start] !== openCh)
    return start
  let i = start + 1
  let depth = 1
  while (i < body.length && depth > 0) {
    const ch = body[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = scanStringEnd(body, i)
      continue
    }
    if (ch === openCh)
      depth += 1
    else if (ch === closeCh && !(closeCh === '>' && body[i - 1] === '='))
      depth -= 1
    i += 1
  }
  return i
}

function decodeQuotedKey(rawKey: string): string {
  return rawKey.replace(/\\(?:\r\n|[\n\r]|u\{([0-9a-f]+)\}|u([0-9a-f]{4})|x([0-9a-f]{2})|(.))/gis, (_m, braceHex, uHex, xHex, single) => {
    if (braceHex !== undefined)
      return String.fromCodePoint(Number.parseInt(braceHex, 16))
    if (uHex !== undefined)
      return String.fromCharCode(Number.parseInt(uHex, 16))
    if (xHex !== undefined)
      return String.fromCharCode(Number.parseInt(xHex, 16))
    if (single === undefined)
      return ''
    switch (single) {
      case 'b': return '\b'
      case 'f': return '\f'
      case 'n': return '\n'
      case 'r': return '\r'
      case 't': return '\t'
      case 'v': return '\v'
      case '0': return '\0'
      default: return single
    }
  })
}

function skipMemberModifier(body: string, start: number): number {
  if (!body.startsWith('readonly', start))
    return start
  let i = start + 'readonly'.length
  if (i >= body.length || !/\s/.test(body[i]))
    return start
  while (i < body.length && /\s/.test(body[i])) i += 1
  if (i >= body.length || body[i] === ':' || body[i] === '?' || body[i] === '(' || body[i] === '<')
    return start
  return i
}

function skipAccessorKeyword(body: string, start: number): number {
  if (!body.startsWith('get', start) && !body.startsWith('set', start))
    return start
  let i = start + 3
  if (i >= body.length || !/\s/.test(body[i]))
    return start
  while (i < body.length && /\s/.test(body[i])) i += 1
  if (i >= body.length || body[i] === ':' || body[i] === '?' || body[i] === '(' || body[i] === '<')
    return start
  return i
}

function startsInterfaceMember(body: string, start: number): boolean {
  if (start >= body.length)
    return true
  let i = skipMemberModifier(body, start)
  i = skipAccessorKeyword(body, i)
  if (body[i] === '(') {
    i = scanBalancedGroup(body, i, '(', ')')
    while (i < body.length && /\s/.test(body[i])) i += 1
    return body[i] === ':'
  }
  if (body[i] === '<') {
    i = scanBalancedGroup(body, i, '<', '>')
    while (i < body.length && /\s/.test(body[i])) i += 1
    if (body[i] !== '(')
      return false
    i = scanBalancedGroup(body, i, '(', ')')
    while (i < body.length && /\s/.test(body[i])) i += 1
    return body[i] === ':'
  }
  if (body.startsWith('new', i) && i + 3 < body.length && /[\s(<]/.test(body[i + 3])) {
    i += 3
    while (i < body.length && /\s/.test(body[i])) i += 1
    if (body[i] === '<') {
      i = scanBalancedGroup(body, i, '<', '>')
      while (i < body.length && /\s/.test(body[i])) i += 1
    }
    if (body[i] !== '(')
      return false
    i = scanBalancedGroup(body, i, '(', ')')
    while (i < body.length && /\s/.test(body[i])) i += 1
    return body[i] === ':'
  }
  if (body[i] === '[') {
    i = scanBalancedGroup(body, i, '[', ']')
  }
  else if (body[i] === '\'' || body[i] === '"') {
    i = scanStringEnd(body, i)
  }
  else {
    const first = readCodePointAt(body, i)
    if (!first.ch || (!IDENT_START_RE.test(first.ch) && !/\d/.test(first.ch)))
      return false
    i += first.len
    while (i < body.length) {
      const next = readCodePointAt(body, i)
      if (!next.ch || !IDENT_CONT_RE.test(next.ch))
        break
      i += next.len
    }
  }
  while (i < body.length && /\s/.test(body[i])) i += 1
  if (body[i] === '?') {
    i += 1
    while (i < body.length && /\s/.test(body[i])) i += 1
  }
  if (body[i] === '<') {
    i = scanBalancedGroup(body, i, '<', '>')
    while (i < body.length && /\s/.test(body[i])) i += 1
    if (body[i] !== '(')
      return false
  }
  if (body[i] === '(') {
    i = scanBalancedGroup(body, i, '(', ')')
    let sawNewline = false
    while (i < body.length && /\s/.test(body[i])) {
      if (body[i] === '\n' || body[i] === '\r')
        sawNewline = true
      i += 1
    }
    return sawNewline || body[i] === ':' || body[i] === ';' || body[i] === ',' || body.startsWith('//', i) || i >= body.length
  }
  return body[i] === ':'
}

function scanSimplePropertyHeader(body: string, afterModifier: number): { key: string, valStart: number } | null {
  const len = body.length
  let i = afterModifier
  let rawKey: string | null = null
  if (body[i] === '\'' || body[i] === '"') {
    const keyEnd = scanStringEnd(body, i)
    const inner = body.slice(i + 1, keyEnd > i + 1 && body[keyEnd - 1] === body[i] ? keyEnd - 1 : keyEnd)
    rawKey = decodeQuotedKey(inner)
    i = keyEnd
  }
  else if (body[i] && body[i] !== '[' && body[i] !== '(' && body[i] !== '<') {
    const first = readCodePointAt(body, i)
    if (first.ch && IDENT_START_RE.test(first.ch)) {
      const keyStart = i
      i += first.len
      while (i < len) {
        const next = readCodePointAt(body, i)
        if (!next.ch || !IDENT_CONT_RE.test(next.ch))
          break
        i += next.len
      }
      rawKey = body.slice(keyStart, i)
    }
  }
  if (!rawKey)
    return null
  while (i < len && /\s/.test(body[i])) i += 1
  if (body[i] === '?') {
    i += 1
    while (i < len && /\s/.test(body[i])) i += 1
  }
  if (body[i] !== ':')
    return null
  i += 1
  while (i < len && /\s/.test(body[i])) i += 1
  return { key: rawKey, valStart: i }
}

function extractImports(body: string) {
  const entries = createNullMap()
  const rawEntries = createNullMap()
  const members: ParsedDeclarationMember[] = []
  let i = 0
  const len = body.length
  while (i < len) {
    while (i < len && /[\s,;]/.test(body[i])) i += 1
    if (i >= len)
      break
    const memberStart = i
    const afterModifier = skipMemberModifier(body, i)
    const simpleProp = scanSimplePropertyHeader(body, afterModifier)
    i = simpleProp ? simpleProp.valStart : memberStart
    let braceDepth = 0
    let parenDepth = 0
    let bracketDepth = 0
    let angleDepth = 0
    while (i < len) {
      const ch = body[i]
      if (ch === '\'' || ch === '"' || ch === '`') {
        i = scanStringEnd(body, i)
        continue
      }
      if (ch === '{') {
        braceDepth += 1
      }
      else if (ch === '}' && braceDepth > 0) {
        braceDepth -= 1
      }
      else if (ch === '(') {
        parenDepth += 1
      }
      else if (ch === ')' && parenDepth > 0) {
        parenDepth -= 1
      }
      else if (ch === '[') {
        bracketDepth += 1
      }
      else if (ch === ']' && bracketDepth > 0) {
        bracketDepth -= 1
      }
      else if (ch === '<') {
        angleDepth += 1
      }
      else if (ch === '>' && angleDepth > 0 && body[i - 1] !== '=') {
        angleDepth -= 1
      }
      else if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
        if (ch === ';' || ch === ',')
          break
        if (ch === '\n' || ch === '\r') {
          let nextIdx = i + 1
          while (nextIdx < len && /\s/.test(body[nextIdx])) nextIdx += 1
          if (startsInterfaceMember(body, nextIdx))
            break
        }
      }
      i += 1
    }
    const rawSpan = body.slice(memberStart, i).trim()
    if (simpleProp) {
      const val = body.slice(simpleProp.valStart, i).trim()
      if (simpleProp.key && val) {
        Object.defineProperty(entries, simpleProp.key, {
          value: val,
          enumerable: true,
          writable: true,
          configurable: true,
        })
        Object.defineProperty(rawEntries, simpleProp.key, {
          value: rawSpan,
          enumerable: true,
          writable: true,
          configurable: true,
        })
        members.push({ key: simpleProp.key, val, raw: rawSpan })
      }
    }
    else if (rawSpan) {
      members.push({ key: null, val: null, raw: rawSpan })
    }
    if (i < len && (body[i] === ';' || body[i] === ','))
      i += 1
  }
  return { entries, rawEntries, members }
}

export function parseDeclaration(code: string): ParsedDeclaration | undefined {
  if (!code)
    return undefined
  code = stripDeclarationComments(code)
  const imports: ParsedDeclaration = {
    component: createNullMap(),
    directive: createNullMap(),
    rawComponent: createNullMap(),
    rawDirective: createNullMap(),
    componentMembers: [],
    directiveMembers: [],
  }
  const componentBody = extractInterfaceBody(code, 'GlobalComponents')
  if (componentBody != null) {
    const parsed = extractImports(componentBody)
    imports.component = parsed.entries
    imports.rawComponent = parsed.rawEntries
    imports.componentMembers = parsed.members
  }
  const directiveBody = extractInterfaceBody(code, 'GlobalDirectives')
  if (directiveBody != null) {
    const parsed = extractImports(directiveBody)
    imports.directive = parsed.entries
    imports.rawDirective = parsed.rawEntries
    imports.directiveMembers = parsed.members
  }
  return imports
}

export function stringifyComponentInfo(
  filepath: string,
  { from: path, as: name, name: importName }: ComponentInfo,
  importPathTransform?: (path: string) => string | undefined | void,
): [string, string] | undefined {
  if (!name)
    return undefined
  const transformed = getTransformedPath(path, importPathTransform)
  const specifier = slash(isAbsolute(transformed) ? `./${relative(dirname(filepath), transformed)}` : transformed)
  return [name, `typeof import('${specifier}')['${importName || 'default'}']`]
}

export function stringifyComponentsInfo(
  filepath: string,
  components: ComponentInfo[],
  importPathTransform?: (path: string) => string | undefined | void,
): Record<string, string> {
  const result = createNullMap()
  for (const info of components) {
    const entry = stringifyComponentInfo(filepath, info, importPathTransform)
    if (entry) {
      Object.defineProperty(result, entry[0], {
        value: entry[1],
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  return result
}

export function getDeclarationImports(
  ctx: DeclarationContextState,
  filepath: string,
): { component: Record<string, string>, directive: Record<string, string> } | undefined {
  const component = stringifyComponentsInfo(
    filepath,
    [
      ...Object.values({
        ...ctx.componentCustomMap,
        ...ctx.componentNameMap,
      }),
      ...resolveTypeImports(ctx.options.types),
    ],
    ctx.options.importPathTransform,
  )
  const directive = stringifyComponentsInfo(
    filepath,
    Object.values(ctx.directiveCustomMap),
    ctx.options.importPathTransform,
  )
  if (Object.keys(component).length + Object.keys(directive).length === 0)
    return undefined
  return { component, directive }
}

function stringifyDeclarationImports(
  imports: Record<string, string>,
  rawSpans?: Record<string, string>,
): string[] {
  return Object.entries(imports)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, val]) => {
      if (rawSpans && Object.hasOwn(rawSpans, name))
        return rawSpans[name]
      if (!/^\w+$/.test(name))
        name = `'${name.replace(/\\/g, '\\\\').replace(/'/g, '\\\'')}'`
      return `${name}: ${val}`
    })
}

function isValidTsxGlobalIdentifier(name: string): boolean {
  return /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u.test(name) && !TSX_GLOBAL_RESERVED_KEYWORDS.has(name)
}

export function getDeclaration(
  ctx: DeclarationContextState,
  filepath: string,
  originalImports?: ParsedDeclaration,
  forceWriteEmpty = false,
): string | undefined {
  const imports = getDeclarationImports(ctx, filepath) || {
    component: createNullMap(),
    directive: createNullMap(),
  }
  const originalComponent = createNullMap()
  const survivingRawComponent = createNullMap()
  const survivingRawDirective = createNullMap()
  const extraComponentMembers: string[] = []
  const extraDirectiveMembers: string[] = []
  let prunedAny = false

  if (originalImports?.componentMembers) {
    for (const member of originalImports.componentMembers) {
      if (member.key === null)
        extraComponentMembers.push(member.raw)
    }
  }
  if (originalImports?.directiveMembers) {
    for (const member of originalImports.directiveMembers) {
      if (member.key === null)
        extraDirectiveMembers.push(member.raw)
    }
  }

  if (originalImports?.component) {
    for (const [key, val] of Object.entries(originalImports.component)) {
      const prunedFroms = ctx.prunedCustomDeclarations.get(key)
      let shouldPrune = Boolean(prunedFroms?.has(null))
      if (!shouldPrune && prunedFroms && prunedFroms.size > 0) {
        for (const prunedFrom of prunedFroms) {
          if (!prunedFrom)
            continue
          const expected = stringifyComponentInfo(
            filepath,
            { as: key, from: prunedFrom },
            ctx.options.importPathTransform,
          )?.[1]
          if (expected === val) {
            shouldPrune = true
            break
          }
        }
      }
      if (!shouldPrune && ctx.declarationPruners.size > 0) {
        for (const pruner of ctx.declarationPruners) {
          if (pruner(key, val, filepath)) {
            shouldPrune = true
            break
          }
        }
      }
      if (shouldPrune) {
        prunedAny = true
      }
      else {
        Object.defineProperty(originalComponent, key, {
          value: val,
          enumerable: true,
          writable: true,
          configurable: true,
        })
        if (
          originalImports.rawComponent
          && Object.hasOwn(originalImports.rawComponent, key)
          && !Object.hasOwn(imports.component, key)
        ) {
          Object.defineProperty(survivingRawComponent, key, {
            value: originalImports.rawComponent[key],
            enumerable: true,
            writable: true,
            configurable: true,
          })
        }
      }
    }
  }

  if (originalImports?.directive && originalImports.rawDirective) {
    for (const key of Object.keys(originalImports.directive)) {
      if (
        Object.hasOwn(originalImports.rawDirective, key)
        && !Object.hasOwn(imports.directive, key)
      ) {
        Object.defineProperty(survivingRawDirective, key, {
          value: originalImports.rawDirective[key],
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
    }
  }

  if (
    Object.keys(imports.component).length === 0
    && Object.keys(imports.directive).length === 0
    && extraComponentMembers.length === 0
    && extraDirectiveMembers.length === 0
    && !prunedAny
    && !forceWriteEmpty
  ) {
    return undefined
  }

  const mergedComponent = createNullMap(originalComponent)
  for (const [key, val] of Object.entries(imports.component)) {
    Object.defineProperty(mergedComponent, key, {
      value: val,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  const mergedDirective = createNullMap(originalImports?.directive)
  for (const [key, val] of Object.entries(imports.directive)) {
    Object.defineProperty(mergedDirective, key, {
      value: val,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }

  const tsxComponentDeclarations = Object.entries(mergedComponent)
    .filter(([name]) => isValidTsxGlobalIdentifier(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, val]) => `const ${name}: ${val}`)

  const declarations = {
    component: [...stringifyDeclarationImports(mergedComponent, survivingRawComponent), ...extraComponentMembers],
    directive: [...stringifyDeclarationImports(mergedDirective, survivingRawDirective), ...extraDirectiveMembers],
  }

  let code = `/* eslint-disable */
// @ts-nocheck
// biome-ignore lint: disable
// oxlint-disable
// ------
// Generated by valaxy
// Read more: https://github.com/vuejs/core/pull/3399
${ctx.options.dtsTsx ? `import { GlobalComponents } from 'vue'\n` : ''}
export {}

/* prettier-ignore */
declare module 'vue' {`

  if (declarations.component.length > 0) {
    code += `
  export interface GlobalComponents {
    ${declarations.component.join('\n    ')}
  }`
  }
  if (declarations.directive.length > 0) {
    code += `
  export interface GlobalDirectives {
    ${declarations.directive.join('\n    ')}
  }`
  }
  code += '\n}\n'

  if (ctx.options.dtsTsx && tsxComponentDeclarations.length > 0) {
    code += `
// For TSX support
declare global {
  ${tsxComponentDeclarations.join('\n  ')}
}`
  }

  return code
}

const pathWriteQueues = new Map<string, Promise<void>>()
let tempFileCounter = 0

function withPathLock<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const absPath = resolve(filePath)
  const key = normalize(resolve(realpathPrefix(dirname(absPath)), basename(absPath)))
  const prev = pathWriteQueues.get(key) ?? Promise.resolve()
  const run = prev.catch(() => {}).then(task)
  const settled = run.then(() => undefined, () => undefined)
  pathWriteQueues.set(key, settled)
  return run.finally(() => {
    if (pathWriteQueues.get(key) === settled)
      pathWriteQueues.delete(key)
  })
}

async function writeTextFileAtomic(filePath: string, content: string): Promise<void> {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })
  tempFileCounter += 1
  const tmpPath = `${filePath}.${process.pid}.${tempFileCounter}.tmp`
  try {
    await writeFile(tmpPath, content, 'utf-8')
    await rename(tmpPath, filePath)
  }
  catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {})
    throw error
  }
}

export async function writeDeclaration(
  ctx: DeclarationContextState,
  filepath: string,
  removeUnused = false,
): Promise<void> {
  await withPathLock(filepath, async () => {
    const originalContent = existsSync(filepath) ? await readFile(filepath, 'utf-8') : ''
    const parsedOriginal = originalContent ? parseDeclaration(originalContent) : undefined
    const hasExistingEntries = Boolean(
      parsedOriginal
      && (Object.keys(parsedOriginal.component || {}).length > 0 || Object.keys(parsedOriginal.directive || {}).length > 0),
    )
    const code = getDeclaration(
      ctx,
      filepath,
      removeUnused ? undefined : parsedOriginal,
      removeUnused && hasExistingEntries,
    )
    if (!code)
      return
    if (code !== originalContent)
      await writeTextFileAtomic(filepath, code)
  })
}

interface DumpedComponentEntry {
  name: string
  as?: string
  from: string
}

function getDumpedEntryKey(entry: DumpedComponentEntry): string {
  return entry.as || `${entry.from}:${entry.name}`
}

function isDumpedComponentEntry(value: unknown): value is DumpedComponentEntry {
  return typeof value === 'object'
    && value !== null
    && typeof (value as DumpedComponentEntry).name === 'string'
    && typeof (value as DumpedComponentEntry).from === 'string'
}

export async function writeComponentsJson(
  ctx: DeclarationContextState,
  removeUnused = false,
): Promise<void> {
  const jsonPath = ctx.dumpComponentsInfoPath
  if (!jsonPath)
    return

  await withPathLock(jsonPath, async () => {
    const originalContent = existsSync(jsonPath) ? await readFile(jsonPath, 'utf-8') : ''
    const merged = new Map<string, DumpedComponentEntry>()

    if (!removeUnused && originalContent) {
      try {
        const parsed = JSON.parse(originalContent)
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (!isDumpedComponentEntry(item))
              continue
            const entryName = item.as || item.name
            const prunedFroms = ctx.prunedCustomDeclarations.get(entryName)
            if (prunedFroms && (prunedFroms.has(null) || prunedFroms.has(item.from)))
              continue
            merged.set(getDumpedEntryKey(item), {
              name: item.name,
              ...(item.as !== undefined ? { as: item.as } : {}),
              from: item.from,
            })
          }
        }
      }
      catch {
        // Ignore malformed existing JSON and regenerate cleanly.
      }
    }

    const currentEntries: DumpedComponentEntry[] = [
      ...Object.values({
        ...ctx.componentCustomMap,
        ...ctx.componentNameMap,
      }).map(({ name, as, from }) => ({
        name: name || 'default',
        ...(as !== undefined ? { as } : {}),
        from,
      })),
      ...resolveTypeImports(ctx.options.types).map(({ name, as, from }) => ({
        name: name || 'default',
        ...(as !== undefined ? { as } : {}),
        from,
      })),
    ]

    for (const entry of currentEntries)
      merged.set(getDumpedEntryKey(entry), entry)

    const sorted = Array.from(merged.values()).sort((a, b) =>
      (a.as || a.name).localeCompare(b.as || b.name) || a.from.localeCompare(b.from),
    )

    const nextContent = JSON.stringify(sorted, null, 2)
    if (!existsSync(jsonPath) || nextContent !== originalContent)
      await writeTextFileAtomic(jsonPath, nextContent)
  })
}
