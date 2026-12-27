import type { PluginOption } from 'vite'
import type { ResolvedValaxyOptions } from '../node/types'
import { createComponentsPlugin } from '../node/plugins/components'
import { siteComponentOptions } from '../node/plugins/components/site'
import { createCoverComponentsPlugin } from '../node/plugins/coverComponents'
import { createUnocssPlugin } from '../node/plugins/unocss'

/** Build-time dependencies for the precompiled article shell only. */
export async function createPreviewPlugins(options: ResolvedValaxyOptions): Promise<PluginOption[]> {
  return [
    createComponentsPlugin({ ...siteComponentOptions(options), dts: false }),
    createCoverComponentsPlugin([]),
    await createUnocssPlugin(options),
  ]
}
