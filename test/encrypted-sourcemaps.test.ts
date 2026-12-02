import type { Plugin } from 'vite'
import type { ResolvedValaxyOptions } from '../packages/valaxy/node/types'
import { Buffer } from 'node:buffer'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'
import { expect, it } from 'vitest'
import { StateManager } from '../packages/valaxy/node/app/state'
import { createMarkdownPlugin } from '../packages/valaxy/node/plugins/markdown/transform'
import { createValaxyPlugin } from '../packages/valaxy/node/plugins/valaxy'

it.each([true, 'hidden', 'inline'].flatMap(sourcemap => [false, true].map(transformPaths => ({ sourcemap: sourcemap as true | 'hidden' | 'inline', transformPaths }))))('redacts encrypted Markdown from $sourcemap maps (transformPaths=$transformPaths) and preserves public sources', async ({ sourcemap, transformPaths }) => {
  const root = await mkdtemp(resolve('test/fixtures/.encrypted-maps-'))
  const state = new StateManager()
  const privateBody = 'SOURCEMAP_PRIVATE_BODY_872'
  const password = 'SOURCEMAP_PASSWORD_872'
  const partialPassword = 'PARTIAL_PASSWORD_872'
  const includedSecret = 'INCLUDED_PRIVATE_BODY_872'
  const publicSource = '# SOURCEMAP_PUBLIC_BODY_872'
  const galleryPassword = 'GALLERY_PASSWORD_872'
  const galleryPhoto = 'GALLERY_PRIVATE_PHOTO_872'
  const secrets = [privateBody, password, partialPassword, includedSecret, galleryPassword, galleryPhoto]
  try {
    const files: Record<string, string> = {
      'public.md': publicSource,
      'gallery.md': `---\ngallery_password: ${galleryPassword}\nphotos:\n  - https://example.com/${galleryPhoto}.jpg\n---\nGALLERY_PUBLIC_BODY_872`,
      'whole.md': `---\npassword: ${password}\n---\n${privateBody}`,
      'partial.md': `# Public\n\n<!-- valaxy-encrypt-start:${partialPassword} -->\n${privateBody}\n<!-- valaxy-encrypt-end -->`,
      'included.md': '# Public include\n\n<!-- @include: ./fragment.md -->',
      'fragment.md': `<!-- valaxy-encrypt-start:${partialPassword} -->\n${includedSecret}\n<!-- valaxy-encrypt-end -->`,
      'mapped.js': 'console.log("public");\nconsole.log("encrypted");',
      'entry.js': 'import "./mapped.js"; import a from "./public.md"; import b from "./whole.md"; import c from "./partial.md"; import d from "./included.md"; import e from "./gallery.md"; console.log(a,b,c,d,e)',
    }
    // The Markdown transform emits an empty map. Supply an actual input map
    // so redaction and preservation are exercised even when Rolldown omits unmapped modules.
    const mappedMarkdown: Plugin = {
      name: 'fixture:mapped-markdown',
      transform(code, id) {
        if (resolve(id) !== join(root, 'mapped.js'))
          return
        return {
          code,
          map: {
            version: 3,
            names: [],
            sources: ['public.md', 'whole.md'],
            sourcesContent: [publicSource, files['whole.md']],
            mappings: 'AAAA;ACAA',
          },
        }
      },
    }
    await Promise.all(Object.entries(files).map(([file, text]) => writeFile(join(root, file), text)))
    const options = {
      userRoot: root,
      pages: [],
      mode: 'build',
      config: {
        build: { ignoreDeadLinks: false },
        features: {},
        markdown: { highlight: (code: string) => code },
        siteConfig: { encrypt: { enable: true, iv: Array.from({ length: 16 }).fill(1), salt: Array.from({ length: 16 }).fill(2) }, lastUpdated: false },
      },
    } as unknown as ResolvedValaxyOptions
    const result = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [mappedMarkdown, await createMarkdownPlugin(options, undefined, state), await createValaxyPlugin(options, {}, state), vue({ include: [/\.vue$/, /\.md$/] })],
      build: {
        write: false,
        minify: false,
        sourcemap,
        rollupOptions: {
          input: join(root, 'entry.js'),
          external: ['vue', 'valaxy'],
          output: transformPaths ? { sourcemapPathTransform: source => `app:///${source}` } : {},
        },
      },
    })
    if (!('output' in result))
      throw new Error('Expected a single Vite build output')
    const maps: any[] = []
    for (const output of result.output) {
      const content = output.type === 'chunk' ? output.code : String(output.source)
      if (output.fileName.endsWith('.map'))
        maps.push(JSON.parse(content))
      for (const match of content.matchAll(/sourceMappingURL=data:application\/json[^,]*;base64,(\S+)/g))
        maps.push(JSON.parse(Buffer.from(match[1], 'base64').toString()))
      for (const sentinel of secrets)
        expect(content).not.toContain(sentinel)
    }
    expect(result.output.some(output => output.type === 'chunk' && output.code.includes('GALLERY_PUBLIC_BODY_872'))).toBe(true)
    expect(maps.length).toBeGreaterThan(0)
    expect(maps.some(map => map.sourcesContent?.includes(publicSource))).toBe(true)
    for (const map of maps) {
      expect(map.mappings.length).toBeGreaterThan(0)
      for (const sentinel of secrets)
        expect(JSON.stringify(map)).not.toContain(sentinel)
    }
  }
  finally {
    state.dispose()
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it('redacts Windows aliases after the bundler converts callback backslashes to forward slashes', async () => {
  const root = 'D:/a/valaxy/valaxy/test/fixture'
  const id = `${root}/private.md`
  const state = new StateManager()
  const options = {
    userRoot: root,
    pages: [],
    mode: 'build',
    config: {
      build: { ignoreDeadLinks: false },
      features: {},
      markdown: { highlight: (code: string) => code },
      siteConfig: { encrypt: { enable: false }, lastUpdated: false },
    },
  } as unknown as ResolvedValaxyOptions
  const plugins = await createValaxyPlugin(options, {}, state)
  const loader = plugins.find(plugin => plugin.name === 'valaxy:loader')!
  const privacy = plugins.find(plugin => plugin.name === 'valaxy:private-sourcemaps')!
  try {
    state.set({ id, title: '', headers: [], links: [], frontmatter: { encrypt: true } })
    await (loader.configResolved as any)({})
    await (loader.transform as any).call({ addWatchFile() {} }, '<template>Private body</template>', id)
    const output = (privacy.outputOptions as any)({
      dir: `${root}/dist`,
      sourcemapPathTransform: (source: string) => `app:///${source}`,
    })
    // Windows callbacks use native paths. Rolldown's emitted source paths use
    // forward slashes, so the alias captured in the callback is not byte-identical.
    const mapPath = 'D:\\a\\valaxy\\valaxy\\test\\fixture\\dist\\assets\\entry.js.map'
    const privateAlias = output.sourcemapPathTransform('..\\..\\private.md', mapPath)
    const publicAlias = output.sourcemapPathTransform('..\\..\\public.md', mapPath)
    expect(privateAlias).toBe('app:///..\\..\\private.md')
    const map = {
      version: 3,
      sources: [privateAlias.replaceAll('\\', '/'), publicAlias.replaceAll('\\', '/')],
      sourcesContent: ['PRIVATE_WINDOWS_BODY', 'PUBLIC_WINDOWS_BODY'],
      names: [],
      mappings: 'AAAA',
    }
    const asset = { type: 'asset', fileName: 'assets/entry.js.map', source: JSON.stringify(map) }
    ;(privacy.generateBundle as any).handler({ dir: `${root}/dist` }, { 'assets/entry.js.map': asset })
    expect(JSON.parse(asset.source).sourcesContent).toEqual([null, 'PUBLIC_WINDOWS_BODY'])
  }
  finally {
    state.dispose()
  }
})
