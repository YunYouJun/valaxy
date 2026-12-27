import type { PreviewDraft, PreviewManifest } from 'valaxy/preview/host'
import type { TemplateRef } from 'vue'
import { connectPreview, discoverPreview } from 'valaxy/preview/host'
import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'

export interface PreviewSite {
  label: string
  /** Built-in sites are relative, same-origin manifest URLs supplied by the host. */
  manifest: string
}

export function useEditor(iframe: TemplateRef<HTMLIFrameElement>, initial: string, site?: PreviewManifest, sites: PreviewSite[] = []) {
  const source = shallowRef(initial)
  const path = shallowRef('')
  const appearance = shallowRef<PreviewDraft['appearance']>('auto')
  const selected = shallowRef('')
  const recipient = shallowRef('')
  const manifest = shallowRef<PreviewManifest>()
  const status = shallowRef<'loading' | 'consent' | 'editing' | 'rendering' | 'error'>('loading')
  const diagnostics = shallowRef<string[]>([])
  const error = shallowRef('')
  const generation = shallowRef(0)
  let connection: ReturnType<typeof connectPreview> | undefined
  let discovery: AbortController | undefined
  let pending = 0
  let retry = () => {}

  function reset() {
    cancelAnimationFrame(pending)
    pending = 0
    discovery?.abort()
    connection?.dispose()
    connection = undefined
    generation.value++
    manifest.value = undefined
    error.value = ''
    diagnostics.value = []
    recipient.value = ''
    status.value = 'loading'
  }

  function fail(message: string) {
    status.value = 'error'
    error.value = message
    diagnostics.value = []
  }

  function render() {
    if (!manifest.value || status.value === 'consent' || !connection)
      return
    cancelAnimationFrame(pending)
    status.value = 'rendering'
    error.value = ''
    pending = requestAnimationFrame(() => {
      pending = 0
      if (!connection || !manifest.value || status.value !== 'rendering')
        return
      try {
        connection.render({ source: source.value, path: path.value, appearance: appearance.value })
      }
      catch {
        fail('Check the document size and publish path.')
      }
    })
  }

  async function select(label: string, address?: string) {
    reset()
    const current = generation.value
    retry = () => select(label, address)
    selected.value = label
    const controller = new AbortController()
    discovery = controller
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      await nextTick()
      const info = site
        ? { manifest: site, embed: new URL(site.entries.embed, location.href) }
        : await discoverPreview(new URL(address!, location.href), controller.signal)
      if (current !== generation.value || !iframe.value)
        return
      const { embed } = info
      const needsApproval = label === 'custom' || embed.origin !== location.origin
      path.value = `${info.manifest.base}posts/draft`
      recipient.value = embed.origin
      connection = connectPreview(iframe.value, {
        ...info,
        onLoading() {
          cancelAnimationFrame(pending)
          pending = 0
          manifest.value = undefined
          status.value = 'loading'
          diagnostics.value = []
        },
        onReady(data) {
          manifest.value = data
          if (needsApproval)
            status.value = 'consent'
          else
            render()
        },
        onResult(reply) {
          // A newer edit may be waiting for the next animation frame.
          if (pending)
            return
          if (reply.type === 'error')
            return fail(reply.diagnostics.join(' '))
          diagnostics.value = reply.diagnostics
          status.value = 'editing'
        },
        onError(message) {
          manifest.value = undefined
          fail(message)
        },
      })
    }
    catch (cause) {
      if (current === generation.value)
        fail(cause instanceof Error ? cause.message : 'The site did not respond.')
    }
    finally {
      clearTimeout(timer)
    }
  }

  function approve() {
    if (status.value === 'consent') {
      status.value = 'rendering'
      render()
    }
  }

  function start() {
    if (site)
      select(site.theme.name)
    else if (sites[0])
      select(sites[0].label, sites[0].manifest)
  }

  function clearSession() {
    reset()
    source.value = ''
    path.value = ''
  }

  function restore(event: PageTransitionEvent) {
    if (event.persisted)
      start()
  }

  onMounted(() => {
    start()
    window.addEventListener('pagehide', clearSession)
    window.addEventListener('pageshow', restore)
  })
  onBeforeUnmount(() => {
    reset()
    window.removeEventListener('pagehide', clearSession)
    window.removeEventListener('pageshow', restore)
  })
  watch([source, path, appearance], render)
  return { source, path, appearance, selected, recipient, manifest, status, diagnostics, error, generation, select, approve, start, retry: () => retry() }
}
