import type { Argv } from 'yargs'
import type { ContentCheckResult, ContentDiagnostic } from '../content'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { consola } from 'consola'
import { relative, resolve } from 'pathe'
import { mergeConfig } from 'vite'
import { createValaxyNode } from '../app'
import { mergeViteConfigs } from '../common'
import { createContentService } from '../content'
import { contentCapabilities, contentCollections, frontmatterSchema, inspectTargets } from '../content/discovery'
import { logger, setLogLevel } from '../logger'
import { resolveOptions } from '../options'
import { readComponentMetadata } from '../plugins/components/metadata'
import { scanSiteComponents } from '../plugins/components/site'
import { setEnv, setTimezone } from '../utils/env'
import { commonOptions } from './options'

function printDiscovery(data: object) {
  console.log(JSON.stringify({ version: 1, ...data }, null, 2))
}

function printDiagnostic(diagnostic: ContentDiagnostic, path: string) {
  const location = diagnostic.source ?? `${diagnostic.file ?? path}${diagnostic.line ? `:${diagnostic.line}` : ''}`
  console.log(`  ${diagnostic.severity} ${diagnostic.code} ${location}: ${diagnostic.message}\n    ${diagnostic.hint}`)
}

function printPreview(result: Pick<ContentCheckResult, 'fixPlan' | 'runtimeUrls'>) {
  if (result.fixPlan) {
    const { edits, manualDiagnostics, path } = result.fixPlan
    console.log(`Preview: ${edits.length} edits, ${manualDiagnostics} diagnostics without edits`)
    for (const edit of edits)
      console.log(`  ${path}:${edit.line}:${edit.column} ${edit.original} -> ${edit.replacement}`)
  }
  for (const url of result.runtimeUrls ?? [])
    console.log(`  Browser: ${url}`)
}

