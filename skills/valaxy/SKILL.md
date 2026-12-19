---
name: valaxy
description: >
  Valaxy static blog framework built with Vue 3, Vite, and pnpm workspaces. Use when working with
  Valaxy projects: (1) creating or configuring Valaxy blog sites (site.config.ts, valaxy.config.ts),
  (2) writing blog posts with frontmatter, (3) developing Valaxy themes (valaxy-theme-*),
  (4) developing Valaxy addons (valaxy-addon-*), (5) customizing components/layouts/styles,
  (6) working with the Valaxy monorepo core framework, (7) debugging Valaxy builds or dev server,
  (8) deploying Valaxy sites. Triggers on: valaxy.config.ts, site.config.ts, theme.config.ts,
  defineValaxyConfig, defineSiteConfig, defineThemeConfig, defineTheme, defineAddon, valaxy-theme-*,
  valaxy-addon-*, pages/posts/, ValaxyMain, useSiteConfig, useFrontmatter, #valaxy/config.
---

# Valaxy

Next-generation static blog framework: Vue 3 + Vite + UnoCSS + file-based routing + markdown-it.

## Quick Reference

```bash
pnpm create valaxy          # scaffold new site
pnpm i                      # MUST use pnpm
pnpm dev                    # dev server at localhost:4859
pnpm build                  # SSG build to dist/
```

**Two config files:**
- `site.config.ts` — site metadata (title, author, social, search, comments) via `defineSiteConfig()`
- `valaxy.config.ts` — framework config (theme, addons, markdown, vite) via `defineValaxyConfig<ThemeConfig>()`
- Optional `theme.config.ts` — theme-specific via `defineThemeConfig()`

**Posts** go in `pages/posts/*.md`. Frontmatter controls title, date, tags, categories, cover, draft, encryption, layout, etc.

## Key Patterns

### Config Merging

Config sources merge via `defu` (user wins): Default → Theme → Addons → User.

### File Resolution (Roots System)

```txt
roots = [clientRoot, themeRoot, ...addonRoots, userRoot]
```

User components/layouts/styles override theme which overrides core — by filename matching.

### Editing an existing article

Run these commands from a trusted site root with `pnpm exec valaxy`. If discovery is unavailable, inspect the source and local conventions directly.

1. Read `inspect --capabilities --json`. Use the advertised `inspect` and `check` operations. Check `version: 1` on each discovery response before automating edits.
2. Match the requested article in `inspect --collections --json` using `collections[].files`. Resolve ambiguous matches before writing. Read the actual Markdown and consult `inspect --schema --json` for the target field.
3. Patch only the requested text. Preserve unknown keys, comments, other translations and the body. For localized titles, use the site's language codes. Never rebuild frontmatter from the resolved metadata.
4. Run `check --file <path> --vue --json`, then `inspect --file <path> --json`. Verify `ok`, the resolved metadata and `routes[].previewPath`. Review the diff before reporting success.

### Routing

File-based via `vue-router/vite`. Files in `pages/` become routes. Layout auto-assigned:
- `pages/posts/**` → `post` layout
- `pages/tags/**` → `tags` layout
- `pages/categories/**` → `categories` layout

Override with `layout: xxx` in frontmatter.

### Collections

Define in `pages/collections/{name}/index.ts` using `defineCollection()`:

```ts
import { defineCollection } from 'valaxy'

export default defineCollection({
  key: 'hamster',
  title: 'Hamster Stories',
  items: [
    { title: 'Chapter 1', key: '1' },
  ],
})
```

### i18n

- Single-page CSS i18n (`features.cssI18n` in `valaxy.config.ts`, default `true` in v1.x, planned `false` in v2.0): `::: zh-CN` / `::: en` containers in markdown
- File-based: `locales/*.yml`
- Frontmatter: `title: { en: 'Title', 'zh-CN': '标题' }`
- Tags: `$locale:tag.notes` syntax

