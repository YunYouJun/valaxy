import type { ElementNode, TemplateChildNode } from '@vue/compiler-dom'
import type { TypeChecker } from 'typescript'
import type { ComponentMeta, PropertyMeta } from 'vue-component-meta'
import type { ComponentsPluginAPI } from '../plugins/components'
import type { ContentDiagnostic } from './types'
import { componentPlugin } from '@mdit-vue/plugin-component'
import { ElementTypes, NodeTypes, parse } from '@vue/compiler-dom'
import { camelize, isKnownHtmlAttr, isReservedProp, toHandlerKey } from '@vue/shared'
import Fuse from 'fuse.js'
import { createComponentChecker } from '../plugins/components/metadata'
import { pascalCase } from '../plugins/components/utils'
import { resolveDemo } from '../plugins/markdown/plugins/demo'
import { createMarkdownEngine } from '../plugins/markdown/renderer'
import { checkPropValue } from './vue-props'

type Registry = ComponentsPluginAPI['getComponentNameMap']

const markdown = createMarkdownEngine({ html: true })
markdown.use(componentPlugin as unknown as (md: typeof markdown) => void)

// Keep Vue tags at their Markdown line numbers, excluding code fences, inline
// code, escaped tags and prose. No project rendering hooks or scripts run here.
function templateSource(content: string, registry: Registry) {
  const originals = content.split(/\r?\n/)
  const lines = originals.map(() => '')
  const unmapped = new Set<number>()
  const demos = new Map<number, string>()
  for (const token of markdown.parse(content, {})) {
    if (!token.map)
      continue
    let line = token.map[0]
    // A demo mounts its entry component without any props.
    if (token.type === 'fence' && token.info.trim() === 'demo') {
      const demo = resolveDemo(token.content, registry)
      if ('name' in demo) {
        demos.set(line, originals.slice(line, token.map[1]).join('\n'))
        lines[line] = `<${demo.name} />`
      }
    }
    if (token.type !== 'inline' && token.type !== 'html_block' && token.type !== 'html_inline')
      continue
    const children = token.children ?? [token]
    for (const child of children) {
      if (child.type === 'html_block' || child.type === 'html_inline') {
        for (const [offset, text] of child.content.split('\n').entries()) {
          if (!text)
            continue
          // Preserve columns across prose and list markers. Identical text
          // may also appear inside inline code, so never edit ambiguous lines.
          const row = line + offset
          const original = originals[row]
          if (original === undefined)
            continue
          const index = original.indexOf(text)
          if (index < lines[row].length || index !== original.lastIndexOf(text))
            unmapped.add(row)
          lines[row] = lines[row].padEnd(index) + text
        }
      }
      if (child.type === 'softbreak' || child.type === 'hardbreak')
        line++
      else
        line += child.content.split('\n').length - 1
    }
  }
  return { lines, unmapped, demos, originals }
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

function sourcePosition(raw: string, content: string, unmapped: Set<number>) {
  if (!raw.endsWith(content))
    return () => undefined
  const starts = [raw.length - content.length]
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '\n')
      starts.push(starts[0] + i + 1)
  }
  return (attr: ElementNode['props'][number]) => {
    const { line, column } = attr.loc.start
    const start = starts[line - 1] + column - 1
    if (!unmapped.has(line - 1) && raw.startsWith(attr.loc.source, start))
      return { column, start }
  }
}

function checkProps(node: ElementNode, name: string, props: PropertyMeta[], offset: number, diagnostics: ContentDiagnostic[], checker: TypeChecker, locate: ReturnType<typeof sourcePosition>) {
  const declared = new Map(props.map(prop => [prop.name, prop]))
  const values = new Map<string, ElementNode['props'][number] | null>()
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
    if (declared.has(prop)) {
      values.set(prop, values.has(prop) ? null : attr)
      continue
    }
    if (isReservedProp(prop) || isKnownHtmlAttr(key) || /^(?:data-|aria-|on[A-Z])/.test(key))
      continue
    diagnostics.push({
      code: 'vue-unknown-prop',
      component: name,
      prop,
      severity: 'warning',
      line: offset + attr.loc.start.line,
      message: `<${name}> does not declare "${key}" as a prop.`,
      hint: `Check valaxy inspect --component ${name} --json. This attribute may fall through to the root element.`,
    })
  }
  if (dynamic)
    return
  for (const prop of props) {
    if (prop.global)
      continue
    const attr = values.get(prop.name)
    if (attr) {
      const diagnostic = checkPropValue(checker, name, prop, attr, offset + attr.loc.start.line, locate(attr))
      if (diagnostic)
        diagnostics.push(diagnostic)
    }
    if (prop.required && !values.has(prop.name)) {
      diagnostics.push({
        code: 'vue-missing-prop',
        component: name,
        prop: prop.name,
        expected: prop.type,
        severity: 'error',
        line: offset + node.loc.start.line,
        message: `<${name}> requires the "${prop.name}" prop.`,
        hint: `Pass "${prop.name}" with type ${prop.type}.`,
      })
    }
  }
}

