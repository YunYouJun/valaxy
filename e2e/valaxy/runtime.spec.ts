import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import process from 'node:process'
import { expect, test } from '@playwright/test'
import { createRuntimeChecker } from '../../packages/valaxy/node/content/runtime'

test('checks a mounted Vue app in isolated browser contexts and reports runtime failures', async () => {
  const vue = readFileSync(createRequire(import.meta.url).resolve('vue/dist/vue.global.prod.js'))
  const server = createServer((req, res) => {
    if (req.url === '/vue.js') {
      res.setHeader('Content-Type', 'application/javascript')
      return res.end(vue)
    }
    if (req.url === '/missing')
      res.statusCode = 404
    res.setHeader('Content-Type', 'text/html')
    res.end(`<div id="app"></div><script src="/vue.js"></script>
      <script>
        Vue.createApp({ template: '<p>Mounted</p>' }).mount('#app')
        if (localStorage.length) console.error('Shared state')
        localStorage.setItem('checked', 'true')
        if (location.pathname === '/broken') {
          console.warn('[Vue warn]: hydration mismatch\\n  at <Demo frontmatter=private>')
          console.error('Failed to render demo')
          console.error('Failed to render demo')
          setTimeout(() => { throw new Error('Mounted exception') }, 120)
        }
      </script>`)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Expected a TCP port.')
  const checker = createRuntimeChecker(process.cwd(), `http://127.0.0.1:${address.port}`)
  try {
    await expect(checker.check('//example.org/')).rejects.toThrow('local preview')
    const broken = await checker.check('/broken')
    expect(broken.diagnostics).toMatchObject([
      { code: 'runtime-vue-warning', severity: 'warning', message: '[Vue warn]: hydration mismatch' },
      { code: 'runtime-console', severity: 'error', message: 'Failed to render demo' },
      { code: 'runtime-exception', severity: 'error', message: 'Mounted exception' },
    ])
    expect(broken.diagnostics[1].source).toContain('/broken:')
    expect((await checker.check('/ok')).diagnostics).toEqual([])
    expect((await checker.check('/missing')).diagnostics).toContainEqual(expect.objectContaining({ code: 'runtime-http' }))
  }
  finally {
    await checker.close()
    server.close()
  }
})
