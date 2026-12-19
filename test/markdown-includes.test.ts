import type { ResolvedValaxyOptions } from '../packages/valaxy/node/types'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { slash } from '@antfu/utils'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'pathe'
import { createServer } from 'vite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { StateManager } from '../packages/valaxy/node/app/state'
import { createMarkdownPlugin } from '../packages/valaxy/node/plugins/markdown/transform'
import { resolveMarkdownIncludes } from '../packages/valaxy/node/plugins/markdown/utils/processInclude'
import { createValaxyPlugin } from '../packages/valaxy/node/plugins/valaxy'

let root: string
beforeEach(async () => {
  root = slash(await mkdtemp(resolve('test/fixtures/.markdown-includes-')))
  await mkdir(resolve(root, 'parts'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

it('supports open ranges and reports invalid ranges without expanding omitted lines', async () => {
  const part = resolve(root, 'parts/test.md')
  await writeFile(part, 'first\r\nsecond\r\n<!-- @include: ./missing.md -->')
  const result = resolveMarkdownIncludes(root, [
    '<!-- @include: @/parts/test.md{,2} -->',
    '<!-- @include: @/parts/test.md{0,1} -->',
    '<!-- @include: @/parts/test.md{3,2} -->',
    '<!-- @include: @/parts/test.md{2,7} -->',
    '<!-- @include: @/parts/test.md{abc} -->',
    '<!-- @include: -->',
  ].join('\n'), resolve(root, 'pages/entry.md'), 3)
  expect(result.code).toMatch(/^first\nsecond\n/)
  expect([...result.dependencies]).toEqual([part])
  expect(result.errors.map(({ line, code }) => [line, code])).toEqual([
    [5, 'include-range'],
    [6, 'include-range'],
    [7, 'include-range'],
    [8, 'include-range'],
    [9, 'include-invalid'],
  ])
})

it('invalidates all referring Vite modules on leaf changes and drops stale dependencies', async () => {
  const state = new StateManager()
  const options = {
    userRoot: root,
    pages: [],
    mode: 'dev',
    config: {
      build: { ignoreDeadLinks: true },
      features: {},
      markdown: { highlight: (code: string) => code },
      siteConfig: { lastUpdated: false, encrypt: { enable: false } },
    },
  } as unknown as ResolvedValaxyOptions
  const leaf = resolve(root, 'parts/leaf.txt')
  const parent = resolve(root, 'parts/parent.md')
  await writeFile(leaf, 'first value')
  await writeFile(parent, '<!-- @include: ./leaf.txt -->')
  for (const name of ['one', 'two'])
    await writeFile(resolve(root, `${name}.md`), '# Page\n\n<!-- @include: @/parts/parent.md -->')
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [await createMarkdownPlugin(options, undefined, state), await createValaxyPlugin(options, {}, state), vue({ include: [/\.vue$/, /\.md$/] })],
  })
  try {
    const render = async (name: string) => (await server.transformRequest(`/${name}.md`))?.code
    expect(await render('one')).toContain('first value')
    expect(await render('two')).toContain('first value')
    await writeFile(leaf, 'second value')
    server.moduleGraph.onFileChange(leaf)
    expect(await render('one')).toContain('second value')
    expect(await render('two')).toContain('second value')
    await writeFile(parent, 'replacement')
    server.moduleGraph.onFileChange(parent)
    expect(await render('one')).toContain('replacement')
    const entry = server.moduleGraph.getModuleById(resolve(root, 'one.md'))!
    expect([...entry.importedModules].some(mod => mod.file === leaf)).toBe(false)
    await writeFile(parent, '<!-- @include: ./new.txt -->')
    server.moduleGraph.onFileChange(parent)
    await render('one')
    const added = resolve(root, 'parts/new.txt')
    await writeFile(added, 'available now')
    server.moduleGraph.onFileChange(added)
    expect(await render('one')).toContain('available now')
  }
  finally {
    await server.close()
    state.dispose()
  }
})