function checkListenersAndSlots(node: ElementNode, name: string, meta: ComponentMeta, offset: number, diagnostics: ContentDiagnostic[], native: Set<string>) {
  function checkSlot(element: ElementNode) {
    for (const attr of element.props) {
      if (attr.type !== NodeTypes.DIRECTIVE || attr.name !== 'slot')
        continue
      if (attr.arg && (attr.arg.type !== NodeTypes.SIMPLE_EXPRESSION || !attr.arg.isStatic))
        continue
      const slot = attr.arg?.content ?? 'default'
      const slots = meta.slots.map(item => item.name)
      if (slots.includes(slot))
        continue
      diagnostics.push({
        code: 'vue-unknown-slot',
        component: name,
        slot,
        severity: 'warning',
        line: offset + attr.loc.start.line,
        message: `<${name}> does not declare a "${slot}" slot.`,
        hint: slots.length ? `Available slots: ${slots.join(', ')}.` : 'Check for dynamic slots or forwarding in the component.',
      })
    }
  }

  for (const attr of node.props) {
    if (attr.type !== NodeTypes.DIRECTIVE || attr.name !== 'on' || attr.arg?.type !== NodeTypes.SIMPLE_EXPRESSION || !attr.arg.isStatic)
      continue
    const event = attr.arg.content
    const key = camelize(event)
    if (native.has(event) || event.startsWith('vue:') || meta.props.some(prop => prop.name === toHandlerKey(key)))
      continue
    const events = meta.events.map(item => item.name)
    if (events.some(item => camelize(item) === key))
      continue
    diagnostics.push({
      code: 'vue-unknown-event',
      component: name,
      event,
      severity: 'warning',
      line: offset + attr.loc.start.line,
      message: `<${name}> does not declare the "${event}" event.`,
      hint: events.length ? `Declared events: ${events.join(', ')}. Check listener fallthrough.` : 'Check listener fallthrough or forwarding in the component.',
    })
  }
  checkSlot(node)
  for (const child of node.children) {
    if (child.type === NodeTypes.ELEMENT && child.tag === 'template')
      checkSlot(child)
  }
}

export async function parseVueUsage(content: string, registry: Registry) {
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
  const { lines, unmapped, demos, originals } = templateSource(content, registry)
  visit(parse(lines.join('\n'), { onError: () => {} }).children)
  const local = nodes.length && scripts.length ? await localBindings(scripts.join('\n')) : new Set<string>()
  return { nodes, local, unmapped, demos, originals }
}

export async function checkVueComponents(raw: string, content: string, offset: number, root: string, registry: Registry, getChecker = createComponentChecker) {
  const diagnostics: ContentDiagnostic[] = []
  const { nodes, local, unmapped } = await parseVueUsage(content, registry)
  if (!nodes.length)
    return diagnostics

  const locate = sourcePosition(raw, content, unmapped)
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

  const checker = await getChecker(root, [...files.keys()])
  const types = checker.getProgram()!.getTypeChecker()
  const { SymbolFlags } = await import('typescript')
  const dom = types.resolveName('HTMLElementEventMap', undefined, SymbolFlags.Type, false)
  const native = new Set(dom && types.getDeclaredTypeOfSymbol(dom).getProperties().map(prop => prop.name))
  for (const [file, uses] of files) {
    try {
      const meta = checker.getComponentMeta(file)
      if (!meta.type)
        throw new Error('Unresolved component')
      const props = meta.props
      for (const node of uses) {
        const name = pascalCase(node.tag)
        checkProps(node, name, props, offset, diagnostics, types, locate)
        checkListenersAndSlots(node, name, meta, offset, diagnostics, native)
      }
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
