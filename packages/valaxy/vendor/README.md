# Build plugin snapshots

These MIT-licensed distribution snapshots keep Valaxy's component discovery
behavior while removing the vulnerable `fast-glob → micromatch → braces` chain
from published packages. `sources.json` records the original npm versions, source
repositories and SHA-256 hashes of every copied file. Each directory includes its
upstream license. Other runtime dependencies remain explicit in Valaxy's manifest.

Changes relative to the recorded distributions:

- `unplugin-vue-components@32.1.0`:
  - sort component paths by the configured glob priority when rebuilding the registry. This preserves core → theme → addon → user overrides after initial discovery and file additions/removals, independent of filesystem traversal order.
  - prioritize `componentNameMap` over `componentCustomMap` in declaration generation, prune overridden keys when scanning, honor `globsExclude` in dev/build watchers, use a string-, comment-, and brace-aware declaration parser in `parseDeclaration()` (preserving quoted URLs with `//` or `{}`, quoted keys with `:`, and same-line `;`-delimited entries), and allow pruning stale custom resolver declarations on both HMR updates and cold startup so explicit filesystem SFCs cleanly supersede resolver entries in `components.d.ts` and deleted targets do not leave dangling declarations.
  - expose `api.getComponentNameMap()`, `api.getOptions()`, `api.matchesComponentGlob()`, `api.getComponentUsageMap()`, `api.getComponentCustomMap()`, `api.removeCustomComponents()`, and `api.addDeclarationPruner()` for Valaxy's lazy component integration.
  The included utility chunk is unchanged.

`index.mjs`/`index.d.mts` adapters select the Vite entry and provide ESM types.
The upstream formatting is retained to keep these changes reviewable.
`test/build-plugins.test.ts` and `test/lazy-components.test.ts` cover root overrides,
hot updates, literal project paths, and compiled JSON/YAML locales. Full Yun/Press SSG
and packed-consumer tests verify the published artifacts. No audit exemptions or
consumer overrides are needed for the replacement scanners.

Why Valaxy did not wait for upstream (`unplugin/unplugin-vue-components#831` / Valaxy `#505`):
- Upstream `#831` remains open (`SuperchupuDev/tinyglobby#189` stalled on package-size concerns,
  and our minimal upstream PR `unplugin/unplugin-vue-components#922` is still unmerged).
- Pinning `unplugin-vue-components@28.0.0` is not viable because it brings back the vulnerable
  `fast-glob → micromatch → braces` chain and cannot support Valaxy's Vite 8 and lazy-component
  integrations.
- Instead, Valaxy maintains this vendored `32.1.0` snapshot with `dirs`/`globs` priority sorting
  in `Context.updateComponentNameMap()`, paired with explicit `roots`-ordered `componentsDirs`
  in `packages/valaxy/node/plugins/preset.ts`.

Remove this snapshot once upstream merges `#922` (or equivalent ordering/API support) and
passes these regressions.

The layout system was vendored from `vite-plugin-vue-layouts-next@3.2.0` until Valaxy
replaced it with its own `node/plugins/layouts.ts` and `client/utils/layouts.ts`,
which keep that plugin's options, layout-name normalization and runtime behavior.

`@intlify/unplugin-vue-i18n` was vendored at 11.2.5 until upstream 11.2.7 adopted
`tinyglobby` with absolute paths; Valaxy now depends on the npm release directly.

The Markdown adapter is bundled from `unplugin-vue-markdown` during Valaxy's
build. Its frontmatter plugin's `gray-matter` import resolves to
`@11ty/gray-matter` at build time, so published packages need no Node loader hook
or consumer override. The workspace override serves source development and tests.
