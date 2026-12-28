import type { MarkdownRenderer } from '../node/plugins/markdown/renderer'

export type PreviewComponentRules = Record<string, { props: Record<string, string[]> }>

export interface PreviewComponentNode {
  name: string
  props: Record<string, string>
  content: string
}

/** A deliberately small grammar: PascalCase, enumerated literal props, plain text slot. */
export function setupComponentTokens(md: MarkdownRenderer, registry: PreviewComponentRules) {
  md.inline.ruler.before('html_inline', 'preview_component', (state, silent) => {
    if (state.src[state.pos] !== '<')
      return false
    const start = state.pos
    const source = state.src.slice(start, Math.min(state.posMax, start + 4096))
    const match = /^<([A-Z]\w*)\b([^<>\n]*)>/.exec(source)
    if (!match || !Object.hasOwn(registry, match[1]))
      return false

    const [open, name, raw] = match
    const selfClosing = raw.endsWith('/')
    let rest = (selfClosing ? raw.slice(0, -1) : raw).trimEnd()
    const props: Record<string, string> = {}
    const rules = registry[name].props
    while (rest) {
      const pair = /^\s+([\w-]+)=(?:"([^"]*)"|'([^']*)')/.exec(rest)
      if (!pair)
        return false
      const key = pair[1]
      const value = pair[2] ?? pair[3]
      if (!Object.hasOwn(rules, key) || Object.hasOwn(props, key) || !rules[key].includes(value))
        return false
      props[key] = value
      rest = rest.slice(pair[0].length)
    }
    let length = open.length
    let content = ''
    if (!selfClosing) {
      const close = `</${name}>`
      const end = source.indexOf(close, length)
      if (end === -1)
        return false
      content = source.slice(length, end)
      if (/[<>\n]|\{\{/.test(content))
        return false
      length = end + close.length
    }
    if (!silent) {
      const token = state.push('preview_component', 'span', 0)
      token.meta = { name, props, content }
      token.content = content
    }
    state.pos += length
    return true
  })
  md.renderer.rules.preview_component = (tokens, index, _, env) => {
    const id = env.components.push(tokens[index].meta) - 1
    return `<span data-preview-component="${id}"></span>`
  }
}
