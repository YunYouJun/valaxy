import type { ElementNode, TemplateChildNode } from '@vue/compiler-dom'
import type { PropertyMeta } from 'vue-component-meta'
import type { ComponentsPluginAPI } from '../plugins/components'
import type { ContentDiagnostic } from './types'
import { componentPlugin } from '@mdit-vue/plugin-component'
import { ElementTypes, NodeTypes, parse } from '@vue/compiler-dom'
import { camelize, isKnownHtmlAttr, isReservedProp } from '@vue/shared'
import Fuse from 'fuse.js'
import { createComponentChecker } from '../plugins/components/metadata'
import { pascalCase } from '../plugins/components/utils'
import { resolveDemo } from '../plugins/markdown/plugins/demo'
import { createMarkdownEngine } from '../plugins/markdown/renderer'

type Registry = ComponentsPluginAPI['getComponentNameMap']

const markdown = createMarkdownEngine({ html: true })
markdown.use(componentPlugin as unknown as (md: typeof markdown) => void)

// Keep Vue tags at their Markdown line numbers, excluding code fences, inline
// code, escaped tags and prose. No project rendering hooks or scripts run here.
function templateSource(content: string, registry: Registry) {
  const lines = content.split('\n').fill('')
  for (const token of markdown.parse(content, {})) {
    if (!token.map)
      continue
    let line = token.map[0]
    // A demo mounts its entry component without any props.
    if (token.type === 'fence' && token.info.trim() === 'demo') {
      const demo = resolveDemo(token.content, registry)
      if ('name' in demo)
        lines[line] = `<${demo.name} />`
    }
    if (token.type !== 'inline' && token.type !== 'html_block' && token.type !== 'html_inline')
      continue
    const children = token.children ?? [token]
    for (const child of children) {
      if (child.type === 'html_block' || child.type === 'html_inline') {
        for (const [offset, text] of child.content.split('\n').entries())
          lines[line + offset] += text
      }
      if (child.type === 'softbreak' || child.type === 'hardbreak')
        line++
      else
        line += child.content.split('\n').length - 1
    }
  }
  return lines.join('\n')
}

async function localBindings(script: string) {
  const ts = await import('typescript')
  const names = new Set<string>()
  const source = ts.createSourceFile('page.ts', script, ts.ScriptTarget.Latest)
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause
      if (clause?.name)
        names.add(clause.name.text)
      const bindings = clause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const item of bindings.elements)
          names.add(item.name.text)
      }
    }
    if (ts.isVariableStatement(statement)) {
      for (const item of statement.declarationList.declarations) {
        if (ts.isIdentifier(item.name))
          names.add(item.name.text)
      }
    }
  }
  return names
}

function checkProps(node: ElementNode, name: string, props: PropertyMeta[], offset: number, diagnostics: ContentDiagnostic[]) {
  const declared = new Set(props.map(prop => prop.name))
  const supplied = new Set<string>()
  let dynamic = false
  for (const attr of node.props) {
    let key = attr.name
    if (attr.type === NodeTypes.DIRECTIVE) {
      if (key !== 'bind' && key !== 'model')
        continue
      if (!attr.arg && key === 'model') {
        key = 'modelValue'
      }
      else if (attr.arg?.type === NodeTypes.SIMPLE_EXPRESSION && attr.arg.isStatic) {
        key = attr.arg.content
      }
      else {
        dynamic = true
        continue
      }
    }
    const prop = camelize(key)
    supplied.add(prop)
    if (declared.has(prop) || isReservedProp(prop) || isKnownHtmlAttr(key) || /^(?:data-|aria-|on[A-Z])/.test(key))
      continue
    diagnostics.push({
      code: 'vue-unknown-prop',
      severity: 'warning',
      line: offset + attr.loc.start.line,
      message: `<${name}> does not declare "${key}" as a prop.`,
      hint: `Check valaxy inspect --component ${name} --json. This attribute may fall through to the root element.`,
    })
  }
  if (dynamic)
    return
  for (const prop of props) {
    if (!prop.global && prop.required && !supplied.has(prop.name)) {
      diagnostics.push({
        code: 'vue-missing-prop',
        severity: 'error',
        line: offset + node.loc.start.line,
        message: `<${name}> requires the "${prop.name}" prop.`,
        hint: `Pass "${prop.name}" with type ${prop.type}.`,
      })
    }
  }
}

export async function checkVueComponents(content: string, offset: number, root: string, registry: Registry) {
  const diagnostics: ContentDiagnostic[] = []
  const nodes: ElementNode[] = []
  const scripts: string[] = []
  function visit(children: TemplateChildNode[]) {
    for (const node of children) {
      if (node.type !== NodeTypes.ELEMENT)
        continue
      if (node.tag === 'script')
        scripts.push(node.children.map(child => child.loc.source).join(''))
      if (['script', 'style', 'pre', 'code'].includes(node.tag))
        continue
      if (node.tagType === ElementTypes.COMPONENT)
        nodes.push(node)
      visit(node.children)
    }
  }
  // Markdown fragments can have unbalanced HTML. Leave syntax errors to Vue.
  visit(parse(templateSource(content, registry), { onError: () => {} }).children)
  if (!nodes.length)
    return diagnostics

  const local = scripts.length ? await localBindings(scripts.join('\n')) : new Set<string>()
  const components = registry()
  const files = new Map<string, ElementNode[]>()
  let suggestions: Fuse<string> | undefined
  for (const node of nodes) {
    const name = pascalCase(node.tag)
    if (local.has(name) || ['Component', 'KeepAlive', 'Teleport', 'Suspense', 'Transition', 'TransitionGroup', 'RouterLink', 'RouterView'].includes(name))
      continue
    const file = components[name]?.from
    if (!file) {
      if (/^[A-Z]/.test(node.tag) && !name.startsWith('Lazy')) {
        suggestions ??= new Fuse(Object.keys(components), { threshold: 0.3 })
        const match = suggestions.search(name, { limit: 1 })[0]?.item
        diagnostics.push({
          code: 'vue-unknown-component',
          severity: 'warning',
          line: offset + node.loc.start.line,
          message: `No file-based auto-import found for <${name}>.`,
          hint: match ? `Did you mean <${match}>?` : 'Check spelling with valaxy inspect --components --json, or verify global registration and custom resolvers.',
        })
      }
      continue
    }
    if (file.endsWith('.vue')) {
      const uses = files.get(file) ?? []
      uses.push(node)
      files.set(file, uses)
    }
  }
  if (!files.size)
    return diagnostics

  const checker = await createComponentChecker(root, [...files.keys()])
  for (const [file, uses] of files) {
    try {
      const meta = checker.getComponentMeta(file)
      if (!meta.type)
        throw new Error('Unresolved component')
      const props = meta.props
      for (const node of uses)
        checkProps(node, pascalCase(node.tag), props, offset, diagnostics)
    }
    catch {
      diagnostics.push({
        code: 'vue-metadata-unavailable',
        severity: 'warning',
        line: offset + uses[0].loc.start.line,
        message: `Could not inspect <${uses[0].tag}>.`,
        hint: 'Check the Vue file, its imports and tsconfig.json.',
      })
    }
  }
  return diagnostics.sort((a, b) => (a.line ?? 0) - (b.line ?? 0))
}
