import type { PreviewDraft, PreviewManifest, PreviewRequest, PreviewResponse } from './protocol'
import { isPreviewManifest, isPreviewRequest, isPreviewResponse, maxManifestBytes, previewDirectory, previewProtocol } from './protocol'

export type { PreviewDraft, PreviewManifest, PreviewRequest, PreviewResponse } from './protocol'
export { isPreviewManifest, previewProtocol } from './protocol'

export function previewManifestUrl(site: string | URL) {
  const url = new URL(site)
  // Keep local HTTP exceptions in sync with the playground's CSP.
  const local = ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.hash || url.search)
    throw new Error('Use an HTTPS site URL or a localhost address without credentials, query or fragment.')
  if (!url.pathname.endsWith('/manifest.json'))
    url.pathname = `${url.pathname.replace(/\/$/, '')}/${previewDirectory}/manifest.json`
  return url
}

export async function discoverPreview(site: string | URL, signal?: AbortSignal) {
  const url = previewManifestUrl(site)
  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  })
  if (!response.ok || !response.body)
    throw new Error('Preview is not enabled on this site.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let json = ''
  let bytes = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done)
      break
    bytes += value.byteLength
    if (bytes > maxManifestBytes) {
      await reader.cancel()
      throw new Error('Preview manifest is too large.')
    }
    json += decoder.decode(value, { stream: true })
  }
  let manifest: unknown
  try {
    manifest = JSON.parse(json + decoder.decode())
  }
  catch {
    throw new Error('Preview is not enabled on this site.')
  }
  if (!isPreviewManifest(manifest))
    throw new Error('Incompatible preview manifest or protocol.')
  return { manifest, embed: new URL(manifest.entries.embed, url) }
}

interface HostOptions {
  embed: URL
  manifest?: PreviewManifest
  onLoading?: () => void
  onReady: (manifest: PreviewManifest) => void
  onResult: (response: Extract<PreviewResponse, { revision: number }>) => void
  onError: (message: string) => void
  timeout?: number
}

/** Own exactly one frame. The caller decides when this recipient may receive a draft. */
export function connectPreview(frame: HTMLIFrameElement, options: HostOptions) {
  const url = new URL(options.embed)
  // Apply the same origin policy even when the caller supplied an embed directly.
  previewManifestUrl(url)
  let sessionId = ''
  let revision = 0
  let awaitingResult = false
  let ready: PreviewManifest | undefined
  let timer: ReturnType<typeof setTimeout>
  let retry: ReturnType<typeof setInterval>
  let closed = false
  const post = (message: PreviewRequest) => frame.contentWindow?.postMessage(message, url.origin)

  function timeout() {
    clearTimeout(timer)
    timer = setTimeout(fail, options.timeout ?? 12000, 'Preview did not respond. Check the URL, allowed origins and framing policy.')
  }

  function fail(message: string) {
    dispose()
    options.onError(message)
  }

  function handshake() {
    ready = undefined
    revision = 0
    awaitingResult = false
    sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
    options.onLoading?.()
    timeout()
    const hello = () => post({ type: 'hello', protocol: previewProtocol, sessionId })
    clearInterval(retry)
    retry = setInterval(hello, 500)
    hello()
  }

  function receive(event: MessageEvent<unknown>) {
    if (closed || event.origin !== url.origin || event.source !== frame.contentWindow || !sessionId)
      return
    const reply = event.data
    if (!isPreviewResponse(reply) || reply.sessionId !== sessionId)
      return
    if (reply.type === 'ready') {
      if (ready)
        return
      if (options.manifest && (reply.manifest.buildId !== options.manifest.buildId || reply.manifest.base !== options.manifest.base))
        return fail('Preview build changed. Reload its manifest.')
      clearTimeout(timer)
      clearInterval(retry)
      ready = reply.manifest
      options.onReady(ready)
    }
    else if (!ready && reply.type === 'error' && reply.revision === 0) {
      fail('Incompatible preview protocol.')
    }
    else if (ready && awaitingResult && reply.revision === revision) {
      awaitingResult = false
      clearTimeout(timer)
      options.onResult(reply)
    }
  }

  function dispose() {
    if (closed)
      return
    closed = true
    ready = undefined
    clearTimeout(timer)
    clearInterval(retry)
    window.removeEventListener('message', receive)
    frame.removeEventListener('load', handshake)
    frame.removeAttribute('src')
  }

  window.addEventListener('message', receive)
  frame.addEventListener('load', handshake)
  frame.referrerPolicy = 'no-referrer'
  if (url.origin !== location.origin) {
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
    frame.setAttribute('credentialless', '')
  }
  timeout()
  frame.src = url.href

  return {
    dispose,
    render(draft: PreviewDraft) {
      if (!ready || closed)
        throw new Error('Wait for preview-ready before sending a draft.')
      const request: PreviewRequest = { ...draft, type: 'render', protocol: previewProtocol, sessionId, revision: ++revision }
      clearTimeout(timer)
      awaitingResult = false
      if (!isPreviewRequest(request, ready.base))
        throw new Error('Invalid draft, path, media or message size.')
      timeout()
      awaitingResult = true
      post(request)
      return revision
    },
  }
}