### Custom Styles

Create `styles/index.ts` (or `.scss`/`.css`) — auto-loaded. Override CSS vars for theming.

### Custom Components

Place `.vue` files in `components/` — auto-registered, overrides theme/core components by name.

### Split articles

Keep the entry and frontmatter in `pages/`. Use `<!-- @include: @/snippets/intro.md -->` for reusable body content. Nested relative paths resolve from the declaring fragment. Read `dependencies` with `valaxy inspect --file pages/posts/guide.md --json` using the actual entry path. For diagnostics use `file` when present, otherwise the entry path. Locate references with `valaxy inspect --affected snippets/intro.md --json`. After editing a fragment or registered Vue component, run `valaxy check --affected <site-relative-path> --vue --json`. Check `ok`, `skipped` and each page’s diagnostics. Batch checks are read-only and may include private paths.

Before committing, run `pnpm exec valaxy check --changed --vue --json` from the site root. Use `--base <commit>` for committed changes. Review `fallback`, `skipped` and `pages[].diagnostics`. For `vue-unknown-event` or `vue-unknown-slot`, compare `event` or `slot` with `inspect --component <name> --json` and check forwarding before editing.

Review all proposed edits with `pnpm exec valaxy check --changed --fix-dry-run --json`. Read each page’s `fixPlan.edits` and `manualDiagnostics`. Apply reviewed changes one entry at a time with `--file <path> --vue --fix`. For a trusted running local site with Playwright and Chromium installed, rerun checks with `--runtime http://localhost:4859` using the actual origin. Review `runtimeUrls` and browser diagnostics. Test clicks and lazy content separately.

### Interactive articles

Check the installed version with `pnpm exec valaxy inspect --help`. When `--components` is available, run `pnpm exec valaxy inspect --components --json` in the site root. Pass the registered `name` to `pnpm exec valaxy inspect --component ValaxyCover --json` when available. Use `props`, `events` and `slots` to check the API. When supported, add `--examples` to the single component query for Markdown examples. Check each snippet in context at its `path` and `line` before reusing bindings. Inspect the file at `from` for unresolved types or runtime behavior. On older sites, inspect the component directories and use a Vue tag directly.

Use `<DemoCounter />` for ordinary embedding. When the author wants to publish the full source alongside a resettable preview, use a `demo` fence with one auto-imported Vue file component. Put any required props or slots in a wrapper.

```demo
DemoCounter
```

Run `pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json` with the actual post path if supported. For `vue-prop-type`, compare `actual` with `expected`. Review each `fix` before adding `--fix` to apply literal bindings. Check the remaining diagnostics. Fix `demo-invalid` by removing tags, paths and props. For `demo-missing`, verify spelling, file type and auto-import exclusions. Recheck the article and test the interactive preview, reset and source display in a browser.

## Monorepo Development

When working on the Valaxy core framework itself:

```bash
pnpm i                     # install all workspace deps
pnpm run build             # build core: utils → valaxy → devtools
pnpm dev:lib               # watch core packages
pnpm demo                  # run demo site
pnpm docs:dev              # run docs site
pnpm test                  # unit tests (vitest)
pnpm e2e                   # E2E tests (playwright)
pnpm lint                  # eslint
pnpm typecheck             # type check
```

### Repository URL Normalization

When displaying repository URLs from package.json, import and use `normalizeRepositoryUrl()` from `@valaxyjs/utils` to remove the `git+` prefix.

## References

- **Generate or redesign a theme from a brief**: use the dedicated `valaxy-theme` skill from this repository (`pnpm dlx skills add YunYouJun/valaxy --skill valaxy-theme`). It covers a runnable theme/demo, UI-library integration and verification.

- **Framework architecture, virtual modules, composables, components**: Read [references/architecture.md](references/architecture.md)
- **Theme/addon development, post frontmatter, addon gallery**: Read [references/theme-addon-dev.md](references/theme-addon-dev.md)
