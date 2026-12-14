import type { InlineConfig } from 'vite'
import type { ResolvedValaxyOptions, ValaxyNode } from '../../types'
import os from 'node:os'

import path from 'node:path'
import process from 'node:process'
import { consola } from 'consola'
import { colors } from 'consola/utils'
import ora from 'ora'
import { mergeConfig } from 'vite'
import { mergeViteConfigs } from '../../common'
import { GLOBAL_STATE, version } from '../../env'
import { valaxyPrefix, vLogger } from '../../logger'
import { disposeMdItInstance, disposePreviewMdItInstance } from '../../plugins/markdown'
import { disposeSharedHighlighter } from '../../plugins/markdown/highlighterCache'
import { createServer } from '../../server'
import { countPerformanceTime } from '../../utils/performance'

export function printInfo(options: ResolvedValaxyOptions, port?: number, remote?: string | boolean) {
  const themeVersion = colors.blue(`v${options.config.themeConfig?.pkg?.version}`) || 'unknown'

  console.log()
  console.log(`  ${colors.bold('🌌 Valaxy')}  ${colors.blue(`v${version}`)}`)
  console.log()
  console.log(`${colors.dim('  🪐 theme  ')} > ${(options.theme ? colors.green(options.theme) : colors.gray('none'))} (${themeVersion})`)
  console.log(`  ${colors.dim('📁')} ${colors.dim(path.resolve(options.userRoot))}`)
  if (port) {
    console.log()
    console.log(`${colors.dim('  Preview   ')} > ${colors.cyan(`http://localhost:${colors.bold(port)}/`)}`)

    if (remote) {
      Object.values(os.networkInterfaces())
        .forEach(v =>
          (v || [])
            .filter(details => details.family === 'IPv4' && !details.address.includes('127.0.0.1'))
            .forEach(({ address }) => {
              console.log(`${colors.dim('  Network   ')} > ${colors.blue(`http://${address}:${colors.bold(port)}/`)}`)
            }),
        )
    }

    console.log()
    const restart = `${colors.underline('r')}${colors.dim('estart')}`
    const edit = `${colors.underline('e')}${colors.dim('dit')}`
    const open = `${colors.underline('o')}${colors.dim('pen')}`
    const qr = `${colors.underline('q')}${colors.dim('r')}`
    const divider = `${colors.dim(' | ')}`
    console.log(`${colors.dim('  shortcuts ')} > ${restart}${divider}${open}${divider}${qr}${divider}${edit}`)
  }
  console.log()
}

export const serverSpinner = ora(`${valaxyPrefix} creating server ...`)

let serverRestartPromise: Promise<Awaited<ReturnType<typeof createServer>>> | null = null
let pendingServerRestart: { valaxyApp: ValaxyNode, viteConfig: InlineConfig } | null = null

async function startServerOnce(valaxyApp: ValaxyNode, viteConfig: InlineConfig): Promise<Awaited<ReturnType<typeof createServer>>> {
  disposeMdItInstance()
  disposePreviewMdItInstance()
  disposeSharedHighlighter()

  if (GLOBAL_STATE.server) {
    vLogger.info('close server...')
    const current = GLOBAL_STATE.server
    GLOBAL_STATE.server = undefined
    await current.close()
  }

  const { options } = valaxyApp

  serverSpinner.start()
  const mergeTimer = countPerformanceTime()
  const viteConfigs: InlineConfig = mergeConfig(
    await mergeViteConfigs(options, 'serve'),
    viteConfig,
  )
  vLogger.debug(`mergeViteConfigs: ${mergeTimer()}`)

  try {
    GLOBAL_STATE.server = await createServer(valaxyApp, viteConfigs, {
      async onConfigReload(newConfig, config, force = false) {
        if (force) {
          vLogger.info(`${colors.yellow('force')} reload the server`)
          await initServer(valaxyApp, viteConfig)
          return
        }

        let reload = false

        if (newConfig.theme !== config.theme)
          reload = true

        // consola.info('Find new icon, reload server...')
        // consola.info(`If you do not want to reload, write icon name in ${yellow('vite.config.ts')} ${green('valaxy.unocss.safelist')}.`)
        // console.log()
        // reload = true

        // if (CONFIG_RESTART_FIELDS.some(i => !equal(newConfig[i], config[i]))) {
        //   reload = true
        //   console.log(yellow('\n  restarting on config change\n'))
        // }

        if (reload)
          await initServer(valaxyApp, viteConfig)
      },
    })
    const server = GLOBAL_STATE.server
    const listenTimer = countPerformanceTime()
    await server.listen()
    vLogger.debug(`server.listen: ${listenTimer()}`)
    serverSpinner.succeed(`${valaxyPrefix} ${colors.green('server ready.')}`)
    return server
  }
  catch (e) {
    consola.error('failed to start server. error:\n')
    console.error(e)
    process.exit(1)
  }
}

export function initServer(valaxyApp: ValaxyNode, viteConfig: InlineConfig) {
  if (serverRestartPromise) {
    pendingServerRestart = { valaxyApp, viteConfig }
    return serverRestartPromise
  }

  serverRestartPromise = (async () => {
    let next: { valaxyApp: ValaxyNode, viteConfig: InlineConfig } | null = { valaxyApp, viteConfig }
    let latestServer!: Awaited<ReturnType<typeof createServer>>
    while (next) {
      const current = next
      pendingServerRestart = null
      latestServer = await startServerOnce(current.valaxyApp, current.viteConfig)
      next = pendingServerRestart
    }
    return latestServer
  })().finally(() => {
    serverRestartPromise = null
    pendingServerRestart = null
  })

  return serverRestartPromise
}
