import type { ContentDiagnostic } from '../packages/valaxy/node/content'
import type { ValaxyNode } from '../packages/valaxy/node/types'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import process from 'node:process'
import { join } from 'pathe'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createValaxyNode } from '../packages/valaxy/node/app'
import { createCli } from '../packages/valaxy/node/cli'
import { createContentService, discoverContent } from '../packages/valaxy/node/content'
import { findComponentExamples } from '../packages/valaxy/node/content/examples'
import { resolveOptions } from '../packages/valaxy/node/options'
import { fixtureFolder } from './shared'

let root: string
let app: ValaxyNode
let base: Awaited<ReturnType<typeof resolveOptions>>
const path = 'pages/posts/hello.md'

async function write(file: string, content: string) {
  await mkdir(join(root, file, '..'), { recursive: true })
  await writeFile(join(root, file), content)
}

beforeAll(async () => {
  base = await resolveOptions({ userRoot: fixtureFolder.userRoot })
})

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'valaxy-content-'))
  app = createValaxyNode({
    ...base,
    userRoot: root,
    roots: [root],
    addons: [],
    redirects: [],
    config: {
      ...base.config,
      router: {},
      hooks: {},
      vite: { base: '/blog/' },
      layouts: {},
      markdown: { ...base.config.markdown, highlight: code => code },
      siteConfig: { ...base.config.siteConfig, frontmatter: { description: 'Site default', tags: ['Default'] } },
    },
  })
  await write(path, '---\ntitle: Hello\ndate: 2026-09-19\n---\nHello.\n')
  await write('layouts/post.vue', '<template><slot /></template>')
})

afterEach(async () => {
  await rm(root, { force: true, recursive: true })
})

