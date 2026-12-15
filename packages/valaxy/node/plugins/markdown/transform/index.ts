import type { Plugin } from 'vite'
import type { StateManager, ValaxyFileInfo } from '../../../app/state'
import type { ResolvedValaxyOptions } from '../../../types'
import type { ComponentsPluginAPI } from '../../components'
import type { MarkdownBase } from '../base'
import type { MarkdownEnv } from '../env'
import type { MarkdownRenderer } from '../renderer'
import Markdown from 'unplugin-vue-markdown/vite'
import { Valaxy } from '../../../app/class'
import { logger } from '../../../logger'
import { getSharedHighlighter } from '../highlighterCache'
import { cacheMarkdownRender } from '../renderCache'
import { defaultCodeTheme, setupMarkdownPageMetadata, setupMarkdownPlugins } from '../setup'
import { createTransformIncludes } from './include'
import { matterOptions } from './matter'
import { sanitizeCommentedSfcBlocks } from './sanitize-comment'

export type { MarkdownRenderer } from '../renderer'
export * from './matter'

export function disposeMdItInstance() {
  Valaxy.state.dispose()
}

export async function createMarkdownPlugin(
  options: ResolvedValaxyOptions,
  base?: MarkdownBase,
  state: StateManager = Valaxy.state,
  components?: ComponentsPluginAPI['getComponentNameMap'],
): Promise<Plugin> {
  const mdOptions = options?.config.markdown || {}
  const theme = mdOptions.theme ?? defaultCodeTheme

  const transformIncludes = createTransformIncludes(options)
  // const mdItHighlight = await highlight(theme, mdOptions)

  const [highlight, dispose] = mdOptions.highlight
    ? [mdOptions.highlight, () => {}]
    : await getSharedHighlighter(theme, mdOptions, logger)

  state.onDispose(dispose)

  // Extract user hooks so they can be composed with internal setup and
  // transforms instead of overwriting them through the options spread.
  const {
    transforms: userTransforms,
    frontmatterPreprocess: userFrontmatterPreprocess,
    markdownSetup: userMarkdownSetup,
    markdownItSetup: userMarkdownItSetup,
    ...restMdOptions
  } = mdOptions
  const setupUserMarkdown = userMarkdownSetup ?? userMarkdownItSetup

  return Markdown({
    include: [/\.md$/],
    wrapperClasses: '',
    // headEnabled: false,

    frontmatter: true,
    exportFrontmatter: false,
    frontmatterPreprocess(frontmatter, markdownOptions, id, defaultHeadProcess) {
      // unplugin emits its own exposed frontmatter in addition to Valaxy's
      // pageData. Do not serialize gallery credentials/photos into that copy.
      // Keep the parser environment unchanged for the encryption transform.
      const publicFrontmatter = { ...frontmatter }
      if (options.config.siteConfig.encrypt?.enable) {
        delete publicFrontmatter.password
        if (publicFrontmatter.gallery_password) {
          delete publicFrontmatter.gallery_password
          delete publicFrontmatter.photos
        }
      }
      return userFrontmatterPreprocess?.(publicFrontmatter, markdownOptions, id, defaultHeadProcess) ?? {
        head: defaultHeadProcess(publicFrontmatter, markdownOptions),
        frontmatter: publicFrontmatter,
      }
    },
    frontmatterOptions: {
      // Disable excerpt rendering in @mdit-vue/plugin-frontmatter because it
      // uses sync md.render() which throws with async highlight (markdown-exit:
      // "Renderer.render: async rule detected, use renderAsync()").
      // Valaxy handles excerpt rendering separately in vueRouter.ts via
      // getExcerptByType() which properly uses renderAsync().
      renderExcerpt: false,
      grayMatterOptions: matterOptions,
    },

    // v-pre
    escapeCodeTagInterpolation: true,

    markdownItOptions: {
      quotes: '""\'\'',
      html: true,
      xhtmlOut: true,
      linkify: true,
      highlight,
      ...mdOptions?.markdownItOptions,
    },

    async markdownSetup(mdIt) {
      mdIt.linkify.set({ fuzzyLink: false })

      // setup mdIt
      await setupMarkdownPlugins(mdIt, options, base, components)

      await setupUserMarkdown?.(mdIt)
      setupMarkdownPageMetadata(mdIt, options)

      const environments = new WeakMap<MarkdownEnv, ValaxyFileInfo>()
      const recordEnvironment = (env: MarkdownEnv) => {
        if (!env.id)
          return
        const fileInfo = {
          id: env.id,
          title: env.title ?? '',
          // Link renderer rules append after the core metadata rule runs.
          // Share the same array so first-pass dead-link validation sees them.
          links: env.links ?? (env.links = []),
          demoFiles: env.demoFiles ??= [],
          headers: env.headers ?? [],
          frontmatter: env.frontmatter ?? {},
        }
        environments.set(env, fileInfo)
        state.set(fileInfo)
      }

      // get env
      function initEnv(md: MarkdownRenderer) {
        md.core.ruler.push('valaxy_md_env', (mdState) => {
          recordEnvironment(mdState.env as MarkdownEnv)
        })
      }
      mdIt.use(initEnv)
      if (options.mode === 'build')
        cacheMarkdownRender(mdIt, state, base || options.config.vite?.base || '/', env => environments.get(env))
    },

    transforms: {
      before(code, id) {
        // features
        code = transformIncludes(code, id)
        // PlantUML is not built-in (requires external server).
        // See https://valaxy.site/guide/markdown#plantuml

        // Run user's before transform if provided
        return userTransforms?.before?.(code, id) ?? code
      },

      async after(html, id) {
        // Run user's after transform first
        if (userTransforms?.after)
          html = await userTransforms.after(html, id) ?? html

        // Workaround for unplugin-vue-markdown extracting <script>/<style> tags
        // from inside HTML comments (https://github.com/YunYouJun/valaxy/issues/558)
        // Run LAST to guarantee the invariant before SFC extraction.
        return sanitizeCommentedSfcBlocks(html)
      },
    },

    ...restMdOptions,
  }) as Plugin
}
