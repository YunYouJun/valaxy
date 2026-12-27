import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { isPreviewManifest } from 'valaxy/preview/protocol'

const userRoot = import.meta.dirname
const dist = join(userRoot, 'dist')
const cli = fileURLToPath(import.meta.resolve('valaxy/bin/valaxy.mjs'))

interface BuildOptions {
  ssg: boolean
  output: string
  enabled: boolean
  base?: string
  path?: string
}

function build({ ssg, output, enabled, base = '/blog/', path }: BuildOptions) {
  const env = { ...process.env, VALAXY_TEST_PREVIEW: enabled ? '1' : '', VALAXY_TEST_BASE: base, VALAXY_TEST_PREVIEW_PATH: path }
  try {
    execFileSync(process.execPath, [cli, 'build', userRoot, '--output', output, ...ssg ? ['--ssg'] : []], {
      env,
      stdio: 'pipe',
      maxBuffer: 8 * 1024 * 1024,
    })
  }
  catch (error) {
    if (error instanceof Error && 'stderr' in error)
      console.error(String(error.stderr))
    throw error
  }
}

async function verify(output: string, path: string, base: string) {
  const root = join(output, path)
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'))
  assert(isPreviewManifest(manifest))
  assert.equal(manifest.base, base)
  assert.equal(manifest.theme.name, 'yun')
  assert.deepEqual(manifest.capabilities.components, ['TrailMarker'])
  for (const entry of ['index.html', 'embed/index.html']) {
    const html = await readFile(join(root, entry), 'utf8')
    assert.match(html, /noindex,nofollow/)
    assert.match(html, /src="\.\.?\/assets\//)
    assert.doesNotMatch(html, /(?:href|src)="\//)
  }
}

async function checkBuilds() {
  const temp = await mkdtemp(join(tmpdir(), 'valaxy-preview-site-'))
  try {
    // Build the same SPA with and without a custom preview path.
    build({ ssg: false, output: temp, enabled: true, base: '/', path: 'try' })
    await verify(temp, 'try', '/')
    build({ ssg: false, output: temp, enabled: false, base: '/' })
    assert(!existsSync(join(temp, 'try')), 'disabling preview must remove the old output')

    build({ ssg: true, output: dist, enabled: false })
    const ordinary = await readdir(dist, { recursive: true })
    assert(ordinary.includes('posts/sample.html'))
    assert(!ordinary.some(path => /^(?:__valaxy\/)?(?:preview|embed|playground)(?:[/.]|$)/.test(path)))
    build({ ssg: true, output: dist, enabled: true })
    await verify(dist, '__valaxy/preview', '/blog/')
    for (const file of ['sitemap.xml', 'posts/sample.html']) {
      const content = await readFile(join(dist, file), 'utf8')
      assert(!content.includes('__valaxy/preview'))
    }
    process.stdout.write('SPA, custom path, disabled rebuild, ordinary SSG and opt-in SSG passed.\n')
  }
  finally {
    await rm(temp, { recursive: true, force: true })
  }
}

checkBuilds()