describe('framework-aware article inspection', () => {
  it('runs the real route pipeline including defaults and final hooks', async () => {
    app.options.config.router!.extendRoute = (route) => {
      if (route.components.get('default') === join(root, path)) {
        route.path = '/stories/hello'
        route.addAlias(['/old-hello'])
        route.addToMeta({ layout: 'custom', frontmatter: { draft: true } })
      }
    }
    app.hook('vue-router:beforeWriteFiles', (tree) => {
      for (const route of tree) {
        if (route.fullPath === '/stories/hello')
          route.addToMeta({ frontmatter: { title: 'After hooks' } })
      }
    })
    const page = await createContentService(app).inspectPage(path)
    expect(page).toMatchObject({
      path,
      routes: [{ path: '/stories/hello', aliases: ['/old-hello'], previewPath: '/blog/stories/hello', layout: 'custom' }],
      metadata: { title: 'After hooks', description: 'Site default', date: '2026-09-19' },
      draft: true,
      includedInProductionRoutes: false,
    })
    expect(JSON.stringify(page)).not.toContain(root)
  })

  it('reflects edits and removals without restarting or leaking redirect accumulation', async () => {
    const service = createContentService(app)
    await write(path, '---\ntitle: Before\nfrom: /old\n---\nText')
    expect((await service.inspectPage(path)).metadata.title).toBe('Before')
    await write(path, '---\ntitle: After\ndraft: true\nfrom: /old\n---\nText')
    expect(await service.inspectPage(path)).toMatchObject({ metadata: { title: 'After' }, includedInProductionRoutes: false })
    expect(app.options.redirects).toEqual([])
    await rm(join(root, path))
    await expect(service.inspectPage(path)).rejects.toThrow()
  })

  it('identifies the exact entry version checked by a local editor', async () => {
    const service = createContentService(app)
    const restricted = createContentService(app, { publicOnly: true })
    const raw = '\uFEFF---\r\ntitle: Bonjour\r\n---\r\n正文\r\n<!-- @include: @/part.md -->\r\n'
    const revision = createHash('sha256').update(raw).digest('hex')
    await write('part.md', 'First')
    await write(path, raw)
    try {
      expect((await service.inspectPage(path)).revision).toBe(revision)
      await write('part.md', 'Second')
      expect((await service.checkPage(path)).page?.revision).toBe(revision)
      expect((await service.inspectAffected('part.md', { check: true })).pages[0].revision).toBe(revision)
      expect(await restricted.inspectPage(path)).not.toHaveProperty('revision')
      expect((await restricted.checkPage(path)).page).not.toHaveProperty('revision')
      await write(path, raw.replace('Bonjour', 'Salut'))
      expect((await service.inspectPage(path)).revision).not.toBe(revision)
      await write(path, raw.replace('正文', '修改'))
      expect((await service.inspectPage(path)).revision).not.toBe(revision)
    }
    finally {
      await service.dispose()
      await restricted.dispose()
    }
  })

  it('keeps hidden routes in production and projects only selected metadata', async () => {
    await write(path, '---\ntitle: Hello\nhide: true\npassword: secret\ncustom_token: never-export\n---\nSecret body')
    const page = await createContentService(app).inspectPage(path)
    expect(page).toMatchObject({ hidden: true, includedInProductionRoutes: true })
    expect(JSON.stringify(page)).not.toMatch(/secret|never-export|Secret body/)
  })

  it('enforces inherited and hook-resolved privacy for MCP', async () => {
    const service = createContentService(app, { publicOnly: true })
    app.options.config.siteConfig.frontmatter.draft = true
    await expect(service.inspectPage(path)).rejects.toThrow('visibility')
    expect((await createContentService(app, { publicOnly: true, includeDrafts: true }).inspectPage(path)).draft).toBe(true)
    app.options.config.siteConfig.frontmatter.draft = false
    app.hook('vue-router:extendRoute', route => route.addToMeta({ frontmatter: { hide: true } }))
    await expect(service.inspectPage(path)).rejects.toThrow('visibility')
    await expect(service.checkPage(path)).rejects.toThrow('visibility')
  })

  it('rejects traversal and symlink escapes', async () => {
    await write('private.md', 'secret')
    await symlink(join(root, 'private.md'), join(root, 'pages/posts/linked.md'))
    const service = createContentService(app)
    for (const file of ['pages/../private.md', 'pages/posts/linked.md', join(root, path)])
      await expect(service.inspectPage(file)).rejects.toThrow()
  })

  it('checks valid Markdown links, source references and public images', async () => {
    await write('pages/posts/next.md', '---\ntitle: Next\n---\nNext')
    await write('public/photo.png', 'image')
    await write('pages/posts/local.png', 'image')
    await write(path, '---\ntitle: Hello\ndescription: Summary\n---\n[Next](/blog/posts/next) [source](./next.md) ![public](/photo.png) ![local](./local.png)\n\n[external](https://example.invalid/) [anchor](#section)\n\n`![ignored](missing.png)`\n')
    const result = await createContentService(app).checkPage(path)
    expect(result.ok).toBe(true)
    expect(result.diagnostics).toEqual([])
  })

  it('reports actionable diagnostics and actual source line numbers', async () => {
    await write(path, '---\ntitle: Hello\ndraft: "false"\ndate: not-a-date\nlayout: missing\n---\n[Lost](/does-not-exist)\n\n![Lost](./missing.png)\n')
    const result = await createContentService(app).checkPage(path)
    expect(result.ok).toBe(false)
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'frontmatter-type', line: 3, severity: 'error' }),
      expect.objectContaining({ code: 'frontmatter-date', line: 4, severity: 'error' }),
      expect.objectContaining({ code: 'layout-missing', line: 5 }),
      expect.objectContaining({ code: 'missing-link', line: 7 }),
      expect.objectContaining({ code: 'missing-image', line: 9 }),
    ]))
    expect(result.diagnostics.every(diagnostic => diagnostic.hint)).toBe(true)
  })

  it('reports frontmatter schema mismatches at the affected fields', async () => {
    await write(path, `---
lang: [en]
cover: true
toc: "false"
comment: "true"
tags: [[Vue]]
categories: [[[Web]]]
---
Body`)
    const result = await createContentService(app).checkPage(path)
    expect(result.ok).toBe(false)
    const errors = result.diagnostics.filter(d => d.code === 'frontmatter-type')
    expect(errors.map(d => d.line)).toEqual([2, 3, 4, 5, 6, 7])
  })

  it('accepts category paths, flat tags and custom frontmatter', async () => {
    await write(path, `---
lang: en
cover: /cover.png
toc: false
comment: true
tags: [Vue, Vite]
categories: [Web, [Tools, Editors]]
custom: { enabled: true }
---
Body`)
    expect((await createContentService(app).checkPage(path)).ok).toBe(true)
  })

  it('finds alias collisions and links to unpublished drafts', async () => {
    await write('pages/posts/next.md', '---\ntitle: Next\ndraft: true\n---\nNext')
    await write(path, '---\ntitle: Hello\n---\n[Draft](/posts/next)')
    app.options.config.router!.extendRoute = route => route.addAlias(['/same'])
    const result = await createContentService(app).checkPage(path)
    expect(result.ok).toBe(false)
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'route-collision', severity: 'error' }),
      expect.objectContaining({ code: 'link-to-draft', severity: 'warning' }),
    ]))
  })

  it('returns a syntax diagnostic and never evaluates JavaScript frontmatter', async () => {
    const service = createContentService(app)
    await write(path, '---\ntitle: [broken\n---\nBody')
    expect(await service.checkPage(path)).toMatchObject({ ok: false, diagnostics: [{ code: 'invalid-frontmatter' }] })
    const marker = globalThis as typeof globalThis & { valaxyContentExecuted?: boolean }
    try {
      await write(path, '---js\n({ title: (globalThis.valaxyContentExecuted = true, "Executed") })\n---\nBody')
      expect(await service.checkPage(path)).toMatchObject({ ok: false, diagnostics: [{ code: 'invalid-frontmatter' }] })
      expect(marker.valaxyContentExecuted).toBeUndefined()
      await write(path, '---\ntitle: Hello\n---\nBody')
      await write('pages/posts/other.md', '---js\n({ title: (globalThis.valaxyContentExecuted = true, "Executed") })\n---\nBody')
      expect(await service.checkPage(path)).toMatchObject({ ok: false, diagnostics: [{ code: 'route-resolution-failed' }] })
      expect(marker.valaxyContentExecuted).toBeUndefined()
      await rm(join(root, 'pages/posts/other.md'))
      expect((await service.checkPage(path)).ok).toBe(true)
    }
    finally {
      delete marker.valaxyContentExecuted
    }
  })

  it('uses the real layout registry including normalized names and exclusions', async () => {
    await write('custom-layouts/MyPost.vue', '<template><slot /></template>')
    await write(path, '---\ntitle: Hello\ndescription: Summary\nlayout: my-post\n---\nBody')
    app.options.config.layouts = { layoutsDirs: 'custom-layouts' }
    const service = createContentService(app)
    expect((await service.checkPage(path)).diagnostics).toEqual([])
    app.options.config.layouts.exclude = ['**/MyPost.vue']
    expect((await service.checkPage(path)).diagnostics).toContainEqual(expect.objectContaining({ code: 'layout-missing' }))
    await service.dispose()
    await expect(service.inspectPage(path)).rejects.toThrow('disposed')
  })

  it('resolves Unicode and percent-encoded paths and checks source links to drafts', async () => {
    await write('pages/posts/中文.md', '---\ntitle: Chinese\n---\nBody')
    await write('pages/posts/100%.md', '---\ntitle: Percent\n---\nBody')
    await write('pages/posts/draft.md', '---\ntitle: Draft\ndraft: true\n---\nBody')
    await write('public/posts/file.pdf', 'PDF')
    await write(path, '---\ntitle: Hello\ndescription: Summary\n---\n[Chinese](/posts/%E4%B8%AD%E6%96%87) [Percent](/posts/100%25) [Draft](./draft.md) [PDF](./file.pdf)')
    const result = await createContentService(app).checkPage(path)
    expect(result.diagnostics).toEqual([expect.objectContaining({ code: 'link-to-draft' })])
  })

  it('bounds diagnostic responses while retaining the complete diagnostic count', async () => {
    await write(path, `---\ntitle: Hello\ndescription: Summary\n---\n${Array.from({ length: 105 }, (_, i) => `![missing](./missing-${i}.png)`).join('\n\n')}`)
    const result = await createContentService(app).checkPage(path)
    expect(result.totalDiagnostics).toBe(105)
    expect(result.diagnostics).toHaveLength(100)
  })

  it('warns when a published post is missing a frontmatter description', async () => {
    const service = createContentService(app)

    await write(path, '---\ntitle: Hello\n---\nBody')
    const missing = await service.checkPage(path)
    expect(missing.ok).toBe(true)
    expect(missing.diagnostics).toEqual([
      expect.objectContaining({ code: 'missing-description', severity: 'warning', line: 1 }),
    ])

    await write(path, '---\ntitle: Hello\ndescription: "   "\n---\nBody')
    const blank = await service.checkPage(path)
    expect(blank.ok).toBe(true)
    expect(blank.diagnostics).toEqual([
      expect.objectContaining({ code: 'missing-description', severity: 'warning', line: 3 }),
    ])

    await write(path, '---\ntitle: Draft\ndraft: true\n---\nBody')
    expect((await service.checkPage(path)).diagnostics).toEqual([])

    await write('pages/about.md', '---\ntitle: About\n---\nBody')
    expect((await service.checkPage('pages/about.md')).diagnostics).not.toContainEqual(
      expect.objectContaining({ code: 'missing-description' }),
    )
  })
})

