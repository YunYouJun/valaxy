import type { ThemeConfig } from '../types'

export function resolvePostType(types: ThemeConfig['types'], type?: string) {
  if (!type)
    return undefined
  return Object.hasOwn(types, type) ? types[type] : types.link
}
