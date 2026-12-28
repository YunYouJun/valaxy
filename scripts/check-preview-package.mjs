import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

// No workspace aliases or sibling packages. Exercise the CLI and the same
// public imports used by an independent Web host against actual tarballs.
const repo = resolve(import.meta.dirname, '..')
const root = await mkdtemp(join(tmpdir(), 'valaxy-preview-release-'))
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))
const pnpm = (cwd, ...args) => execFileSync('pnpm', args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] })

try {
  const target = join(root, 'tarballs')
  await mkdir(target)
  const overrides = {}
  for (const pkg of ['@valaxyjs/utils', 'devtools', 'valaxy', 'valaxy-theme-yun', 'valaxy-theme-press', 'valaxy-addon-girls']) {
    const dir = join(repo, 'packages', pkg)
    const { name, version } = await readJson(join(dir, 'package.json'))
    pnpm(dir, 'pack', '--pack-destination', target)
    const archive = `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`
    overrides[name] = `file:${join(target, archive)}`
  }
  const dependencies = { ...overrides }
  for (const name of ['vue', 'vue-router', 'vite', '@vitejs/plugin-vue', 'typescript', '@types/node'])
    dependencies[name] = (await readJson(join(repo, 'node_modules', name, 'package.json'))).version
  const { packageManager } = await readJson(join(repo, 'package.json'))
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'preview-user', private: true, type: 'module', packageManager, dependencies }))
  const template = await readFile(join(repo, 'packages/create-valaxy/template-blog/pnpm-workspace.yaml'), 'utf8')
  await writeFile(join(root, 'pnpm-workspace.yaml'), `${template}\noverrides: ${JSON.stringify(overrides)}\n`)
  pnpm(root, 'install', '--prefer-offline')

  const installed = createRequire(join(root, 'package.json'))
  for (const id of ['valaxy/preview', 'valaxy/preview/node', 'valaxy/preview/protocol', 'valaxy/preview/host']) {
    const path = installed.resolve(id)
    assert(path.endsWith('.mjs') && existsSync(path.replace(/\.mjs$/, '.d.mts')), id)
  }
  for (const theme of ['yun', 'press'])
    assert(existsSync(installed.resolve(`valaxy-theme-${theme}/preview`)))
  assert(existsSync(installed.resolve('valaxy/preview/theme')))
  for (const path of ['build.ts', 'main.ts', 'index.html', 'examples/web', 'public'])
    await cp(join(repo, 'playground', path), join(root, 'playground', path), { recursive: true })

  // Workspace paths can mask missing package exports even when Vite builds successfully.
  const { compilerOptions } = await readJson(join(repo, 'packages/create-valaxy/template-blog/tsconfig.json'))
  compilerOptions.types.push('node')
  compilerOptions.lib.push('DOM.Iterable')
  // Plain tsc handles the TS entry points. The actual SFCs are compiled by Vite below.
  await writeFile(join(root, 'sfc-shim.d.ts'), 'declare module \'*.vue\' { const component: import(\'vue\').Component; export default component }')
  await writeFile(join(root, 'entries.ts'), [
    'export { createDraftRenderer } from \'valaxy/preview\'',
    'export type { PreviewDraft, PreviewManifest } from \'valaxy/preview/protocol\'',
    'export { default as yun } from \'valaxy-theme-yun/preview\'',
    'export { default as press } from \'valaxy-theme-press/preview\'',
  ].join('\n'))
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify({
    compilerOptions,
    files: ['sfc-shim.d.ts', 'entries.ts', 'playground/main.ts', 'playground/build.ts', 'playground/examples/web/main.ts'],
  }))
  execFileSync('pnpm', ['exec', 'tsc', '--noEmit'], { cwd: root, stdio: 'inherit' })

  for (const path of ['components', 'public', 'pages', 'site.config.ts', 'valaxy.config.ts', 'index.html'])
    await cp(join(repo, 'test/fixtures/yun-preview', path), join(root, path), { recursive: true })

  execFileSync('pnpm', ['exec', 'valaxy', 'build', '--ssg'], {
    cwd: root,
    env: { ...process.env, VALAXY_TEST_PREVIEW: '1' },
    stdio: 'inherit',
  })
  const manifest = await readJson(join(root, 'dist/__valaxy/preview/manifest.json'))
  assert.equal(manifest.base, '/blog/')
  assert.deepEqual(manifest.capabilities.components, ['TrailMarker'])

  execFileSync(process.execPath, ['--experimental-strip-types', 'playground/build.ts'], { cwd: root, stdio: 'inherit' })
  for (const path of ['index.html', '404.html', '_headers', 'examples/web/index.html', 'themes/yun/embed/index.html', 'themes/press/embed/index.html'])
    assert(existsSync(join(root, 'playground/dist', path)), path)
  console.log('Packed preview entry points, site build and both theme adapters passed.')
}
finally {
  await rm(root, { recursive: true, force: true })
}