it('checks demo references against current component names and reports Markdown lines', async () => {
  const service = createContentService(app)
  try {
    await write(path, [
      '---',
      'title: Hello',
      '---',
      '',
      '```demo',
      'DemoCounter',
      '```',
      '',
      '````md',
      '```demo',
      'Ignored',
      '```',
      '````',
    ].join('\n'))
    const missing = await service.checkPage(path)
    expect(missing.ok).toBe(false)
    expect(missing.diagnostics.filter(d => d.code.startsWith('demo-'))).toEqual([
      expect.objectContaining({ code: 'demo-missing', line: 5, hint: expect.stringContaining('components/DemoCounter.vue') }),
    ])
    await write('components/DemoCounter.vue', '<template>Demo</template>')
    expect((await service.checkPage(path)).ok).toBe(true)
    await write(path, '```demo\n<DemoCounter />\n```')
    expect((await service.checkPage(path)).diagnostics).toContainEqual(expect.objectContaining({ code: 'demo-invalid', line: 1 }))
  }
  finally {
    await service.dispose()
  }
})

it('prints a JSON component inventory with site overrides and no duplicate entries', async () => {
  await write('components/ValaxyDemo.vue', '<template>Override</template>')
  await write('components/.exclude/Skipped.vue', '<template>Excluded</template>')
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const cli = await createCli(['inspect', root, '--components', '--json'])
    await cli.exitProcess(false).parseAsync()
    const entries: { name: string, from: string }[] = JSON.parse(log.mock.calls.flat().join('\n'))
    expect(entries.filter(entry => entry.name === 'ValaxyDemo')).toEqual([{ name: 'ValaxyDemo', from: 'components/ValaxyDemo.vue' }])
    expect(entries.some(entry => entry.name === 'Skipped')).toBe(false)
  }
  finally {
    log.mockRestore()
  }
})

it('resolves the starter README demo and checks the example article without warnings', async () => {
  const template = join(__dirname, '../packages/create-valaxy/template-blog')
  const article = 'pages/posts/hello-valaxy.md'
  const readme = await readFile(join(template, 'README.md'), 'utf8')
  const block = readme.match(/```demo\n(\w+)\n```/)?.[0]
  expect(block).toBeDefined()
  const post = await readFile(join(template, article), 'utf8')
  const example = post.replace(/<HelloValaxyCover [^>]*\/>/, block!)
  expect(example).toContain(block)
  await write(article, example)
  const component = 'components/covers/HelloValaxyCover.vue'
  await write(component, await readFile(join(template, component), 'utf8'))
  app.options.config.siteConfig.frontmatter = {}
  const service = createContentService(app)
  try {
    expect((await service.checkPage(article)).diagnostics).toEqual([])
  }
  finally {
    await service.dispose()
  }
})

it('inspects one registered Vue file using site aliases without executing its script', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('tsconfig.json', JSON.stringify({
    compilerOptions: { strict: true, module: 'ESNext', moduleResolution: 'Bundler', paths: { '~/*': ['./*'] } },
  }))
  await write('types.ts', 'export interface Labels { /** Button label */\n label: string }')
  await write('components/ActionButton.vue', `<script setup lang="ts">
import type { Labels } from '~/types'
withDefaults(defineProps<Labels & {
  /** Display size */
  size?: 'sm' | 'lg'
}>(), { size: 'sm' })
defineEmits<{ select: [id: number] }>()
defineSlots<{ icon(props: { active: boolean }): any }>()
throw new Error('must never run')
</script>
<template><button><slot name="icon" :active="true" /></button></template>`)
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const cli = await createCli(['inspect', root, '--component', 'ActionButton', '--json'])
    await cli.exitProcess(false).parseAsync()
    const result = JSON.parse(log.mock.calls.flat().join('\n'))
    expect(result).toMatchObject({ name: 'ActionButton', from: 'components/ActionButton.vue' })
    expect(result).not.toHaveProperty('examples')
    expect(result.props).toHaveLength(2)
    expect(result.props).toContainEqual(expect.objectContaining({ name: 'label', type: 'string', required: true }))
    expect(result.props).toContainEqual(expect.objectContaining({ name: 'size', required: false, default: '"sm"', description: 'Display size' }))
    expect(result.events).toMatchObject([{ name: 'select', type: '[id: number]' }])
    expect(result.slots).toMatchObject([{ name: 'icon', type: expect.stringContaining('active: boolean') }])
  }
  finally {
    log.mockRestore()
  }
}, 20000)

