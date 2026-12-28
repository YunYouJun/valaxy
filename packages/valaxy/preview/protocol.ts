/** Data shared by the build, embed, Web editor and native host. No Node or DOM dependencies. */
export const previewProtocol = 1
export const previewDirectory = '__valaxy/preview'
export const maxSourceBytes = 1024 * 1024
export const maxMediaBytes = 4 * 1024 * 1024
export const maxManifestBytes = 32 * 1024
export const maxListItems = 128
export const maxItemLength = 512

export interface PreviewManifest {
  protocol: typeof previewProtocol
  buildId: string
  valaxyVersion: string
  theme: { name: string, version: string }
  site: { title: string, lang: string }
  base: string
  entries: { editor: './', embed: './embed/' }
  capabilities: {
    markdown: string[]
    components: string[]
    languages: string[]
    media: boolean
  }
}

export interface PreviewDraft {
  source: string
  /** The published article path, including the deployment base. */
  path?: string
  locale?: string
  appearance?: 'auto' | 'light' | 'dark'
  /** Published image path to an in-memory raster data URL. */
  media?: Record<string, string>
}

interface Envelope {
  protocol: typeof previewProtocol
  sessionId: string
}

export type PreviewRequest = Envelope & (
  | { type: 'hello' }
  | ({ type: 'render', revision: number } & PreviewDraft)
)

export type PreviewResponse = Envelope & (
  | { type: 'ready', manifest: PreviewManifest }
  | { type: 'rendered' | 'error', revision: number, diagnostics: string[] }
)

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
}

function text(value: unknown, size = 256): value is string {
  return typeof value === 'string' && value.length <= size
}

function list(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= maxListItems && value.every(item => text(item, maxItemLength))
}

/** Accept literal and URL-encoded Unicode, keeping the deployment base intact. */
export function previewPath(value: unknown): string | undefined {
  if (!text(value, 2048) || !value.startsWith('/') || /[?#\\\s]|^\/\//.test(value))
    return
  try {
    for (const part of value.split('/')) {
      const decoded = decodeURIComponent(part)
      if (decoded === '.' || decoded === '..' || /[/\\]/.test(decoded) || /\p{Cc}/u.test(decoded))
        return
    }
    return new URL(value, 'https://preview.invalid').pathname
  }
  catch {
    return undefined
  }
}

export function isPreviewManifest(value: unknown): value is PreviewManifest {
  if (!record(value) || value.protocol !== previewProtocol)
    return false
  const { buildId, valaxyVersion, theme, site, entries, capabilities, base } = value
  return text(buildId) && buildId.length > 0 && text(valaxyVersion)
    && typeof base === 'string' && base.endsWith('/') && previewPath(base) === base
    && record(theme) && text(theme.name) && text(theme.version)
    && record(site) && text(site.title, maxItemLength) && text(site.lang)
    && record(entries) && entries.editor === './' && entries.embed === './embed/'
    && record(capabilities) && list(capabilities.markdown) && list(capabilities.components)
    && list(capabilities.languages) && typeof capabilities.media === 'boolean'
}

export function isPreviewSession(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{16,96}$/.test(value)
}

export function isPreviewEnvelope(value: unknown): value is Record<string, unknown> & { sessionId: string } {
  return record(value) && isPreviewSession(value.sessionId)
}

export function isImageData(value: unknown): value is string {
  return text(value, maxMediaBytes) && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value)
    && (value.length - value.indexOf(',') - 1) % 4 === 0
}

function validMedia(media: unknown, base: string) {
  if (!record(media) || Object.keys(media).length > 32)
    return false
  let total = 0
  return Object.entries(media).every(([key, value]) => {
    if (!previewPath(key)?.startsWith(base) || !isImageData(value))
      return false
    total += value.length
    return total <= maxMediaBytes
  })
}

export function isPreviewRequest(value: unknown, base: string): value is PreviewRequest {
  if (!isPreviewEnvelope(value) || value.protocol !== previewProtocol)
    return false
  const keys = Object.keys(value)
  if (value.type === 'hello')
    return keys.length === 3

  const { source, path, appearance, revision, locale, media } = value
  return value.type === 'render' && typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0
    && keys.every(key => ['type', 'sessionId', 'protocol', 'revision', 'source', 'path', 'appearance', 'locale', 'media'].includes(key))
    && text(source, maxSourceBytes) && new TextEncoder().encode(source).length <= maxSourceBytes
    && (path === undefined || !!previewPath(path)?.startsWith(base))
    && (appearance === undefined || appearance === 'light' || appearance === 'dark' || appearance === 'auto')
    && (locale === undefined || (text(locale, 64) && /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(locale)))
    && (media === undefined || validMedia(media, base))
}

export function isPreviewResponse(value: unknown): value is PreviewResponse {
  if (!isPreviewEnvelope(value) || value.protocol !== previewProtocol)
    return false
  if (value.type === 'ready')
    return isPreviewManifest(value.manifest)
  return (value.type === 'rendered' || value.type === 'error')
    && typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision >= 0
    && list(value.diagnostics)
}

export const previewLanguages = ['javascript', 'typescript', 'json', 'html', 'css', 'python'] as const
