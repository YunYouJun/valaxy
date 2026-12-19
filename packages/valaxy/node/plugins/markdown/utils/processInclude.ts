import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'pathe'
import { createMarkdownEngine } from '../renderer'

const markdown = createMarkdownEngine({ html: true })

interface Origin {
  file: string
  line: number
}

interface IncludeError extends Origin {
  code: 'include-missing' | 'include-cycle' | 'include-range' | 'include-limit' | 'include-invalid'
  message: string
  hint: string
}

// Only expand Markdown comments. In particular, a guide explaining @include
// must not read the paths in its fenced examples or inline code.
function literalLines(source: string) {
  const ignored = new Set<number>()
  for (const token of markdown.parse(source, {})) {
    if (!token.map)
      continue
    if (token.type === 'fence' || token.type === 'code_block'
      || token.children?.some(child => child.type === 'code_inline' && child.content.includes('@include:'))) {
      for (let line = token.map[0]; line < token.map[1]; line++)
        ignored.add(line)
    }
  }
  return ignored
}

function identity(file: string) {
  try {
    return realpathSync.native(file)
  }
  catch {
    return resolve(file)
  }
}

/** Expand relative to each declaring file. Origins refer to physical source lines, before slicing. */
export function resolveMarkdownIncludes(root: string, source: string, file: string, offset = 0, onInclude?: (target: string, origin: Origin) => void) {
  const dependencies = new Set<string>()
  const errors: IncludeError[] = []
  const origins: Origin[] = []
  if (!source.includes('@include:'))
    return { code: source, dependencies, errors, origins }

  const stack = new Map<string, string>()
  let count = 0
  function expand(text: string, current: string, first: number): string {
    const key = identity(current)
    const path = relative(root, current)
    stack.set(key, path)
    const ignored = text.includes('@include:') ? literalLines(text) : undefined
    const result = text.split(/\r?\n/).map((line, index) => {
      const origin = { file: path, line: first + index }
      const before = origins.length
      if (!ignored || ignored.has(index) || !line.includes('@include:')) {
        origins.push(origin)
        return line
      }
      const expanded = line.replace(/<!--\s*@include:([^\n]*?)-->/g, (comment, raw: string) => {
        function fail(code: IncludeError['code'], message: string, hint: string) {
          errors.push({ ...origin, code, message, hint })
          return comment
        }
        const spec = raw.trim()
        const range = spec.match(/\{(\d*),(\d*)\}$/)
        const request = range ? spec.slice(0, -range[0].length).trim() : spec
        if (!request)
          return fail('include-invalid', 'Missing include path.', 'Specify a file relative to this file or use @/ from the site root.')
        if ((!range && /[{}]/.test(spec)) || (range && !range[1] && !range[2]))
          return fail('include-range', `Invalid line selection in ${spec}.`, 'Use {start,end}, {start,} or {,end} with one-based line numbers.')
        const target = request.startsWith('@')
          ? join(root, request.slice(1))
          : join(dirname(current), request)
        onInclude?.(target, origin)
        if (++count > 1024 || stack.size >= 32)
          return fail('include-limit', 'Too many nested or repeated includes.', 'Reduce nesting or split this article.')
        if (stack.has(identity(target)))
          return fail('include-cycle', `Circular include: ${[...stack.values(), relative(root, target)].join(' -> ')}`, 'Remove the reference that closes the cycle.')
        dependencies.add(target)
        let included: string
        try {
          included = readFileSync(target, 'utf8')
        }
        catch {
          return fail('include-missing', `Cannot read ${relative(root, target)}.`, 'Check the path relative to the declaring file and verify the file is readable.')
        }
        const start = range?.[1] ? Number(range[1]) : 1
        if (range) {
          const lines = included.split(/\r?\n/)
          const end = range[2] ? Number(range[2]) : lines.length
          if (start < 1 || end < start || end > lines.length)
            return fail('include-range', `Invalid line selection in ${spec}.`, `Select lines from 1 to ${lines.length}, inclusive.`)
          included = lines.slice(start - 1, end).join('\n')
        }
        // Inline substitutions share their first output line with any preceding substitution.
        if (origins.length > before)
          origins.pop()
        return expand(included, target, start)
      })
      if (origins.length === before)
        origins.push(origin)
      return expanded
    }).join('\n')
    stack.delete(key)
    return result
  }

  const code = expand(source, file, offset + 1)
  return { code, dependencies, errors, origins }
}
