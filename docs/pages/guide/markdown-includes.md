---
title: Split a Markdown article
description: Share chapters and interactive examples across Markdown articles and trace errors to nested fragments.
categories:
  - guide
end: false
---

A long article can keep one URL while its chapters, installation steps or examples live in separate files. Keep the title, date and other frontmatter in the entry article under `pages/`. Put reusable body content in `snippets/` at the site root so fragments do not get their own routes.

## Share an example between two articles

Place this directive on its own line in both articles. Leave a blank line above and below it.

```md
<!-- @include: @/snippets/article/interaction.md -->
```

`@/` starts at the site root. A fragment can include another fragment. Each `./` or `../` path starts in the directory of the file containing that directive. These are the two files used on this page.

```md [snippets/article/interaction.md]
<!-- @include: ./counter.md{2,4} -->
```

````md [snippets/article/counter.md]
<!-- Reuse just the demo below. -->
```demo
DemoCounter
```
````

Try the included example below. To use it on your site, first create the [DemoCounter component](/guide/markdown-vue#demo).

<!-- @include: @/snippets/article/interaction.md -->

`{2,4}` selects lines 2 through 4 of the original file, including both endpoints. Use `{2,}` to read from line 2 to the end or `{,4}` for the first four lines. Omit the range for a whole file. Give frequently edited sections their own file to avoid shifting line numbers.

Valaxy expands includes before rendering Markdown. Ordinary links and images still resolve from the entry article. For shared content, prefer site-root paths such as `![Diagram](/images/example.png)`. Fenced and inline code keep literal directives. Only include content suitable for publication with the article. Fragment frontmatter does not provide separate access controls.

## Trace dependencies and errors {#check}

Run these commands at the site root with your entry article’s path.

```sh
pnpm exec valaxy inspect --file pages/posts/guide.md --json
pnpm exec valaxy check --file pages/posts/guide.md --vue --json
```

`inspect` lists distinct paths in `dependencies`. The same list appears in `page.dependencies` from `check`. Here it contains `snippets/article/interaction.md` and `snippets/article/counter.md`. In development, editing a nested fragment refreshes the referring articles and updates their local search index when enabled.

If the component name is missing from the registry, `check` reports `demo-missing` with `file` set to `snippets/article/counter.md` and `line` set to 2, the opening fence. When `file` is absent, use the entry article. `--vue --fix` only writes to the entry article. After editing a shared fragment, recheck all articles that include it.

| Diagnostic | How to fix it |
| --- | --- |
| `include-missing` | Verify the file exists, is readable and resolves from the intended directory. |
| `include-invalid` | Supply a file path. |
| `include-range` | Use one-based, ascending line numbers within the file. |
| `include-cycle` | Follow the reported chain and remove the reference back to an ancestor. |
| `include-limit` | Reduce nesting or repetition. Each article allows 32 levels including the entry and 1,024 includes. |

The development server warns about include errors. Production builds and local `check` fail to prevent publishing an incomplete article.

## Find affected articles {#affected}

Before changing a shared fragment or component, locate its uses. Then check all matching articles after the edit. Run this example from the Valaxy repository’s `docs/` directory. In your own site, substitute paths relative to the site root.

```sh
pnpm exec valaxy inspect --affected snippets/article/counter.md --json
pnpm exec valaxy check --affected snippets/article/counter.md --vue --json
pnpm exec valaxy check --affected components/DemoCounter.vue --vue --json
```

The first command finds the English and Chinese versions of this guide. Each appears once in `pages`. The article’s `path` identifies the entry. Its `references` point to the declaration, here line 1 of `snippets/article/interaction.md` for both entries. The reference is still discoverable if you delete the counter fragment.

- Each reference gives a source `file`, a one-based `line` and a `kind` of `entry` (the article itself), `include`, `tag` or `demo`.
- `check` runs the full set of requested checks on each matching article. For each item in its `diagnostics`, use `diagnostic.file ?? page.path`. Batch checks cannot use `--fix`.
- Check top-level `ok` and `skipped` first. Unreadable or unparseable entries and check errors produce exit code 1. A complete scan with no matches returns an empty `pages` array.

Local scans cover Markdown entries under `pages/` after exclusions, including drafts, hidden and protected articles. Review paths and diagnostics before sharing results. Vue files must still be registered for auto-import. Discovery covers static tags and demos in expanded Markdown. It does not follow dynamic components or imports inside Vue files.
