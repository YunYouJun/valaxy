import { createPreviewRenderer } from 'valaxy/preview'

function list(value: unknown) {
  if (typeof value === 'string')
    return [value]
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/** Only display data crosses into the article shell. Never forward arbitrary props. */
export function createYunDraftRenderer(images: ReadonlySet<string>) {
  const render = createPreviewRenderer(images)
  return (source: string, article: URL) => {
    const { fields, diagnostics, ...page } = render(source, article)
    const { prose, type, color, date, aside } = fields
    const frontmatter = {
      prose: prose === 'technical' || prose === 'editorial' || prose === 'yun' ? prose : undefined,
      type: typeof type === 'string' ? type : undefined,
      color: typeof color === 'string' && /^(?:#[\da-f]{3,8}|[a-z]+)$/i.test(color) ? color : undefined,
      date: typeof date === 'string' ? date : undefined,
      aside: typeof aside === 'boolean' ? aside : undefined,
      categories: list(fields.categories),
      tags: list(fields.tags),
    } as const
    for (const key of Object.keys(fields)) {
      if (key !== 'title' && !Object.hasOwn(frontmatter, key))
        diagnostics.push(`Unsupported frontmatter: ${key}`)
    }
    return { ...page, frontmatter, diagnostics }
  }
}
