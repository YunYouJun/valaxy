export interface ContentDiagnostic {
  code: string
  severity: 'error' | 'warning'
  message: string
  hint: string
  /** Declaring source when a diagnostic points into a fragment. */
  file?: string
  /** Browser console source with one-based line and column, when available. */
  source?: string
  line?: number
  /** One-based UTF-16 column in the original Markdown. */
  column?: number
  component?: string
  event?: string
  slot?: string
  prop?: string
  expected?: string
  actual?: string | number | boolean | null
  fix?: ContentEdit
}

export interface ContentEdit {
  /** Half-open UTF-16 range in the original file, including frontmatter. */
  start: number
  end: number
  original: string
  replacement: string
}

export interface ContentPageInfo {
  path: string
  /** Local SHA-256 hex of the UTF-8 entry, before parsing or expanding includes. */
  revision?: string
  /** Direct and transitive Markdown include paths relative to the site root. */
  dependencies?: string[]
  /** Routes after configured build-time hooks; runtime router changes are excluded. */
  routes: { path: string, aliases: string[], previewPath: string, layout: string | false }[]
  /** Only public article metadata, never raw configuration or frontmatter. */
  metadata: Record<string, string | string[] | boolean>
  draft: boolean
  hidden: boolean
  includedInProductionRoutes: boolean
}

export interface ContentCheckResult {
  path: string
  ok: boolean
  page?: ContentPageInfo
  diagnostics: ContentDiagnostic[]
  /** At most 100 diagnostics are returned; this counts all detected diagnostics. */
  totalDiagnostics: number
  /** Edits applied before the final check, when requested. */
  fixed?: number
  fixPlan?: {
    path: string
    edits: (ContentEdit & Pick<ContentDiagnostic, 'code' | 'line' | 'column' | 'component' | 'prop'>)[]
    manualDiagnostics: number
  }
  runtimeUrls?: string[]
}

export interface ContentServiceOptions {
  /** Opt in to local Vue component analysis. Disabled for public-only callers. */
  checkVue?: boolean
  previewFixes?: boolean
  runtime?: string
  /** Apply the MCP visibility policy. CLI/API callers can inspect their own private files. */
  publicOnly?: boolean
  includeDrafts?: boolean
  /** Resolved Vite base, when called from a running development server. */
  base?: string
  /** Resolved Vite public directory; false disables public assets. */
  publicDir?: string | false
}

export interface AffectedReference {
  target?: string
  kind: 'entry' | 'include' | 'tag' | 'demo'
  file: string
  line: number
}

export interface AffectedPage {
  path: string
  revision?: string
  references: AffectedReference[]
}

export interface BatchResult {
  ok: boolean
  skipped: string[]
  pages: (AffectedPage & Partial<Pick<ContentCheckResult, 'ok' | 'diagnostics' | 'totalDiagnostics' | 'fixPlan' | 'runtimeUrls'>>)[]
}

export interface AffectedResult extends BatchResult {
  affected: string
}

export interface ChangedResult extends BatchResult {
  changed: string[]
  /** Deleted Vue files that require scanning every entry. */
  fallback: string[]
}