it.each(['../outside.vue', 'toString', 'Missing', 'MarkdownOnly'])('rejects unsupported component lookup %s', async (name) => {
  await write('components/MarkdownOnly.md', '# Page')
  const oldExitCode = process.exitCode
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const cli = await createCli(['inspect', root, '--component', name, '--json'])
    await cli.exitProcess(false).parseAsync()
    expect(process.exitCode).toBe(1)
    expect(JSON.parse(log.mock.calls.flat().join('\n'))).toMatchObject({ ok: false, component: name, error: expect.stringContaining('inspect --components') })
  }
  finally {
    process.exitCode = oldExitCode
    log.mockRestore()
  }
})

it('checks Vue tags and props at Markdown lines only when requested', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('components/UserCard.vue', `<script setup lang="ts">
defineProps<{ userId: number, modelValue?: boolean }>()</script><template><div /></template>`)
  await write(path, `---
description: Hello
---

<UserCard
  :user-id="1"
  :bad-name="true"
/>

Text <UserCrad />.

<UserCard />

<user-card :user-id="2" class="test" id="sample" aria-label="User" data-user="2" @click="noop" v-model="show" />

<UserCard v-bind="props" />

<UserCard :[field]="value" />

\`<NotAComponent />\`

\`\`\`vue
<UserCard />
\`\`\`

<!-- <Unknown /> -->

<div v-pre><UserCard /></div>

<script setup lang="ts">
import Local from './Local.vue'
</script>

<Local />`)
  const normal = createContentService(app)
  const service = createContentService(app, { checkVue: true })
  try {
    expect((await normal.checkPage(path)).diagnostics).toEqual([])
    const result = await service.checkPage(path)
    expect(result.ok).toBe(false)
    expect(result.diagnostics[1].hint).toContain('UserCard')
    expect(result.diagnostics.map(d => [d.code, d.severity, d.line])).toEqual([
      ['vue-unknown-prop', 'warning', 7],
      ['vue-unknown-component', 'warning', 10],
      ['vue-missing-prop', 'error', 12],
    ])
    await write(path, '---\ndescription: Fixed\n---\n<UserCard :user-id="1" />')
    expect((await service.checkPage(path)).diagnostics).toEqual([])
  }
  finally {
    await normal.dispose()
    await service.dispose()
  }
}, 20000)

it('checks primitive prop literals and unions without evaluating expressions', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('components/InfoCard.vue', `<script setup lang="ts">
type Size = 'small' | 'large'
defineProps<{ size?: Size, count?: number, active?: boolean, label?: string, flexible?: string | number, level?: 1 | 2 }>()
</script>`)
  await write(path, `<InfoCard size="medium" :count="false" :label="3" :active="'false'" level="3" />

<InfoCard size="large" :count="-1" active :label="'ok'" flexible="2" :level="2" />

<InfoCard :count="counter" :label="getLabel()" :size="kind" v-model:active="enabled" />

<InfoCard v-bind="attrs" count="1" />

<InfoCard count="01" active="yes" :label="null" />

Example \`<InfoCard count="4" />\` and <InfoCard count="4" />`)
  const service = createContentService(app, { checkVue: true })
  try {
    const result = await service.checkPage(path, { fix: true })
    expect(result.fixed).toBe(0)
    expect(result.diagnostics.filter(d => d.code.startsWith('vue-')).map(d => [d.prop, d.actual, d.line])).toEqual([
      ['size', 'medium', 1],
      ['count', false, 1],
      ['active', 'false', 1],
      ['label', 3, 1],
      ['level', '3', 1],
      ['count', '01', 9],
      ['active', 'yes', 9],
      ['label', null, 9],
      ['count', '4', 11],
    ])
    expect(result.ok).toBe(false)
  }
  finally {
    await service.dispose()
  }
}, 20000)

it('previews exact edits, applies them through the CLI and rechecks without touching examples', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('components/InfoCard.vue', `<script setup lang="ts">
defineProps<{ itemCount: number, active?: boolean }>()
</script>`)
  const tag = '<InfoCard item-count="2" />'
  const raw = ['---', 'title: Test', 'description: Example', '---', `示例 🌱 ${tag}`, '', '<InfoCard', '  item-count="3"', '  active=\'false\' />', '', `\`${tag}\``, '', '```vue', tag, '```', ''].join('\r\n')
  await write(path, raw)
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const before = process.exitCode
  async function check(...args: string[]) {
    log.mockClear()
    process.exitCode = 0
    const cli = await createCli(['check', root, '--file', path, '--vue', '--json', ...args])
    await cli.exitProcess(false).parseAsync()
    return JSON.parse(log.mock.calls.flat().join('\n'))
  }
  try {
    const report = await check()
    expect(process.exitCode).toBe(1)
    expect(report.diagnostics[0]).toMatchObject({
      code: 'vue-prop-type',
      severity: 'error',
      component: 'InfoCard',
      prop: 'itemCount',
      actual: '2',
      expected: 'number',
      line: 5,
      column: 17,
      fix: { original: 'item-count="2"', replacement: ':item-count="2"' },
    })
    expect(report.totalDiagnostics).toBe(3)
    for (const { fix } of report.diagnostics)
      expect(raw.slice(fix.start, fix.end)).toBe(fix.original)
    expect(await readFile(join(root, path), 'utf8')).toBe(raw)
    const preview = await check('--fix-dry-run')
    expect(preview.fixPlan).toMatchObject({
      path,
      manualDiagnostics: 0,
      edits: report.diagnostics.map((d: ContentDiagnostic) => ({ ...d.fix, code: d.code, line: d.line, column: d.column })),
    })
    expect(process.exitCode).toBe(1)
    expect(await readFile(join(root, path), 'utf8')).toBe(raw)
    expect(await check('--fix')).toMatchObject({ ok: true, fixed: 3, diagnostics: [] })
    expect(process.exitCode).toBe(0)
    expect(await readFile(join(root, path), 'utf8')).toBe(raw.replace('item-count="2"', ':item-count="2"').replace('item-count="3"', ':item-count="3"').replace('active=\'false\'', ':active=\'false\''))
    expect(await check('--fix')).toMatchObject({ ok: true, fixed: 0 })
  }
  finally {
    log.mockRestore()
    process.exitCode = before
  }
}, 30000)

