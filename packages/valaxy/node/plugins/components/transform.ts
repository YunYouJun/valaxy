/**
 * Vue 3 render helper transform (`_resolveComponent` / `_resolveDirective`).
 * Derived from `unplugin-vue-components` (MIT, Copyright (c) 2020-PRESENT Anthony Fu).
 */
import type { TransformResult } from 'vite'
import type { ComponentInfo, ResolvedComponentsOptions } from './types'
import createDebug from 'debug'
import MagicString from 'magic-string'
import { parseAst } from 'vite'
import { DISABLE_COMMENT, pascalCase, stringifyComponentImport } from './utils'

const debugComponent = createDebug('valaxy:components:transform:component')
const debugDirective = createDebug('valaxy:components:transform:directive')
const debugTransformer = createDebug('valaxy:components:transformer')

export interface TransformContext {
  options: ResolvedComponentsOptions
  sourcemap: boolean
  searchGlob: () => void
  normalizePath: (path: string) => string
  updateUsageMap: (path: string, names: string[]) => void
  findComponent: (name: string, type: 'component' | 'directive', excludePaths?: string[]) => Promise<ComponentInfo | undefined>
}

interface ResolveCallMatch {
  kind: 'component' | 'directive'
  rawName: string
  start: number
  end: number
}

interface AstNode {
  type: string
  start?: number
  end?: number
  [key: string]: unknown
}

function isAstNode(value: unknown): value is AstNode {
  return typeof value === 'object' && value !== null && typeof (value as AstNode).type === 'string'
}

function isVueRuntimeSource(source: string): boolean {
  return source === 'vue'
    || source === '@vue/runtime-core'
    || source === '@vue/runtime-dom'
    || source.startsWith('vue/')
    || source.startsWith('@vue/runtime-core/')
    || source.startsWith('@vue/runtime-dom/')
}

function collectPatternIdentifiers(pattern: unknown, out: Set<string>): void {
  if (!isAstNode(pattern))
    return
  switch (pattern.type) {
    case 'Identifier':
      if (typeof pattern.name === 'string')
        out.add(pattern.name)
      break
    case 'ObjectPattern':
      if (Array.isArray(pattern.properties)) {
        for (const prop of pattern.properties) {
          if (isAstNode(prop))
            collectPatternIdentifiers(prop.type === 'RestElement' ? prop.argument : prop.value, out)
        }
      }
      break
    case 'ArrayPattern':
      if (Array.isArray(pattern.elements)) {
        for (const el of pattern.elements)
          collectPatternIdentifiers(el, out)
      }
      break
    case 'RestElement':
      collectPatternIdentifiers(pattern.argument, out)
      break
    case 'AssignmentPattern':
      collectPatternIdentifiers(pattern.left, out)
      break
  }
}

function collectStatementVarBindings(node: unknown, out: Set<string>, stopAtFunctions = true): void {
  if (!isAstNode(node))
    return
  if (stopAtFunctions && (
    node.type === 'FunctionDeclaration'
    || node.type === 'FunctionExpression'
    || node.type === 'ArrowFunctionExpression'
    || node.type === 'ClassDeclaration'
    || node.type === 'ClassExpression'
  )) {
    return
  }

  if (node.type === 'VariableDeclaration' && node.kind === 'var' && Array.isArray(node.declarations)) {
    for (const decl of node.declarations) {
      if (isAstNode(decl))
        collectPatternIdentifiers(decl.id, out)
    }
    return
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end')
      continue
    if (Array.isArray(value)) {
      for (const item of value)
        collectStatementVarBindings(item, out, stopAtFunctions)
    }
    else if (isAstNode(value)) {
      collectStatementVarBindings(value, out, stopAtFunctions)
    }
  }
}

