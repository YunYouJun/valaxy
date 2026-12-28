import { connectPreview, discoverPreview } from 'valaxy/preview/host'

// Replace this URL with a site base or an explicit preview manifest.
const site = new URL('../../themes/yun/manifest.json', location.href)
const input = document.querySelector('textarea')!
const frame = document.querySelector('iframe')!
const consent = document.querySelector('button')!
const status = document.querySelector('output')!

function fail(message: string) {
  frame.hidden = true
  status.textContent = message
}

async function start() {
  const controller = new AbortController()
  let host: ReturnType<typeof connectPreview> | undefined
  window.addEventListener('pagehide', () => {
    controller.abort()
    input.value = ''
    input.oninput = null
    consent.onclick = null
    host?.dispose()
  }, { once: true })
  const info = await discoverPreview(site, controller.signal)
  if (controller.signal.aborted)
    return
  host = connectPreview(frame, {
    ...info,
    onLoading() {
      input.oninput = null
      consent.onclick = null
      consent.hidden = frame.hidden = true
      status.textContent = 'Connecting…'
    },
    onReady(manifest) {
      function share() {
        consent.hidden = true
        const update = () => {
          try {
            host?.render({ source: input.value, path: `${manifest.base}posts/draft` })
          }
          catch {
            fail('Check the draft size and path.')
          }
        }
        input.oninput = update
        update()
      }
      if (info.embed.origin === location.origin)
        return share()
      status.textContent = 'This site will be able to read your draft and subsequent edits.'
      consent.textContent = `Share with ${info.embed.origin}`
      consent.hidden = false
      consent.onclick = share
    },
    onResult(reply) {
      frame.hidden = reply.type === 'error'
      status.textContent = reply.diagnostics.join(' ') || `Rendered revision ${reply.revision}`
    },
    onError: fail,
  })
}

window.addEventListener('pageshow', () => start().catch(error => fail(error.message)))