it('keeps public and non-Vue checks read-only', async () => {
  for (const options of [{ publicOnly: true, checkVue: true }, { checkVue: false }]) {
    const service = createContentService(app, options)
    try {
      await expect(service.checkPage(path, { fix: true })).rejects.toThrow('local Vue check')
    }
    finally {
      await service.dispose()
    }
  }
})

it('rejects stale articles and overlapping edits without writing', async () => {
  const { applyContentFixes } = await import('../packages/valaxy/node/content/fixes')
  const file = join(root, path)
  const raw = '<InfoCard count="2" />'
  const diagnostic = {
    code: 'vue-prop-type',
    severity: 'error' as const,
    message: '',
    hint: '',
    fix: { start: 10, end: 19, original: 'count="2"', replacement: ':count="2"' },
  }
  await write(path, `${raw} changed`)
  await expect(applyContentFixes(file, raw, [diagnostic])).rejects.toThrow('changed')
  await expect(applyContentFixes(file, raw, [diagnostic, diagnostic])).rejects.toThrow('overlapping')
  expect(await readFile(file, 'utf8')).toBe(`${raw} changed`)
})

it('includes real tags, slot text and demo fences alongside component metadata on request', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('components/ActionButton.vue', '<script setup lang="ts">defineProps<{ label?: string }>()</script>')
  const tag = '<ActionButton label="a > b">Run now</ActionButton>'
  const multiline = '<action-button\n  label="save"\n/>'
  const demo = '```demo\nActionButton\n```'
  await write(path, ['---', 'title: Test', '---', `Try 🌱 ${tag} here.`, '', multiline, '', demo, '', tag].join('\n').replaceAll('\n', '\r\n'))
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const cli = await createCli(['inspect', root, '--component', 'ActionButton', '--examples', '--json'])
    await cli.exitProcess(false).parseAsync()
    const result = JSON.parse(log.mock.calls.flat().join('\n'))
    expect(result.props).toContainEqual(expect.objectContaining({ name: 'label' }))
    expect(result.examples).toEqual([
      { path, line: 4, kind: 'tag', source: tag },
      { path, line: 6, kind: 'tag', source: multiline },
      { path, line: 10, kind: 'demo', source: demo },
    ])
  }
  finally {
    log.mockRestore()
  }
}, 20000)

it('skips private, excluded, malformed, shadowed and non-rendered examples', async () => {
  const tag = '<ActionButton />'
  const registry = () => ({ ActionButton: { from: 'components/ActionButton.vue', as: 'ActionButton' } })
  for (const [i, field] of ['draft: true', 'password: secret', 'gallery_password: secret', 'hide: index', 'encrypt: true', 'search: false', 'broken: ['].entries())
    await write(`pages/private-${i}.md`, `---\n${field}\n---\n${tag}`)
  await write('pages/_draft.md', tag)
  await write('pages/README.md', tag)
  await write('pages/internal/test.md', tag)
  app.options.config.router = { exclude: ['internal/**'] }
  await write('pages/shadow.md', `<script setup>import ActionButton from './other.vue'</script>\n\n${tag}`)
  await write('pages/partial.md', `<!-- valaxy-encrypt-start:secret -->\n\n${tag}\n\n<!-- valaxy-encrypt-end -->`)
  await write('pages/help.md', [`\`${tag}\``, '```vue', tag, '```', '', `<!-- ${tag} -->`, '', `<div v-pre>${tag}</div>`, '', `<pre>${tag}</pre>`].join('\n'))
  await write('.valaxy/content/pages/generated.md', tag)
  await write('outside/private.md', tag)
  await symlink(join(root, 'outside'), join(root, 'pages/linked'), 'junction')
  expect(await findComponentExamples(app.options, 'ActionButton', registry)).toEqual([])
  await write(path, tag)
  app.options.config.siteConfig.frontmatter = { hide: true }
  expect(await findComponentExamples(app.options, 'ActionButton', registry)).toEqual([])
})

it('limits distinct examples in path order and omits oversized snippets', async () => {
  const registry = () => ({ ActionButton: { from: 'components/ActionButton.vue', as: 'ActionButton' } })
  await write('pages/0.md', `<ActionButton label="${'a'.repeat(600)}" />`)
  for (let i = 6; i > 0; i--)
    await write(`pages/${i}.md`, `<ActionButton label="${i}" />`)
  const examples = await findComponentExamples(app.options, 'ActionButton', registry)
  expect(examples.map(item => item.path)).toEqual(['pages/1.md', 'pages/2.md', 'pages/3.md', 'pages/4.md', 'pages/5.md'])
})

