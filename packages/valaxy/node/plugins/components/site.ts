import type { ResolvedValaxyOptions } from '../../types'
import { resolve } from 'pathe'
import { ComponentsContext } from './context'

export function siteComponentDirs(options: ResolvedValaxyOptions) {
  return options.roots.flatMap(root => root === options.userRoot
    ? [resolve(root, 'src/components'), resolve(root, 'components')]
    : [resolve(root, 'components')])
}

export function siteComponentOptions(options: ResolvedValaxyOptions) {
  return {
    extensions: ['vue', 'md'],

    // The production Vue compiler can inline a Markdown template into its TypeScript script module.
    include: [/\.(?:vue|md)(?:$|\?vue)/],
    // Installed themes and core components may live in node_modules.
    exclude: [/[\\/]\.git[\\/]/, /[\\/]\.exclude[\\/]/],

    // Later roots take precedence (core, theme, addons, site).
    allowOverrides: true,
    dirs: siteComponentDirs(options),

    ...options.config.components,
  }
}

// CLI/MCP inspections have no Vite server. Scan on demand without writing declarations.
export function scanSiteComponents(options: ResolvedValaxyOptions) {
  const context = new ComponentsContext(siteComponentOptions(options))
  context.setRoot(options.clientRoot, !options.config.vite?.resolve?.preserveSymlinks)
  context.searchGlob()
  return context.componentNameMap
}