function collectBlockLexicalBindings(statements: unknown[], out: Set<string>): void {
  for (const rawStmt of statements) {
    if (!isAstNode(rawStmt))
      continue
    const stmt = (rawStmt.type === 'ExportNamedDeclaration' || rawStmt.type === 'ExportDefaultDeclaration') && isAstNode(rawStmt.declaration)
      ? rawStmt.declaration
      : rawStmt
    if (stmt.type === 'VariableDeclaration' && stmt.kind !== 'var' && Array.isArray(stmt.declarations)) {
      for (const decl of stmt.declarations) {
        if (isAstNode(decl))
          collectPatternIdentifiers(decl.id, out)
      }
    }
    else if (
      (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration')
      && isAstNode(stmt.id)
      && typeof stmt.id.name === 'string'
    ) {
      out.add(stmt.id.name)
    }
  }
}

function scanResolveCallsAst(
  code: string,
  includeDirectives: boolean,
  transformerUserResolveFunctions: boolean,
): { calls: ResolveCallMatch[], usedIdentifiers: Set<string> } | null {
  let program: AstNode
  try {
    program = parseAst(code) as unknown as AstNode
  }
  catch {
    return null
  }

  const usedIdentifiers = new Set<string>()
  const vueComponentBindings = new Set<string>()
  const vueDirectiveBindings = new Set<string>()
  const vueNamespaces = new Set<string>()
  const nonVueModuleBindings = new Set<string>()

  const body = Array.isArray(program.body) ? program.body : []
  for (const stmt of body) {
    if (!isAstNode(stmt) || stmt.type !== 'ImportDeclaration')
      continue
    const sourceNode = stmt.source
    const source = isAstNode(sourceNode) && typeof sourceNode.value === 'string' ? sourceNode.value : ''
    const isVue = isVueRuntimeSource(source)
    const specifiers = Array.isArray(stmt.specifiers) ? stmt.specifiers : []

    for (const spec of specifiers) {
      if (!isAstNode(spec))
        continue
      const localNode = spec.local
      const localName = isAstNode(localNode) && typeof localNode.name === 'string' ? localNode.name : ''
      if (!localName)
        continue

      if (!isVue) {
        nonVueModuleBindings.add(localName)
        continue
      }

      if (spec.type === 'ImportNamespaceSpecifier') {
        vueNamespaces.add(localName)
      }
      else if (spec.type === 'ImportSpecifier') {
        const importedNode = spec.imported
        const importedName = isAstNode(importedNode)
          ? (typeof importedNode.name === 'string' ? importedNode.name : (typeof importedNode.value === 'string' ? importedNode.value : ''))
          : ''
        if (importedName === 'resolveComponent')
          vueComponentBindings.add(localName)
        else if (importedName === 'resolveDirective')
          vueDirectiveBindings.add(localName)
        else
          nonVueModuleBindings.add(localName)
      }
      else {
        nonVueModuleBindings.add(localName)
      }
    }
  }

  // Root lexical + `var` bindings for module/function top-level statements (except imports already classified above).
  const rootBindings = new Set<string>(nonVueModuleBindings)
  collectBlockLexicalBindings(body, rootBindings)
  collectStatementVarBindings(program, rootBindings, true)

  const scopeStack: Array<Set<string>> = [rootBindings]
  const calls: ResolveCallMatch[] = []

  const isShadowed = (name: string): boolean => {
    for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
      if (scopeStack[i].has(name))
        return true
    }
    return false
  }

  const classifyCall = (node: AstNode): { kind: 'component' | 'directive', rawName: string } | null => {
    const args = Array.isArray(node.arguments) ? node.arguments : []
    if (args.length !== 1 || !isAstNode(args[0]) || args[0].type !== 'Literal' || typeof args[0].value !== 'string')
      return null

    const rawName = args[0].value
    if (!rawName || rawName.startsWith('_'))
      return null

    const callee = node.callee
    if (!isAstNode(callee))
      return null

    if (callee.type === 'Identifier' && typeof callee.name === 'string') {
      const fnName = callee.name
      if (isShadowed(fnName))
        return null

      if (vueComponentBindings.has(fnName)) {
        if (transformerUserResolveFunctions || fnName.startsWith('_'))
          return { kind: 'component', rawName }
        return null
      }
      if (includeDirectives && vueDirectiveBindings.has(fnName)) {
        if (transformerUserResolveFunctions || fnName.startsWith('_'))
          return { kind: 'directive', rawName }
        return null
      }
      return null
    }

    if (
      callee.type === 'MemberExpression'
      && !callee.computed
      && isAstNode(callee.object)
      && callee.object.type === 'Identifier'
      && typeof callee.object.name === 'string'
      && isAstNode(callee.property)
      && callee.property.type === 'Identifier'
      && typeof callee.property.name === 'string'
      && vueNamespaces.has(callee.object.name)
      && !isShadowed(callee.object.name)
    ) {
      const prop = callee.property.name
      if (prop === 'resolveComponent' && (transformerUserResolveFunctions || callee.object.name.startsWith('_')))
        return { kind: 'component', rawName }
      if (includeDirectives && prop === 'resolveDirective' && (transformerUserResolveFunctions || callee.object.name.startsWith('_')))
        return { kind: 'directive', rawName }
    }

    return null
  }

  const walk = (node: unknown): void => {
    if (!isAstNode(node))
      return

    if (node.type === 'Identifier' && typeof node.name === 'string')
      usedIdentifiers.add(node.name)

    if (node.type === 'CallExpression' && typeof node.start === 'number' && typeof node.end === 'number') {
      const matched = classifyCall(node)
      if (matched) {
        calls.push({
          ...matched,
          start: node.start,
          end: node.end,
        })
      }
    }

    let pushedScope = false
    if (
      node.type === 'FunctionDeclaration'
      || node.type === 'FunctionExpression'
      || node.type === 'ArrowFunctionExpression'
    ) {
      const fnScope = new Set<string>()
      if ((node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') && isAstNode(node.id) && typeof node.id.name === 'string')
        fnScope.add(node.id.name)
      if (Array.isArray(node.params)) {
        for (const param of node.params)
          collectPatternIdentifiers(param, fnScope)
      }
      if (isAstNode(node.body)) {
        collectStatementVarBindings(node.body, fnScope, true)
        if (node.body.type === 'BlockStatement' && Array.isArray(node.body.body))
          collectBlockLexicalBindings(node.body.body, fnScope)
      }
      scopeStack.push(fnScope)
      pushedScope = true
    }
    else if (node.type === 'BlockStatement' && Array.isArray(node.body)) {
      const blockScope = new Set<string>()
      collectBlockLexicalBindings(node.body, blockScope)
      if (blockScope.size > 0) {
        scopeStack.push(blockScope)
        pushedScope = true
      }
    }
    else if (node.type === 'SwitchStatement' && Array.isArray(node.cases)) {
      const switchScope = new Set<string>()
      for (const caseNode of node.cases) {
        if (isAstNode(caseNode) && Array.isArray(caseNode.consequent))
          collectBlockLexicalBindings(caseNode.consequent, switchScope)
      }
      if (switchScope.size > 0) {
        scopeStack.push(switchScope)
        pushedScope = true
      }
    }
    else if (node.type === 'CatchClause') {
      const catchScope = new Set<string>()
      collectPatternIdentifiers(node.param, catchScope)
      if (catchScope.size > 0) {
        scopeStack.push(catchScope)
        pushedScope = true
      }
    }
    else if (
      (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement')
      && isAstNode(node.type === 'ForStatement' ? node.init : node.left)
    ) {
      const loopInit = node.type === 'ForStatement' ? node.init : node.left
      if (isAstNode(loopInit) && loopInit.type === 'VariableDeclaration' && loopInit.kind !== 'var' && Array.isArray(loopInit.declarations)) {
        const loopScope = new Set<string>()
        for (const decl of loopInit.declarations) {
          if (isAstNode(decl))
            collectPatternIdentifiers(decl.id, loopScope)
        }
        if (loopScope.size > 0) {
          scopeStack.push(loopScope)
          pushedScope = true
        }
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (key === 'type' || key === 'start' || key === 'end')
        continue
      if (Array.isArray(value)) {
        for (const item of value)
          walk(item)
      }
      else if (isAstNode(value)) {
        walk(value)
      }
    }

    if (pushedScope)
      scopeStack.pop()
  }

  walk(program)
  return { calls, usedIdentifiers }
}

function allocateVarName(prefix: string, usedIdentifiers: Set<string>, counter: { value: number }): string {
  while (usedIdentifiers.has(`${prefix}${counter.value}`))
    counter.value += 1
  const name = `${prefix}${counter.value}`
  usedIdentifiers.add(name)
  counter.value += 1
  return name
}

export function createTransformer(ctx: TransformContext) {
  return async (code: string, id: string, path: string): Promise<TransformResult | null> => {
    const mayHaveComponent = code.includes('resolveComponent')
    const mayHaveDirective = Boolean(ctx.options.directives && code.includes('resolveDirective'))
    if (!mayHaveComponent && !mayHaveDirective)
      return null

    const parsed = scanResolveCallsAst(
      code,
      Boolean(ctx.options.directives),
      ctx.options.transformerUserResolveFunctions,
    )
    if (!parsed)
      return null

    ctx.searchGlob()
    const sfcPath = ctx.normalizePath(path)
    debugTransformer(sfcPath)

    const s = new MagicString(code)
    const componentCounter = { value: 0 }
    const directiveCounter = { value: 0 }
    let componentResolved = 0
    let directiveResolved = 0

    for (const call of parsed.calls) {
      if (call.kind === 'component') {
        debugComponent(`| ${call.rawName}`)
        const name = pascalCase(call.rawName)
        ctx.updateUsageMap(sfcPath, [name])
        const component = await ctx.findComponent(name, 'component', [sfcPath])
        if (!component)
          continue
        const varName = allocateVarName('__valaxy_components_', parsed.usedIdentifiers, componentCounter)
        s.prepend(`${stringifyComponentImport({ ...component, as: varName }, ctx.options)};\n`)
        s.overwrite(call.start, call.end, varName)
        componentResolved += 1
      }
      else {
        debugDirective(`| ${call.rawName}`)
        const name = `v${pascalCase(call.rawName)}`
        ctx.updateUsageMap(sfcPath, [name])
        const directive = await ctx.findComponent(name, 'directive', [sfcPath])
        if (!directive)
          continue
        const varName = allocateVarName('__valaxy_directives_', parsed.usedIdentifiers, directiveCounter)
        s.prepend(`${stringifyComponentImport({ ...directive, as: varName }, ctx.options)};\n`)
        s.overwrite(call.start, call.end, varName)
        directiveResolved += 1
      }
    }

    debugComponent(`^ (${componentResolved})`)
    if (ctx.options.directives)
      debugDirective(`^ (${directiveResolved})`)

    if (!s.hasChanged())
      return null

    s.prepend(DISABLE_COMMENT)

    return {
      code: s.toString(),
      map: (ctx.sourcemap
        ? s.generateMap({
            source: id,
            file: id,
            includeContent: true,
            hires: 'boundary',
          })
        : null) as TransformResult['map'],
    }
  }
}