it('locates errors in ranged fragments, tracks missing dependencies and only fixes the entry file', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('components/InfoCard.vue', '<script setup lang="ts">defineProps<{ count: number }>()</script>')
  const main = '---\ndescription: Split article\n---\n<!-- @include: @/parts/one.md -->\n\n<InfoCard count="2" />'
  const child = 'Skip\n\n<InfoCard count="1" />\n\n```demo\nBadDemo\n```\n\n[missing](./absent.md)\n\n<!-- @include: ./absent.md -->'
  await write(path, main)
  await write('parts/one.md', '<!-- @include: ./two.md{3,} -->')
  await write('parts/two.md', child)
  const service = createContentService(app, { checkVue: true })
  const restricted = createContentService(app, { publicOnly: true })
  try {
    const page = await service.inspectPage(path)
    expect(page.dependencies).toEqual(['parts/one.md', 'parts/two.md', 'parts/absent.md'])
    expect((await restricted.inspectPage(path)).dependencies).toBeUndefined()
    expect((await restricted.checkPage(path)).diagnostics).toEqual([])
    const report = await service.checkPage(path, { fix: true })
    expect(report.fixed).toBe(1)
    expect(report.page?.revision).not.toBe(page.revision)
    expect(report.page?.revision).toBe((await service.inspectPage(path)).revision)
    expect(report.ok).toBe(false)
    expect(report.diagnostics.map(d => [d.code, d.file, d.line])).toEqual([
      ['include-missing', 'parts/two.md', 11],
      ['vue-prop-type', 'parts/two.md', 3],
      ['demo-missing', 'parts/two.md', 5],
      ['missing-link', 'parts/two.md', 9],
    ])
    expect(report.diagnostics.every(d => !d.fix)).toBe(true)
    expect(await readFile(join(root, path), 'utf8')).toBe(main.replace('count=', ':count='))
    expect(await readFile(join(root, 'parts/two.md'), 'utf8')).toBe(child)
  }
  finally {
    await service.dispose()
    await restricted.dispose()
  }
}, 20000)

describe('affected articles', () => {
  it('traces shared, ranged and deleted includes, scans routes once and refreshes after edits', async () => {
    const target = 'snippets/detail.md'
    const direct = 'pages/intro.md'
    const section = 'snippets/section.md'
    const include = `<!-- @include: @/${target} -->`
    await write(direct, `---\ntitle: Intro\n---\n${include}`)
    await write(path, '<!-- @include: @/snippets/section.md{2,} -->')
    await write(section, `${include}\n<!-- @include: ./detail.md -->\nEnd`)
    await write('pages/excluded.md', '<!-- @include: @/snippets/section.md{3,3} -->')
    await write('pages/_private.md', include)
    await write('pages/examples.md', `\`${include}\`\n\n\`\`\`md\n${include}\n\`\`\``)
    const hook = vi.fn()
    app.hook('vue-router:beforeWriteFiles', hook)
    const service = createContentService(app)
    try {
      const found = await service.inspectAffected(target)
      expect(found.pages).toEqual([
        { path: direct, references: [{ kind: 'include', file: direct, line: 4 }] },
        { path, references: [{ kind: 'include', file: section, line: 2 }] },
      ])
      expect(hook).not.toHaveBeenCalled()
      const failed = await service.inspectAffected(target, { check: true })
      expect(failed.ok).toBe(false)
      expect(hook).toHaveBeenCalledTimes(1)
      expect(failed.pages.map(page => page.diagnostics?.find(d => d.severity === 'error')?.code)).toEqual(['include-missing', 'include-missing'])
      await write(target, 'Restored')
      await write(path, 'No longer included.')
      expect(await service.inspectAffected(target, { check: true })).toMatchObject({ ok: true, pages: [{ path: direct, ok: true }] })
      expect(await service.inspectAffected(direct)).toMatchObject({ pages: [{ path: direct, references: [{ kind: 'entry' }] }] })
      expect(await service.inspectAffected('snippets/unused.md')).toEqual({ affected: 'snippets/unused.md', pages: [], ok: true, skipped: [] })
    }
    finally {
      await service.dispose()
    }
  })

  it('matches registered components in tags and nested demos without matching shadowed names', async () => {
    await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
    const component = 'components/ActionButton.vue'
    await write(component, '<script setup lang="ts">defineProps<{ count: number }>()</script>')
    await write('pages/posts/button.md', '---\ndescription: Button\n---\n<action-button count="1" />')
    await write('pages/local.md', '<script setup>import ActionButton from "./Other.vue"</script>\n\n<ActionButton />')
    await write('pages/example.md', '```vue\n<ActionButton />\n```')
    await write('snippets/demo.md', 'Skip\n\n```demo\nActionButton\n```')
    await write(path, '---\ndescription: Demo\n---\n<!-- @include: @/snippets/demo.md{3,} -->')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const before = process.exitCode
    try {
      const cli = await createCli(['check', root, '--affected', component, '--vue', '--json'])
      await cli.exitProcess(false).parseAsync()
      const result = JSON.parse(log.mock.calls.flat().join('\n'))
      expect(process.exitCode).toBe(1)
      expect(result).toMatchObject({
        affected: component,
        skipped: [],
        ok: false,
        pages: [
          { path: 'pages/posts/button.md', references: [{ kind: 'tag', file: 'pages/posts/button.md', line: 4 }], diagnostics: [{ code: 'vue-prop-type' }] },
          { path, references: [{ kind: 'demo', file: 'snippets/demo.md', line: 3 }], diagnostics: [{ code: 'vue-missing-prop', file: 'snippets/demo.md', line: 3 }] },
        ],
      })
      expect(await readFile(join(root, 'pages/posts/button.md'), 'utf8')).toBe('---\ndescription: Button\n---\n<action-button count="1" />')
    }
    finally {
      log.mockRestore()
      process.exitCode = before
    }
  }, 20000)

  it('refuses public access and reports incomplete scans', async () => {
    const service = createContentService(app)
    const restricted = createContentService(app, { publicOnly: true })
    try {
      await expect(restricted.inspectAffected('fragment.md')).rejects.toThrow('local access')
      await expect(service.inspectAffected(join(root, 'outside.md'))).rejects.toThrow('site-relative')
      await expect(service.inspectAffected('components/Missing.vue')).rejects.toThrow('registered component')
      await write(path, '---\nbad: [\n---\n<!-- @include: @/fragment.md -->')
      expect(await service.inspectAffected('fragment.md')).toMatchObject({ ok: false, skipped: [path] })
    }
    finally {
      await service.dispose()
      await restricted.dispose()
    }
  })
})

