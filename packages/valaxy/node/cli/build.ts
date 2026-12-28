import type { InlineConfig, LogLevel } from 'vite'
import type { Argv } from 'yargs'
import type { ValaxyModule } from '../modules'
import path from 'node:path'
import { consola } from 'consola'

import { createValaxyNode } from '../app'
import { build, postProcessForSSG, ssgBuild } from '../build'

import { callHookWithLog } from '../logger'
import { setupModules } from '../modules'
import { contentModule } from '../modules/content'
import { fuseModule } from '../modules/fuse'
// cspell:word llms
import { llmsModule } from '../modules/llms'
import { rssModule } from '../modules/rss'
import { validateTaxonomyI18n } from '../modules/taxonomy-i18n'
import { resolveOptions } from '../options'
import { resolveEffectiveViteConfig } from '../utils/buildConfig'
import { profileBuildPhase } from '../utils/buildProfile'
import { isPagesDirExist, setEnvProd, setTimezone } from '../utils/env'
import { commonOptions } from './options'
import { printInfo } from './utils/cli'

/**
 * valaxy build
 */
export async function execBuild({ ssg, root, output, log, siteUrl }: { ssg: boolean, root: string, output?: string, log: string, siteUrl?: string }) {
  setEnvProd()

  if (!(await isPagesDirExist(root)))
    throw new Error(`Pages directory not found: ${root}`)

  const userRoot = path.resolve(root)
  const options = await profileBuildPhase('resolve-options', () => resolveOptions({ userRoot }, 'build'))
  // Desktop publishing knows the assigned URL after the Pages project is created.
  if (siteUrl)
    options.config.siteConfig.url = siteUrl
  setTimezone(options.config.siteConfig.timezone)

  printInfo(options)

  const valaxyApp = createValaxyNode(options)
  // GLOBAL_STATE.valaxyApp = valaxyApp

  // resolve options and create valaxy app
  await callHookWithLog('options:resolved', valaxyApp)

  const modules: ValaxyModule[] = []
  // Content loaders must run first so CMS pages are available to downstream modules
  if (options.config.loaders?.length)
    modules.push(contentModule)
  if (options.config.siteConfig.search.provider === 'fuse')
    modules.push(fuseModule)
  if (options.config.modules.rss.enable)
    modules.push(rssModule)
  if (options.config.siteConfig.llms.enable)
    modules.push(llmsModule)

  // setup modules
  setupModules(
    valaxyApp,
    modules,
  )

  // init config
  await callHookWithLog('config:init', valaxyApp)

  // Resolve Vite config and canonical build paths after addon setup, options:resolved,
  // and config:init so addon/hook Vite mutations are preserved before output hooks run.
  const rawViteConfig: InlineConfig = {
    build: {
      // make out dir empty, https://vitejs.dev/config/#build-emptyoutdir
      emptyOutDir: true,
      ...(output !== undefined ? { outDir: path.resolve(options.userRoot, output) } : {}),
    },
    logLevel: log as LogLevel,
  }
  const { viteConfig } = await resolveEffectiveViteConfig(
    options,
    'build',
    rawViteConfig,
    output,
    false,
  )

  // before build
  await profileBuildPhase('build-before', () => callHookWithLog('build:before', valaxyApp))
  await validateTaxonomyI18n(options)

  consola.box('🌠 Start building...')
  try {
    if (ssg) {
      consola.info('use valaxy SSG engine to build...')
      const userSsgOptions = (viteConfig as any).ssgOptions || {}
      delete (viteConfig as any).ssgOptions
      await ssgBuild(valaxyApp, viteConfig, userSsgOptions)
      await postProcessForSSG(options)
    }
    else {
      consola.info('use vite do spa build...')
      await build(valaxyApp, viteConfig)
    }
  }
  finally {
  // await fs.unlink(indexPath)
    // await fs.copyFile(templatePath, indexPath)

    // after build
    await profileBuildPhase('build-after', () => callHookWithLog('build:after', valaxyApp))
  }

  // build:after is also called on errors. Only package a successful site.
  if (options.config.preview?.enabled === true) {
    const { buildPreview } = await import('../../preview/node')
    await profileBuildPhase('build-preview', () => buildPreview(options))
  }
}

export function registerBuildCommand(cli: Argv) {
  cli.command(
    'build [root]',
    'build your blog to static content',
    args => commonOptions(args)
      .option('ssg', {
        alias: 's',
        type: 'boolean',
        default: false,
        describe: 'static site generate',
      })
      .option('output', {
        alias: 'o',
        type: 'string',
        describe: 'output dir',
      })
      .option('log', {
        default: 'warn',
        type: 'string',
        choices: ['error', 'warn', 'info', 'silent'],
        describe: 'log level',
      })
      .strict()
      .help(),
    async ({ ssg, root, output, log }) => {
      await execBuild({ ssg, root, output, log })
    },
  )
}
