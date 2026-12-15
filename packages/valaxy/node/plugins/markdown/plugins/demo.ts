import type { ComponentsPluginAPI } from '../../components'
import type { MarkdownRenderer } from '../renderer'
import { readFileSync } from 'node:fs'
import { mapRenderResult } from './async-utils'

type ComponentMap = ComponentsPluginAPI['getComponentNameMap']

type DemoResolution = { name: string, file: string } | { code: string, message: string, hint: string }

export function resolveDemo(content: string, components: ComponentMap): DemoResolution {
  const name = content.trim()
  if (!/^[A-Z]\w*$/.test(name) || name === 'ValaxyDemo') {
    return {
      code: 'demo-invalid',
      message: 'Expected one Vue component name in the demo block.',
      hint: 'Use a PascalCase name such as DemoCounter, without tags, paths or props. ValaxyDemo is the reserved wrapper.',
    }
  }

  const file = components()[name]?.from
  if (!file?.endsWith('.vue')) {
    return {
      code: 'demo-missing',
      message: `Cannot resolve demo component "${name}".`,
      hint: `Run valaxy inspect --components --json to check the registered name, or create components/${name}.vue.`,
    }
  }
  return { name, file }
}

export function demoPlugin(md: MarkdownRenderer, components?: ComponentMap) {
  const fence = md.renderer.rules.fence!
  md.renderer.rules.fence = (...args) => {
    const [tokens, index, , env] = args
    const token = tokens[index]
    if (token.info.trim() !== 'demo')
      return fence(...args)

    // Excerpts, RSS and search don't mount Vue components or publish their source.
    if (!components)
      return ''

    const demo = resolveDemo(token.content, components)
    if ('code' in demo)
      throw new Error(`[${demo.code}] ${env.id}:${(token.map?.[0] ?? 0) + 1} ${demo.message} ${demo.hint}`)

    env.demoFiles?.push(demo.file)
    token.content = readFileSync(demo.file, 'utf8')
    token.info = 'vue'
    return mapRenderResult(fence(...args), source =>
      `<ValaxyDemo name="${demo.name}"><${demo.name} /><template #source>${source}</template></ValaxyDemo>\n`)
  }
}