it('checks static event and slot names with fragment locations and Vue listener conventions', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('components/ActionCard.vue', `<script setup lang="ts">
defineProps<{ onClose?: () => void }>()
defineEmits<{ saveItem: [], 'update:modelValue': [value: string] }>()
defineSlots<{ icon(props: { active: boolean }): any, default(): any }>()
</script>`)
  await write(path, '<!-- @include: @/snippets/card.md -->')
  await write('snippets/card.md', `<ActionCard @save-item.once="save" @click.stop="go" @update:model-value="set" @close="close" @vue:mounted="init">
  <template #icon="{ active }">{{ active }}</template>
  <template #default><ActionCard @saev="save" /></template>
  <template #icno>Wrong</template>
</ActionCard>

<ActionCard v-on:wrong="save" v-slot:other />

<ActionCard @[event]="fn" v-on="listeners">
  <template #[slot]>Dynamic</template>
</ActionCard>

<ActionCard v-slot="data" />`)
  const service = createContentService(app, { checkVue: true })
  try {
    const result = await service.checkPage(path)
    expect(result.ok).toBe(true)
    expect(result.diagnostics.filter(d => d.code.startsWith('vue-'))).toMatchObject([
      { code: 'vue-unknown-event', severity: 'warning', component: 'ActionCard', event: 'saev', file: 'snippets/card.md', line: 3, hint: expect.stringContaining('saveItem') },
      { code: 'vue-unknown-slot', slot: 'icno', line: 4, hint: expect.stringContaining('icon') },
      { code: 'vue-unknown-event', event: 'wrong', line: 7 },
      { code: 'vue-unknown-slot', slot: 'other', line: 7 },
    ])
  }
  finally {
    await service.dispose()
  }
}, 20000)

describe('changed articles', () => {
  function git(...args: string[]) {
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root })
  }

  it('merges staged, unstaged and untracked paths and compares a commit in a nested site', async () => {
    git('init', '-q')
    const site = join(root, 'blog')
    const fragment = 'snippets/共享 intro.md'
    const post = 'pages/post.md'
    const component = 'components/ActionButton.vue'
    await write(`blog/${post}`, `<!-- @include: @/${fragment} -->`)
    await write(`blog/${fragment}`, '<ActionButton />')
    await write(`blog/${component}`, '<template>Go</template>')
    await write('blog/pages/unrelated.md', 'Other')
    await write('blog/.gitignore', 'ignored.md')
    git('add', '.')
    git('commit', '-qm', 'Initial')
    const service = createContentService(createValaxyNode({ ...app.options, userRoot: site, roots: [site] }))
    try {
      await write(path, 'Outside site')
      await write('blog/pages/ignored.md', 'Ignored')
      expect(await service.checkChanged()).toMatchObject({ ok: true, changed: [], pages: [] })
      await write(`blog/${fragment}`, '<ActionButton />\n')
      git('add', 'blog/snippets')
      await write(`blog/${component}`, '<template>Save</template>')
      await write('blog/pages/new.md', 'New')
      const result = await service.checkChanged()
      expect(result.changed).toEqual([component, 'pages/new.md', fragment])
      expect(result.pages).toMatchObject([
        { path: 'pages/new.md', references: [{ kind: 'entry', target: 'pages/new.md' }] },
        { path: post, references: [{ kind: 'include', target: fragment }, { kind: 'tag', target: component }] },
      ])
      git('add', 'blog')
      git('commit', '-qm', 'Edit')
      expect((await service.checkChanged('HEAD~1')).changed).toEqual(result.changed)
      await expect(service.checkChanged('bad-ref')).rejects.toThrow()
      await rm(join(site, fragment))
      expect(await service.checkChanged()).toMatchObject({ ok: false, pages: [{ path: post, diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'include-missing' })]) }] })
      await rm(join(site, component))
      const fallback = await service.checkChanged()
      expect(fallback.fallback).toEqual([component])
      expect(fallback.pages.map(page => page.path)).toEqual(['pages/ignored.md', 'pages/new.md', post, 'pages/unrelated.md'])
    }
    finally {
      await service.dispose()
    }
  }, 20000)

  it('rejects public access and non-repositories', async () => {
    await expect(createContentService(app, { publicOnly: true }).checkChanged()).rejects.toThrow('local access')
    await expect(createContentService(app).checkChanged()).rejects.toThrow()
  })
})

it('previews batch edits past the diagnostic cap while leaving shared fragments and entries untouched', async () => {
  await symlink(join(__dirname, '../node_modules'), join(root, 'node_modules'), 'junction')
  await write('components/ItemCount.vue', '<script setup lang="ts">defineProps<{ count: number }>()</script>')
  const tag = '<ItemCount count="2" />'
  const fragment = 'snippets/count.md'
  const raw = `---\ndescription: Test\n---\n<!-- @include: @/${fragment} -->\n\n${Array.from({ length: 101 }).fill(tag).join('\n\n')}`
  await write(fragment, tag)
  await write(path, raw)
  const service = createContentService(app, { previewFixes: true })
  try {
    const report = await service.inspectAffected(fragment, { check: true })
    const page = report.pages[0]
    expect(page.diagnostics).toHaveLength(100)
    expect(page.fixPlan?.manualDiagnostics).toBe(1)
    expect(page.fixPlan?.edits).toHaveLength(101)
    expect(page.fixPlan?.edits[0]).toMatchObject({ prop: 'count', line: 6, replacement: ':count="2"' })
    expect(await readFile(join(root, path), 'utf8')).toBe(raw)
    expect(await readFile(join(root, fragment), 'utf8')).toBe(tag)
    await expect(service.checkPage(path, { fix: true })).rejects.toThrow('separately')
  }
  finally {
    await service.dispose()
  }
}, 20000)

