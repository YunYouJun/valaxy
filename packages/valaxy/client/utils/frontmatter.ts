import type { PostFrontMatter } from '../../types'

const SENSITIVE_DEFAULT_KEYS = new Set(['password', 'gallery_password'])

/**
 * Merge global `siteConfig.frontmatter` defaults underneath explicit per-page
 * frontmatter values. Sensitive keys are never copied from defaults, and
 * `undefined` page properties do not override defaults.
 */
export function mergeFrontmatterDefaults<FM extends Record<string, any> = Record<string, any>>(
  defaults: Record<string, any> | undefined,
  frontmatter: Partial<PostFrontMatter & FM> | undefined,
): Partial<PostFrontMatter & FM> {
  const merged: Record<string, any> = {}
  if (defaults) {
    for (const [key, value] of Object.entries(defaults)) {
      if (SENSITIVE_DEFAULT_KEYS.has(key) || value === undefined)
        continue
      merged[key] = value
    }
  }
  if (frontmatter) {
    for (const [key, value] of Object.entries(frontmatter)) {
      if (value !== undefined)
        merged[key] = value
    }
  }
  return merged as Partial<PostFrontMatter & FM>
}
