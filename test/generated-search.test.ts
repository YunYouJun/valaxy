import type { ViteDevServer } from 'vite'
import type { ResolvedValaxyOptions } from '../packages/valaxy/node/types'
import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import fs from 'fs-extra'
import { expect, it, vi } from 'vitest'
import { localSearchPlugin } from '../packages/valaxy/node/plugins/localSearchPlugin'

it('indexes generated shared pages in each locale and updates additions/deletions', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'valaxy-generated-search-'))
  const file = resolve(root, '.valaxy/content/pages/api/read.md')
  try {
    await fs.outputFile(file, '---\nsharedLocale: true\n---\n# read\n\nRead a cached value.')
    await fs.outputFile(resolve(root, '.valaxy/content/pages/api/private.md'), '---\npassword: secret\n---\n# Private\n\nHiddenToken')
    await fs.outputFile(resolve(root, 'pages/guide/configuration.md'), '# Configuration\n\nConfigure the application.')
    await fs.outputFile(resolve(root, 'pages/zh/guide/start.md'), '# 开始\n\n中文文档')
    const options = { userRoot: root, config: { siteConfig: { search: { provider: 'local' }, languages: ['en', 'zh'] }, vite: {}, features: { katex: false } } } as unknown as ResolvedValaxyOptions
    const plugin = await localSearchPlugin(options)
    const watcher = new EventEmitter()
    const server = { watcher, httpServer: new EventEmitter(), moduleGraph: { onFileChange() {}, getModuleById() {} }, config: { logger: { error: vi.fn() } } } as unknown as ViteDevServer
    await (plugin.configureServer as (server: ViteDevServer) => Promise<void>)(server)
    const load = plugin.load as (id: string) => Promise<string>
    const loaders = await load('/@localSearchIndex')
    expect(loaders).toContain('@localSearchIndexzh')
    expect(loaders).not.toContain('@localSearchIndexen')
    expect(loaders).toContain('@localSearchIndexroot')
    const fallback = await load('/@localSearchIndexroot')
    expect(fallback).toContain('/guide/configuration')
    expect(fallback).toContain('/api/read#read')
    expect(fallback).not.toContain('/zh/guide/start')
    const chinese = await load('/@localSearchIndexzh')
    expect(chinese).toContain('/api/read#read')
    expect(chinese).not.toContain('HiddenToken')
    expect(chinese).toContain('/zh/guide/start')
    expect(chinese).not.toContain('/guide/configuration')
    const added = resolve(root, '.valaxy/content/pages/api/write.md')
    await fs.outputFile(added, '---\nsharedLocale: true\n---\n# write\n\nWrite a value.')
    watcher.emit('add', added)
    await vi.waitFor(async () => expect(await load('/@localSearchIndexzh')).toContain('/api/write#write'))
    await fs.remove(file)
    watcher.emit('unlink', file)
    await vi.waitFor(async () => expect(await load('/@localSearchIndexzh')).not.toContain('/api/read#read'))
    server.httpServer!.emit('close')
    expect(watcher.listenerCount('add')).toBe(0)
  }
  finally {
    await fs.remove(root)
  }
})

it('refreshes every referring page when a nested fragment outside pages changes', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'valaxy-search-fragments-'))
  const file = resolve(root, 'parts/body.txt')
  const watcher = Object.assign(new EventEmitter(), { add: vi.fn() })
  const server = { watcher, httpServer: new EventEmitter(), moduleGraph: { onFileChange() {}, getModuleById() {} }, config: { logger: { error: vi.fn() } } } as unknown as ViteDevServer
  try {
    await fs.outputFile(file, 'FirstToken')
    await fs.outputFile(resolve(root, 'parts/section.md'), '<!-- @include: ./body.txt -->')
    for (const page of ['one', 'two'])
      await fs.outputFile(resolve(root, `pages/${page}.md`), `# ${page}\n\n<!-- @include: @/parts/section.md -->`)
    const options = { userRoot: root, config: { siteConfig: { search: { provider: 'local' } }, vite: {}, features: { katex: false } } } as unknown as ResolvedValaxyOptions
    const plugin = await localSearchPlugin(options)
    await (plugin.configureServer as (server: ViteDevServer) => Promise<void>)(server)
    const load = plugin.load as (id: string) => Promise<string>
    const index = async () => (await load('/@localSearchIndexroot')).toLowerCase()
    expect(await index()).toContain('firsttoken')
    expect(watcher.add).toHaveBeenCalledWith(expect.arrayContaining([file.replaceAll('\\', '/')]))
    await fs.outputFile(file, 'SecondToken')
    await (plugin.handleHotUpdate as (ctx: { file: string }) => Promise<void>)({ file })
    expect(await index()).not.toContain('firsttoken')
    expect(await index()).toContain('secondtoken')
    await fs.remove(file)
    watcher.emit('unlink', file)
    await vi.waitFor(async () => expect(await index()).not.toContain('secondtoken'))
    await fs.outputFile(file, 'RestoredToken')
    watcher.emit('add', file)
    await vi.waitFor(async () => expect(await index()).toContain('restoredtoken'))
  }
  finally {
    server.httpServer!.emit('close')
    await fs.remove(root)
  }
})