it('keeps local previews out of public checks and rejects non-local or ambiguous browser targets', () => {
  expect(() => createContentService(app, { publicOnly: true, runtime: 'http://localhost' })).toThrow('local access')
  expect(() => createContentService(app, { publicOnly: true, previewFixes: true })).toThrow('local access')
  for (const runtime of ['https://example.org', 'http://localhost/blog/', 'http://localhost?query', 'http://user@localhost', 'file:///tmp'])
    expect(() => createContentService(app, { runtime })).toThrow('local server origin')
})

it('prefers the test runner browser over a different hoisted Playwright version', async () => {
  const { createRuntimeChecker } = await import('../packages/valaxy/node/content/runtime')
  await write('node_modules/playwright/index.js', 'exports.chromium = { launch() { throw new Error("hoisted") } }')
  await write('node_modules/@playwright/test/index.js', 'exports.chromium = { launch() { throw new Error("runner") } }')
  const checker = createRuntimeChecker(root, 'http://localhost:4859')
  await expect(checker.check('/')).rejects.toThrow('runner')
})

describe('content discovery', () => {
  async function query(command: string, ...args: string[]) {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const cli = await createCli([command, root, ...args, '--json'])
      await cli.exitProcess(false).parseAsync()
      return JSON.parse(log.mock.calls.flat().join('\n'))
    }
    finally {
      log.mockRestore()
    }
  }

  it('provides an open JSON Schema without loading project configuration', async () => {
    await write('valaxy.config.ts', 'throw new Error("unexpected config load")')
    expect(await query('inspect', '--schema')).toMatchObject({
      version: 1,
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          title: { anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: { type: 'string' } }] },
          layout: { anyOf: [{ type: 'string' }, { const: false }] },
          draft: { type: 'boolean' },
          hide: { enum: [false, true, 'index'] },
        },
      },
    })
  })

  it('groups each local entry once and exposes only selected site conventions', async () => {
    await write('site.config.ts', `export default {
      lang: 'fr', languages: ['fr'], publishing: { readme: true },
      frontmatter: { password: 'secret-default' }, author: { email: 'private@example.org' },
    }`)
    await write('valaxy.config.ts', `export default {
      router: { exclude: ['skip.md'] },
      loaders: [{ name: 'test', load() { throw new Error('unexpected loader') } }],
    }`)
    await write('pages/README.md', '---\npassword: secret\n---\nPrivate body')
    await write('pages/skip.md', 'Excluded')
    await write('pages/_notes.md', 'Unpublished')
    await write('pages/posts/a.md', '---\ndraft: true\n---')
    await write('pages/collections/指南/index.ts', 'throw new Error("unexpected collection import")')
    await write('pages/collections/指南/part/1.md', '---\nbroken: [\n---')
    await write('.valaxy/content/pages/imported.md', 'Generated')
    const collections = await query('inspect', '--collections')
    expect(collections).toEqual({
      version: 1,
      collections: [
        { name: 'pages', path: 'pages', files: ['pages/README.md'] },
        { name: 'posts', path: 'pages/posts', files: ['pages/posts/a.md', path] },
        { name: 'collections/指南', path: 'pages/collections/指南', files: ['pages/collections/指南/part/1.md'] },
      ],
    })
    const result = await query('inspect', '--capabilities')
    const options = await resolveOptions({ userRoot: root })
    expect(await discoverContent(options)).toEqual({
      ...await query('inspect', '--schema'),
      ...collections,
      ...result,
    })
    expect(result).toMatchObject({
      version: 1,
      capabilities: {
        revision: 'sha256',
        lang: 'fr',
        languages: ['fr'],
        publishing: { drafts: false, readme: true, underscore: false },
        inspect: expect.arrayContaining(['schema', 'collections', 'capabilities']),
        check: expect.arrayContaining(['changed', 'fix-dry-run', 'runtime']),
      },
    })
    expect(JSON.stringify(result)).not.toMatch(/secret|private@example|Private body/)
  })

  it('discovers a post, edits its localized title and verifies the resolved preview', async () => {
    await write('site.config.ts', 'export default { lang: \'fr\', languages: [\'en\', \'fr\'] }')
    const post = 'pages/posts/bonjour.md'
    const rest = 'description: Greeting\ncustom: keep\n---\nOriginal body.'
    await write(post, `---\ntitle: Hello\n${rest}`)

    const { version, capabilities } = await query('inspect', '--capabilities')
    expect(version).toBe(1)
    expect(capabilities.inspect).toEqual(expect.arrayContaining(['collections', 'schema', 'file']))
    const { collections } = await query('inspect', '--collections')
    const files: string[] = collections.find((c: { name: string }) => c.name === 'posts').files
    const target = files.find(file => file.endsWith('/bonjour.md'))!
    const { schema } = await query('inspect', '--schema')
    expect(schema.properties.title.anyOf).toContainEqual(expect.objectContaining({ type: 'object' }))

    const source = await readFile(join(root, target), 'utf8')
    await write(target, source.replace('title: Hello', `title:\n  en: Hello\n  ${capabilities.lang}: Bonjour`))
    expect(await query('check', '--file', target, '--vue')).toMatchObject({ ok: true })
    expect(await query('inspect', '--file', target)).toMatchObject({
      metadata: { title: 'Bonjour' },
      routes: [{ previewPath: '/posts/bonjour' }],
    })
    expect(await readFile(join(root, target), 'utf8')).toContain(rest)
  })

  it.each(['{}', '[Hello]', '{ en: true }'])('rejects malformed localized titles %s', async (title) => {
    await write(path, `---\ntitle: ${title}\n---\nBody`)
    const result = await createContentService(app).checkPage(path)
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'frontmatter-type', line: 2 }))
  })

  it('rejects ambiguous discovery requests before loading a project', async () => {
    const cli = await createCli(['inspect', root, '--schema', '--components'])
    cli.exitProcess(false).fail((message) => {
      throw new Error(message)
    })
    expect(() => cli.parseSync()).toThrow('exactly one')
  })
})
