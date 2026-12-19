import type { ContentDiagnostic } from './types'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { open, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'pathe'

export function planContentFixes(raw: string, diagnostics: ContentDiagnostic[]) {
  const edits = diagnostics.flatMap(d => d.fix ? [{ ...d.fix, code: d.code, line: d.line, column: d.column, component: d.component, prop: d.prop }] : []).sort((a, b) => a.start - b.start)
  let cursor = 0
  const parts: string[] = []
  for (const { start, end, original, replacement } of edits) {
    if (start < cursor || end <= start || end > raw.length || raw.slice(start, end) !== original)
      throw new Error('Invalid or overlapping edits. Run the check again.')
    parts.push(raw.slice(cursor, start), replacement)
    cursor = end
  }
  parts.push(raw.slice(cursor))
  const next = parts.join('')
  if (Buffer.byteLength(next) > 1024 * 1024)
    throw new Error('Fixed article would exceed the 1 MiB check limit.')

  return { edits, next }
}

export async function applyContentFixes(file: string, raw: string, diagnostics: ContentDiagnostic[]) {
  const { edits, next } = planContentFixes(raw, diagnostics)
  if (!edits.length)
    return 0

  // Stage beside the validated real path so a failed write leaves the article intact.
  const temp = join(dirname(file), `.valaxy-${randomUUID()}.tmp`)
  const { mode } = await stat(file)
  const handle = await open(temp, 'wx', mode)
  try {
    try {
      await handle.writeFile(next)
    }
    finally {
      await handle.close()
    }
    if (!(await readFile(file)).equals(Buffer.from(raw)))
      throw new Error('Article changed during the check. Review it and retry.')
    await rename(temp, file)
  }
  finally {
    await rm(temp, { force: true })
  }
  return edits.length
}
