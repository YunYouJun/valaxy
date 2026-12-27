// @vitest-environment jsdom
import { createHighlighterCore } from 'shiki/core'
import { expect, it, vi } from 'vitest'
import { highlight } from '../packages/valaxy/preview/client/highlight'

vi.mock('shiki/core', { spy: true })

it('loads Shiki only for supported languages and retries a failed initialization', async () => {
  const init = vi.mocked(createHighlighterCore)
  const code = document.createElement('code')
  code.textContent = 'const n = 1'
  const pre = document.createElement('pre')
  pre.append(code)
  document.body.append(pre)
  expect(await highlight(code, 'text')).toBe(true)
  expect(await highlight(code, 'unknown')).toBe(false)
  expect(init).not.toHaveBeenCalled()
  init.mockRejectedValueOnce(new Error('Initialization failed'))
  await expect(highlight(code, 'ts')).rejects.toThrow('Initialization failed')
  expect(code.textContent).toBe('const n = 1')
  expect(await highlight(code, 'ts')).toBe(true)
  expect(pre.classList.contains('shiki')).toBe(true)
  expect(init).toHaveBeenCalledTimes(2)
  pre.remove()
})