/** Article diagnostics also work without an MCP client or a running dev server. */
export function registerContentCommands(cli: Argv) {
  for (const command of ['inspect', 'check'] as const) {
    cli.command(
      `${command} [root]`,
      command === 'inspect' ? 'Inspect content conventions, articles or auto-imported components' : 'Check article metadata, routes, demos and local links',
      (args) => {
        const article = 'pages/posts/hello-valaxy.md'
        const builder = commonOptions(args)
          .option('file', { type: 'string', requiresArg: true, describe: `Site-relative Markdown path, e.g. ${article}` })
          .option('affected', { type: 'string', requiresArg: true, describe: 'Find articles affected by a site-relative fragment or Vue component path' })
          .conflicts('affected', 'file')
          .example(`$0 ${command} --affected snippets/intro.md --json`, 'Find articles using this fragment, including nested references')
          .option('json', { type: 'boolean', default: false, describe: 'Output structured JSON' })
          .strict()
        if (command === 'inspect') {
          builder.option('schema', { type: 'boolean', describe: 'Show the core frontmatter JSON Schema' })
            .option('collections', { type: 'boolean', describe: 'Group local Markdown files by source directory' })
            .option('capabilities', { type: 'boolean', describe: 'Show supported content operations and site conventions' })
            .option('components', { type: 'boolean', describe: 'List file-based auto-imports and their site-relative paths' })
            .option('component', { type: 'string', requiresArg: true, describe: 'Inspect props, events and slots by registered Vue component name' })
            .option('examples', { type: 'boolean', describe: 'Include up to five distinct uses from local Markdown pages' })
            .check(args => !args.examples || !!args.component || '--examples requires --component <name>')
            .check(args => inspectTargets.filter(key => args[key]).length === 1 || `Specify exactly one of ${inspectTargets.map(key => `--${key}`).join(', ')}.`)
            .example('$0 inspect --capabilities --json', 'Discover supported operations before opening a site')
            .example('$0 inspect --components --json', 'List auto-import names and paths without running the dev server')
            .example('$0 inspect --component ValaxyCover --json', 'Inspect a single Vue component')
            .example('$0 inspect --component ValaxyCover --examples --json', 'Include Markdown tags and demo fences')
        }
        else {
          builder.option('vue', { type: 'boolean', describe: 'Check Vue component names, props, events and slots in Markdown' })
            .option('fix', { type: 'boolean', describe: 'Apply verified Vue literal bindings and recheck the article' })
            .option('fix-dry-run', { type: 'boolean', describe: 'Preview validated Vue edits without writing files' })
            .option('runtime', { type: 'string', requiresArg: true, describe: 'Check mounted pages with Chromium against a local server origin' })
            .conflicts('fix', ['fix-dry-run', 'runtime'])
            .example('$0 check --changed --fix-dry-run --json', 'Review edits grouped by article')
            .example(`$0 check --file ${article} --runtime http://localhost:4859`, 'Report browser errors after mounting')
            .option('changed', { type: 'boolean', describe: 'Check articles affected by Git changes under this site' })
            .option('base', { type: 'string', requiresArg: true, describe: 'Compare the working tree to this Git commit with --changed' })
            .conflicts('changed', ['affected', 'file', 'fix'])
            .conflicts('affected', 'fix')
            .check(args => args.base === undefined || args.changed === true || '--base requires --changed')
            .example('$0 check --changed --vue --json', 'Check staged, unstaged and untracked changes')
            .check(args => !!args.file || !!args.affected || args.changed === true || 'Specify --file, --affected or --changed.')
            .check(args => !args.fix || args.vue === true || '--fix requires --vue')
            .example(`$0 check --vue --file ${article} --json`, 'Include static Vue diagnostics')
        }
        builder.example(`$0 ${command} --file ${article} --json`, command === 'check' ? 'Report page diagnostics with repair hints' : 'Show the resolved routes and public metadata')
        return builder
      },
      async ({ root, file, affected, changed, base, json, schema, collections, capabilities, components, component, examples, vue, fix, fixDryRun, runtime }) => {
        const logLevel = consola.level
        const loggerLevel = logger.level
        let service: ReturnType<typeof createContentService> | undefined
        try {
          setEnv()
          if (json)
            setLogLevel(-999)
          if (schema)
            return printDiscovery({ schema: frontmatterSchema })
          const options = await resolveOptions({ userRoot: resolve(root) })
          if (collections)
            return printDiscovery({ collections: await contentCollections(options) })
          if (capabilities)
            return printDiscovery({ capabilities: contentCapabilities(options) })
          if (components || component) {
            const siteRoot = options.config.vite?.resolve?.preserveSymlinks ? options.userRoot : realpathSync.native(options.userRoot)
            const registry = scanSiteComponents(options)
            if (component) {
              if (typeof component !== 'string' || !Object.hasOwn(registry, component))
                throw new Error('Unknown component. Use valaxy inspect --components --json and select one registered name.')
              const source = registry[component].from
              const metadata = await readComponentMetadata(siteRoot, source)
              const usages = examples
                ? await (await import('../content/examples')).findComponentExamples(options, component, () => registry)
                : undefined
              console.log(JSON.stringify({ name: component, from: relative(siteRoot, source), ...metadata, examples: usages }, null, 2))
              return
            }
            const entries = Object.entries(registry)
              .map(([name, info]) => ({ name, from: relative(siteRoot, info.from) }))
              .sort((a, b) => a.name.localeCompare(b.name))
            console.log(json ? JSON.stringify(entries, null, 2) : entries.map(entry => `${entry.name}\t${entry.from}`).join('\n'))
            return
          }
          setTimezone(options.config.siteConfig.timezone)
          const app = createValaxyNode(options)
          if (options.config.loaders?.length && (!affected || command === 'check')) {
            const { loadAllContent } = await import('../modules/content')
            await app.hooks.callHook('content:before-load')
            await loadAllContent(options.config.loaders, { node: app, cacheDir: resolve(options.tempDir, 'content'), mode: 'dev' })
            await app.hooks.callHook('content:loaded')
          }
          const vite = mergeConfig(await mergeViteConfigs(options, 'serve'), options.config.vite || {})
          if (runtime !== undefined && typeof runtime !== 'string')
            throw new Error('Specify one origin with --runtime.')
          service = createContentService(app, {
            checkVue: vue === true,
            previewFixes: fixDryRun === true,
            runtime,
            base: vite.base,
            publicDir: vite.publicDir === false ? false : resolve(options.userRoot, vite.publicDir || 'public'),
          })
          if (affected || changed) {
            if (!changed && typeof affected !== 'string')
              throw new Error('Specify one path with --affected.')
            if (base !== undefined && typeof base !== 'string')
              throw new Error('Specify one Git revision with --base.')
            const result = changed
              ? await service.checkChanged(base)
              : await service.inspectAffected(affected!, { check: command === 'check' })
            if (!result.ok)
              process.exitCode = 1
            if (json) {
              console.log(JSON.stringify(result, null, 2))
            }
            else {
              const summary = 'changed' in result ? `${result.changed.length} changed files` : result.affected
              console.log(`${summary}: ${result.pages.length} affected articles`)
              if ('fallback' in result && result.fallback.length)
                console.log(`Checking every article due to removed Vue files: ${result.fallback.join(', ')}`)
              for (const page of result.pages) {
                console.log(page.path)
                printPreview(page)
                for (const ref of page.references)
                  console.log(`  ${ref.kind} ${ref.file}:${ref.line}${ref.target ? ` -> ${ref.target}` : ''}`)
                for (const diagnostic of page.diagnostics ?? [])
                  printDiagnostic(diagnostic, page.path)
              }
              for (const path of result.skipped)
                console.log(`Skipped: ${path}`)
            }
            return
          }
          if (!file)
            throw new Error('Specify a Markdown file with --file.')
          const result = command === 'inspect' ? await service.inspectPage(file) : await service.checkPage(file, { fix: fix === true })
          if ('ok' in result && !result.ok)
            process.exitCode = 1
          if (json || !('diagnostics' in result)) {
            console.log(JSON.stringify(result, null, 2))
          }
          else {
            printPreview(result)
            if (result.fixed !== undefined)
              console.log(`Applied ${result.fixed} fixes.`)
            console.log(`${result.path}: ${result.ok ? 'passed' : 'failed'} (${result.totalDiagnostics} diagnostics)`)
            for (const diagnostic of result.diagnostics)
              printDiagnostic(diagnostic, result.path)
          }
        }
        catch (error) {
          process.exitCode = 1
          const message = error instanceof Error ? error.message : 'Content inspection failed'
          if (json)
            console.log(JSON.stringify({ path: file, affected, component, ok: false, error: message }))
          else
            console.error(message)
        }
        finally {
          consola.level = logLevel
          logger.level = loggerLevel
          await service?.dispose()
        }
      },
    )
  }
}
