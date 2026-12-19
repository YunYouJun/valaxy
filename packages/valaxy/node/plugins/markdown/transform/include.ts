import type { ResolvedValaxyOptions } from '../../../types'
import type { MarkdownEnv } from '../env'
import type { MarkdownRenderer } from '../renderer'
import { logger } from '../../../logger'
import { resolveMarkdownIncludes } from '../utils/processInclude'

// Source locations are only needed while rendering, never in cached page data.
const includeOrigins = new WeakMap<MarkdownEnv, ReturnType<typeof resolveMarkdownIncludes>['origins']>()

export function getIncludeOrigin(env: MarkdownEnv, row: number) {
  const origins = includeOrigins.get(env)
  if (!origins)
    return
  // Frontmatter is removed by @mdit-vue before token.map is assigned.
  const offset = env.content === undefined ? 0 : origins.length - env.content.split('\n').length
  return origins[offset + row]
}

// Keep dependencies on the render's own environment. HTML comments can be
// stripped by plugins and resolving them after rendering loses nested paths.
export function setupIncludes(md: MarkdownRenderer, options: ResolvedValaxyOptions) {
  const render = md.renderAsync.bind(md)
  const before = options.config.markdown?.transforms?.before
  md.renderAsync = async (source, env: MarkdownEnv = {}) => {
    if (!env.id)
      return render(source, env)
    const { code, dependencies, errors, origins } = resolveMarkdownIncludes(options.userRoot, source, env.id)
    if (errors.length) {
      const message = errors.map(e => `[${e.code}] ${e.file}:${e.line} ${e.message} ${e.hint}`).join('\n')
      if (options.mode === 'build')
        throw new Error(message)
      logger.warn(message)
    }
    if (dependencies.size)
      env.includes = [...dependencies]
    const transformed = await before?.(code, env.id) ?? code
    if (origins.length && transformed === code)
      includeOrigins.set(env, origins)
    return render(transformed, env)
  }
}
