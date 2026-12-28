// @vitest-environment jsdom
import type { PreviewManifest } from '../packages/valaxy/preview/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectPreview, discoverPreview } from '../packages/valaxy/preview/host'
import { previewProtocol } from '../packages/valaxy/preview/protocol'

const url = new URL('https://blog.test/sub/preview/embed/')
const manifest: PreviewManifest = {
  protocol: previewProtocol,
  buildId: 'test-1',
  valaxyVersion: '1.0',
  theme: { name: 'yun', version: '1.0' },
  site: { title: 'Test', lang: 'en' },
  base: '/sub/',
  entries: { editor: './', embed: './embed/' },
  capabilities: { markdown: [], components: [], languages: [], media: true },
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

function setup() {
  vi.useFakeTimers()
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const options = { embed: url, manifest, onReady: vi.fn(), onResult: vi.fn(), onError: vi.fn() }
  const connection = connectPreview(frame, options)
  const sent = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
  frame.dispatchEvent(new Event('load'))
  function reply(data: object, origin = url.origin, source = frame.contentWindow) {
    window.dispatchEvent(new MessageEvent('message', { source, origin, data }))
  }
  const hello = sent.mock.calls[0][0]
  const ready = { ...hello, type: 'ready', manifest }
  return { frame, options, connection, sent, ready, reply }
}

describe('preview host', () => {
  it('requires the selected frame, origin, session and a compatible build before sending data', () => {
    const { frame, connection, sent, options, ready, reply } = setup()
    const draft = { source: 'private' }
    expect(() => connection.render(draft)).toThrow('ready')
    reply(ready, 'https://other.test')
    reply(ready, url.origin, window)
    reply({ ...ready, sessionId: crypto.randomUUID() })
    reply({ ...ready, protocol: 0 })
    expect(options.onReady).not.toHaveBeenCalled()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ type: 'hello' }), url.origin)
    expect(JSON.stringify(sent.mock.calls)).not.toContain(draft.source)
    vi.advanceTimersByTime(500)
    expect(sent).toHaveBeenCalledTimes(2)
    expect(sent.mock.calls[0]).toEqual(sent.mock.calls[1])
    reply(ready)
    reply(ready)
    expect(options.onReady).toHaveBeenCalledExactlyOnceWith(manifest)
    expect(connection.render(draft)).toBe(1)
    expect(sent).toHaveBeenLastCalledWith(expect.objectContaining(draft), url.origin)
    frame.dispatchEvent(new Event('load'))
    reply(ready)
    expect(() => connection.render(draft)).toThrow('ready')
    const next = sent.mock.calls.at(-1)![0]
    expect(next.sessionId).not.toBe(ready.sessionId)
    reply({ ...ready, sessionId: next.sessionId, manifest: { ...manifest, buildId: 'changed' } })
    expect(options.onError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('build changed'))
    expect(frame.hasAttribute('src')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ignores old replies and disposes a timed-out session', () => {
    const { connection, options, ready, reply } = setup()
    reply(ready)
    const revision = connection.render({ source: 'a' })
    const result = { protocol: previewProtocol, sessionId: ready.sessionId, type: 'rendered', revision, diagnostics: [] }
    connection.render({ source: 'b' })
    reply(result)
    reply({ ...result, type: 'error' })
    expect(options.onResult).not.toHaveBeenCalled()
    reply({ ...result, revision: 2 })
    reply({ ...result, revision: 2, type: 'error' })
    expect(options.onResult).toHaveBeenCalledOnce()
    connection.render({ source: 'c' })
    vi.advanceTimersByTime(12000)
    expect(options.onError).toHaveBeenCalledOnce()
    reply({ ...result, revision: 3 })
    expect(options.onResult).toHaveBeenCalledOnce()
    expect(() => connection.render({ source: 'd' })).toThrow()
  })

  it('fetches a bounded manifest without cookies or redirects and pins its origin', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(manifest))
      .mockResolvedValueOnce(Response.json({ ...manifest, entries: { ...manifest.entries, embed: 'https://other.test/' } }))
      .mockResolvedValueOnce(new Response('x'.repeat(32769)))
    vi.stubGlobal('fetch', fetch)
    const info = await discoverPreview('https://blog.test/sub/')
    expect(info.embed.href).toBe('https://blog.test/sub/__valaxy/preview/embed/')
    expect(fetch).toHaveBeenCalledWith(new URL('https://blog.test/sub/__valaxy/preview/manifest.json'), expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    }))
    await expect(discoverPreview(url)).rejects.toThrow('Incompatible')
    await expect(discoverPreview(url)).rejects.toThrow('too large')
  })
})
