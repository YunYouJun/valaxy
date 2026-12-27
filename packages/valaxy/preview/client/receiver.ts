import type { PreviewDraft, PreviewManifest, PreviewResponse } from 'valaxy/preview/protocol'
import { isPreviewEnvelope, isPreviewRequest, maxItemLength, maxListItems, previewProtocol } from 'valaxy/preview/protocol'

export interface PreviewTarget {
  clear: () => void
  render: (draft: PreviewDraft) => Promise<string[]>
}

/** One receiver per document. Both transports call this only after checking the sender. */
export function createPreviewReceiver(manifest: PreviewManifest, target: PreviewTarget) {
  let session = ''
  let sender = ''
  let latest = 0
  let generation = 0

  return async (message: unknown, origin = ''): Promise<PreviewResponse | undefined> => {
    if (!isPreviewEnvelope(message))
      return
    const { sessionId } = message
    if (session === sessionId && origin !== sender)
      return
    const envelope = { protocol: previewProtocol, sessionId } as const
    if (message.type === 'hello') {
      if (session === sessionId && isPreviewRequest(message, manifest.base))
        return { ...envelope, type: 'ready', manifest }

      generation++
      target.clear()
      session = ''
      latest = 0
      if (!isPreviewRequest(message, manifest.base))
        return { ...envelope, type: 'error', revision: 0, diagnostics: ['Incompatible preview protocol'] }
      session = sessionId
      sender = origin
      return { ...envelope, type: 'ready', manifest }
    }

    const { revision } = message
    if (session !== sessionId || message.type !== 'render' || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= latest)
      return
    latest = revision
    const token = ++generation
    const error = (diagnostic: string): PreviewResponse => {
      target.clear()
      return { ...envelope, type: 'error', revision, diagnostics: [diagnostic] }
    }
    if (!isPreviewRequest(message, manifest.base) || message.type !== 'render')
      return error('Invalid draft, path, media or message size')
    try {
      const diagnostics = await target.render(message)
      if (token === generation)
        return { ...envelope, type: 'rendered', revision, diagnostics: diagnostics.slice(0, maxListItems).map(item => item.slice(0, maxItemLength)) }
    }
    catch {
      if (token === generation)
        return error('Unable to render this revision')
    }
  }
}
