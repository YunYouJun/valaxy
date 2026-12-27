import type { PreviewManifest } from '../packages/valaxy/preview/protocol'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { resolveOptions } from '../packages/valaxy/node/options'
import { createPreviewReceiver } from '../packages/valaxy/preview/client/receiver'
import { previewManifestUrl } from '../packages/valaxy/preview/host'
import { buildPreview, previewDefaults, previewOrigins, previewOutput } from '../packages/valaxy/preview/node'
import { isPreviewManifest, isPreviewRequest, isPreviewResponse, maxMediaBytes, maxSourceBytes, previewProtocol } from '../packages/valaxy/preview/protocol'

const manifest: PreviewManifest = {
  protocol: previewProtocol,
  buildId: 'build-one',
  valaxyVersion: '1.0.0',
  theme: { name: 'yun', version: '1.0.0' },
  site: { title: 'Example', lang: 'en' },
  base: '/blog/',
  entries: { editor: './', embed: './embed/' },
  capabilities: { markdown: [], components: [], languages: [], media: true },
}
const hello = { type: 'hello', protocol: previewProtocol, sessionId: crypto.randomUUID() }
const request = { ...hello, type: 'render', revision: 1, path: '/blog/posts/draft', source: '# First' }

describe('static preview package', () => {
  it('keeps opt-in and allowed origins under site control', async () => {
    const userRoot = await mkdtemp(join(tmpdir(), 'valaxy-preview-opt-in-'))
    try {
      const theme = './theme'
      await mkdir(join(userRoot, theme))
      await writeFile(join(userRoot, theme, 'package.json'), '{"name":"valaxy-theme-fixture","version":"1.0.0"}')
      await writeFile(join(userRoot, theme, 'valaxy.config.ts'), 'export default { preview: { enabled: true, allowedOrigins: ["https://theme.test"] } }')
      expect((await resolveOptions({ userRoot, theme }, 'build')).config.preview).toBeUndefined()
      await writeFile(join(userRoot, 'valaxy.config.ts'), 'export default { preview: { enabled: true, allowedOrigins: ["https://editor.test"] } }')
      expect((await resolveOptions({ userRoot, theme }, 'build')).config.preview).toEqual({ enabled: true, allowedOrigins: ['https://editor.test'] })
    }
    finally {
      await rm(userRoot, { recursive: true, force: true })
    }
  })

  it('only builds when explicitly enabled', async () => {
    type Options = Parameters<typeof buildPreview>[0]
    for (const preview of [undefined, {}, { enabled: false }, { enabled: 'true' }])
      await expect(buildPreview({ config: { preview } } as Options)).resolves.toBeUndefined()
  })

  it('only exports public display defaults', () => {
    expect(previewDefaults({
      aside: false,
      color: 'teal',
      tags: ['sky', 'clouds'],
      categories: [{ password: 'private' }],
      password: 'private',
      custom: 'private',
    })).toEqual({ aside: false, color: 'teal', tags: ['sky', 'clouds'] })
  })

  it('reserves SPA routes in themes and addons even when the user has no pages', async () => {
    const userRoot = await mkdtemp(join(tmpdir(), 'valaxy-preview-routes-'))
    try {
      const addon = join(userRoot, 'addon')
      await mkdir(join(addon, 'pages'), { recursive: true })
      await writeFile(join(addon, 'pages', 'notes.vue'), '<template>Notes</template>')
      const options = await resolveOptions({ userRoot, theme: 'yun' }, 'build')
      options.roots.push(addon)
      for (const path of ['posts', 'Notes']) {
        options.config.preview = { enabled: true, path }
        await expect(buildPreview(options)).rejects.toThrow('Preview output conflicts')
      }
    }
    finally {
      await rm(userRoot, { recursive: true, force: true })
    }
  })

  it('rejects untrusted output paths, existing files and route collisions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'valaxy-paths-'))
    try {
      expect(previewOutput(dir)).toBe(join(dir, '__valaxy/preview'))
      expect(previewOutput(dir, 'sandbox/example/')).toBe(join(dir, 'sandbox/example'))
      for (const path of ['', '/', '../other', 'x/../../', 'a//b', 'a?b', 'a#b', 'a\\b', '%2e%2e'])
        expect(() => previewOutput(dir, path)).toThrow()
      await writeFile(join(dir, 'posts.html'), 'a')
      await writeFile(join(dir, 'assets'), 'b')
      for (const path of ['posts', 'assets', 'assets/preview', 'about', 'blog'])
        expect(() => previewOutput(dir, path, ['about.md', 'blog/index.md'])).toThrow('conflicts')
    }
    finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('requires exact origins and credential-free site URLs', () => {
    expect(previewOrigins()).toEqual([])
    expect(previewOrigins(['https://a.test/', 'https://a.test', 'http://localhost:4000'])).toEqual(['https://a.test', 'http://localhost:4000'])
    for (const url of ['*', 'null', 'https://*.test', 'https://a.test/foo', 'file:///x', 'https://abc@a.test', 'https://a.test/?query'])
      expect(() => previewOrigins([url])).toThrow()
    for (const url of ['javascript:alert(1)', 'http://remote.test', 'http://[::1]:4173/', 'https://abc@a.test', 'https://a.test/?draft', 'https://a.test/#draft'])
      expect(() => previewManifestUrl(url)).toThrow()
    expect(previewManifestUrl('https://a.test/blog').href).toBe('https://a.test/blog/__valaxy/preview/manifest.json')
    expect(previewManifestUrl('http://localhost:4040/custom/manifest.json').pathname).toBe('/custom/manifest.json')
    expect(previewManifestUrl('http://127.0.0.1:4173/').origin).toBe('http://127.0.0.1:4173')
  })
})

describe('preview transport', () => {
  it('validates manifests, session IDs, fields, UTF-8 sizes and media paths', () => {
    expect(isPreviewManifest(manifest)).toBe(true)
    for (const patch of [{ protocol: 0 }, { base: '/' + '/host/' }, { buildId: '' }, { entries: { editor: './', embed: '//other.test/' } }])
      expect(isPreviewManifest({ ...manifest, ...patch })).toBe(false)
    expect(isPreviewResponse({ ...hello, type: 'ready', manifest })).toBe(true)
    expect(isPreviewResponse({ ...hello, type: 'error', revision: 0, diagnostics: [false] })).toBe(false)
    expect(isPreviewRequest({ ...request, locale: 'zh-CN', media: { '/blog/p.png': 'data:image/png;base64,YQ==' } }, manifest.base)).toBe(true)
    expect(isPreviewRequest({ ...request, path: '/blog/文章/山路', media: { '/blog/文章/云.png': 'data:image/png;base64,YQ==' } }, manifest.base)).toBe(true)
    expect(isPreviewRequest({ ...request, path: '/博客/文章' }, '/%E5%8D%9A%E5%AE%A2/')).toBe(true)
    for (const patch of [
      { type: 'other' },
      { protocol: 2 },
      { sessionId: '' },
      { revision: 1.2 },
      { revision: -1 },
      { revision: Number.NaN },
      { path: '/other/' },
      { path: '//a.test' },
      { path: '/blog/../outside' },
      { path: '/blog/%2E%2e/outside' },
      { path: '/blog/%2F/other' },
      { path: '/blog/%00' },
      { path: '/blog/bad%' },
      { path: '/blog/a?draft' },
      { appearance: 'purple' },
      { locale: { lang: 'en' } },
      { extra: true },
      { source: '云'.repeat(Math.ceil(maxSourceBytes / 3)) },
      { media: { '/blog/p': 'https://a.test' } },
      { media: { '/blog/p': 'data:image/svg+xml;base64,YQ==' } },
      { media: { '/blog/p': 'data:image/png;base64,YQ__' } },
      { media: { '/blog/p': `data:image/png;base64,${'a'.repeat(maxMediaBytes)}` } },
    ]) {
      expect(isPreviewRequest({ ...request, ...patch }, manifest.base)).toBe(false)
    }
  })

  it('coalesces stale replies, reloads, invalid messages and rejected renders', async () => {
    const later = Promise.withResolvers<string[]>()
    const target = { clear: vi.fn(), render: vi.fn().mockReturnValueOnce(later.promise).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('private content')) }
    const receive = createPreviewReceiver(manifest, target)
    expect(await receive(request)).toBeUndefined()
    expect(await receive({ ...hello, protocol: -1 })).toMatchObject({ type: 'error', revision: 0 })
    expect(await receive(hello)).toMatchObject({ type: 'ready', manifest })
    expect(await receive(request, 'https://another-allowed-origin.test')).toBeUndefined()
    const slow = receive(request)
    expect(await receive(request)).toBeUndefined()
    const latest = { ...request, revision: 3, source: 'new' }
    expect(await receive(latest)).toMatchObject({ type: 'rendered', revision: 3 })
    expect(await receive({ ...request, revision: 2 })).toBeUndefined()
    later.resolve(['old'])
    expect(await slow).toBeUndefined()
    expect(await receive({ ...latest, revision: 4, source: null })).toMatchObject({ type: 'error', revision: 4 })
    expect(await receive({ ...latest, revision: 5 })).toMatchObject({ type: 'error', diagnostics: ['Unable to render this revision'] })
    expect(await receive({ ...hello, sessionId: crypto.randomUUID() })).toMatchObject({ type: 'ready' })
    expect(await receive({ ...request, revision: 6 })).toBeUndefined()
    expect(target.render).toHaveBeenCalledTimes(3)
  })
})
