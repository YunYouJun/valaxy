---
title: CMS Integration
categories:
  - third
end: false
---

## Discover local content {#discovery}

Version 1 describes Markdown content. Treat TypeScript site and theme configuration as read-only. Clients handle saves, conflicts and publishing.

CMS clients, editors and AI assistants can run these read-only queries from the site root. Select one target per call. Check the returned `version` first. Version `1` clients should ignore unknown fields and stop automatic editing on unsupported versions.

```sh
pnpm exec valaxy inspect --capabilities --json
pnpm exec valaxy inspect --schema --json
pnpm exec valaxy inspect --collections --json
```

- `capabilities` lists site languages, publishing rules, recommended content formats and supported `inspect` and `check` operations. CLI support does not guarantee local prerequisites such as Git or Chromium are installed.
- `schema` is a JSON Schema (2020-12) for common frontmatter fields. All fields are optional. Preserve unknown fields and the Markdown body when editing. Run [`check --file`](/guide/commands#inspect-check) after saving to verify dates, routes and other site rules.
- `collections[].files` lists site-relative Markdown paths once each. Files in `pages/posts/` belong to `posts`, series directories become `collections/<directory>`, and the rest belong to `pages`. The `posts` and `pages` groups remain available when empty. Use `inspect --file` for preview routes, which may differ from source paths.

`check --file` reports type errors by field. Use strings for `lang` and `cover`, and unquoted booleans for `toc` and `comment`. Both `tags` and `categories` accept a string or a flat list of strings. Only `categories` also accepts paths as nested lists, such as `[[Web, Vue], Tools]`.

`title` accepts a string or a non-empty map of locales to strings, such as `{ en: Hello, zh-CN: 你好 }`. The `metadata.title` from `inspect --file` uses the site's default language and falls back to the first entry. Edit the original field to preserve other translations. See the [Codex editing example](/guide/work-with-ai#content-cli).

`--schema` skips site configuration. The other queries resolve local project configuration, so run them only in trusted projects. Discovery does not run content loaders or import series `index.ts` files. The inventory respects publishing path rules and router exclusions. It omits generated pages but may reveal paths to drafts, hidden and protected articles. Keep it private.

## Edit and preview in an independent CMS {#round-trip}

After the user authorizes and starts a site preview, YunZhan Desktop reads discovery data from the project's installed Valaxy. Node clients with a running site can reuse its resolved options to get the same v1 data as the three commands in one call.

```ts
import * as valaxy from 'valaxy'

if (typeof valaxy.discoverContent === 'function') {
  const { version, capabilities, schema, collections } = await valaxy.discoverContent(app.options)
}
```

YunZhan supplements the local form for listed articles with description, table of contents, comments and site languages. Explicit CMS settings take precedence. Local editing still works without preview or when older versions lack this API. The following mapping is a guide for other clients.

| Valaxy output | CMS use |
| --- | --- |
| `capabilities.format` and `capabilities.frontmatter` | Select the Markdown and YAML codecs. |
| The `posts` entry in `collections` | Set the collection root from `path`. Choose an entry from `files`, which already contains site-relative paths. |
| `schema` | Pass the inner schema object to the validator. Validate only the parsed frontmatter. |

For example, a string `"false"` in `draft` should produce a type error at `/draft` before saving. Change it to a boolean, edit the fields and body, and preview the draft. A content preview can show placeholders for Vue components.

1. Record the original file revision when opening the article. If `capabilities.revision` is `sha256`, hash the entire UTF-8 source including any BOM, original line endings, comments and body. The lowercase hex digest should match `revision` from `inspect --file`.
2. Have the CMS enforce the expected revision when saving. On conflict, keep the draft and reload the source. Valaxy does not lock or write CMS documents.
3. After saving, run `check --file <path> --vue --json`. Check `ok` and compare `page.revision` with the saved revision. Discard stale or unversioned results. Batch checks expose `pages[].revision`.
4. If `capabilities.check` includes `fix-dry-run`, use the [fix preview](/guide/markdown-vue#fix-props) to display `fixPlan.edits`. Recheck the entry revision after confirmation and discard stale plans. Run the check again after applying the reviewed edits.
5. Open `page.routes[].previewPath` on an authorized local server to verify the title, body and component interaction. Use [`--runtime`](/guide/markdown-vue#runtime) for initial mount diagnostics.

The revision covers only the entry file. [Check affected articles](/guide/markdown-includes#affected) separately after changing shared fragments or components. Public read-only MCP omits revisions.

## Content Loader <PressExperimentalBadge /> {#introduction}

The Content Loader API may change in future releases.

Valaxy supports fetching content from external CMS platforms via **Content Loaders**. Loaders run before Vite starts, writing remote content as `.md` files that integrate automatically into the routing and markdown pipeline.

This means:

- CMS content shares the same features as local `.md` files (routing, search, RSS, etc.)
- No theme or layout modifications needed
- Incremental caching ensures only changed content is rewritten

## How It Works

1. Content Loaders run **before** the Vite dev server or build starts
2. Each loader fetches content from an external CMS, returning `ContentItem[]`
3. Items are written as `.md` files to `.valaxy/content/pages/`
4. These files are automatically picked up by vue-router's file-based routing
5. Existing markdown processing, search indexing, and RSS generation work unchanged

## Defining a Content Loader

Use `defineContentLoader()` to create a Content Loader:

```ts [loaders/my-cms.ts]
import { defineContentLoader } from 'valaxy'

export default defineContentLoader({
  name: 'my-cms',
  async load(ctx) {
    // Fetch content from your CMS API
    const response = await fetch('https://api.my-cms.com/posts')
    const posts = await response.json()

    return posts.map(post => ({
      path: `posts/${post.slug}.md`,
      content: [
        '---',
        `title: ${post.title}`,
        `date: ${post.publishedAt}`,
        '---',
        '',
        post.body,
      ].join('\n'),
    }))
  },
  // Optional: poll every 30s in dev mode
  devPollInterval: 30000,
})
```

## Configuration

Register Content Loaders in `valaxy.config.ts`:

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'
import myCmsLoader from './loaders/my-cms'

export default defineValaxyConfig({
  loaders: [myCmsLoader],
})
```

### Using with Addons

Some Valaxy addons provide Content Loaders automatically. When using such addons, you don't need to configure `loaders` manually — the addon's `setup()` function injects the loader for you:

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'
import { addonFeishu } from 'valaxy-addon-feishu'

export default defineValaxyConfig({
  addons: [
    addonFeishu({
      appId: process.env.FEISHU_APP_ID,
      appSecret: process.env.FEISHU_APP_SECRET,
      spaceId: 'your-wiki-space-id',
    }),
  ],
})
```

## API Reference

### ContentItem

Represents a single piece of content fetched from an external source.

### ContentLoaderContext

The context object passed to every loader's `load()` function.

### ContentLoader

The full loader definition interface.

```ts
interface ContentItem {
  /** Route path relative to pages/, e.g. 'posts/my-post.md'. Must end with .md */
  path: string
  /** Full markdown content including YAML frontmatter block */
  content: string
  /** Optional digest for incremental caching (skip write if unchanged) */
  digest?: string
}

interface ContentLoaderContext {
  node: ValaxyNode
  /** .valaxy/content/ */
  cacheDir: string
  mode: 'dev' | 'build'
}

interface ContentLoader {
  name: string
  load: (ctx: ContentLoaderContext) => Promise<ContentItem[]> | ContentItem[]
  /** Polling interval (ms) for dev mode. undefined = no polling */
  devPollInterval?: number
  /** Per-item transform before writing to cache */
  transform?: (item: ContentItem) => ContentItem | Promise<ContentItem>
}
```

## Dev Mode Polling

Set `devPollInterval` (in milliseconds) to have a loader periodically re-fetch content during development. This is useful for near-real-time preview while editing CMS content.

```ts
defineContentLoader({
  name: 'my-cms',
  load: async (ctx) => { /* ... */ },
  devPollInterval: 60000, // Re-fetch every 60 seconds
})
```

::: tip
Polling only runs in dev mode. In build mode, content is fetched once.
:::

## Incremental Caching

Content Loaders use digest-based incremental caching:

- Each item's MD5 digest is recorded in a manifest file
- On subsequent loads, unchanged items are skipped
- Stale files (present in previous manifest but not current output) are automatically removed
- You can provide a custom `digest` on `ContentItem` (e.g. a CMS revision ID)

## Transform

Use `transform` to modify each content item before it is written to disk:

```ts
defineContentLoader({
  name: 'my-cms',
  async load(ctx) { /* ... */ },
  transform(item) {
    // Add a footer to every post
    return {
      ...item,
      content: `${item.content}\n\n---\n\nFetched from My CMS`,
    }
  },
})
```

## Hooks

Content Loaders provide two lifecycle hooks:

| Hook | Description |
| --- | --- |
| `content:before-load` <PressExperimentalBadge /> | Fired before all content loaders start fetching |
| `content:loaded` <PressExperimentalBadge /> | Fired after all content loaders have finished |

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  hooks: {
    'content:before-load': () => {
      console.log('Content loading started...')
    },
    'content:loaded': () => {
      console.log('Content loading finished!')
    },
  },
})
```

## Integration Addons

The following Valaxy addons integrate specific CMS platforms using Content Loaders:

- [valaxy-addon-feishu](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-addon-feishu) <PressExperimentalBadge /> — Fetch content from Feishu/Lark documents

## References

- [VitePress CMS Guide](https://vitepress.dev/guide/cms) — Similar feature in VitePress
- [GitHub Issue #294](https://github.com/YunYouJun/valaxy/issues/294) — Content Loader design discussion
