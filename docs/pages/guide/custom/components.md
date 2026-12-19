---
title: Custom Components
categories:
  - custom
end: false
---

## Automatic Component Registration

Valaxy includes a built-in Vue 3 component auto-import plugin (`valaxy:components`), compatible with [`unplugin-vue-components`](https://github.com/unplugin/unplugin-vue-components) options and resolvers.

Save `DemoCounter.vue` in your site's `components/` directory and use `<DemoCounter />` in Markdown. To include the source and a reset button, use an [interactive example](/guide/markdown-vue#demo).

### Find a component's source {#component-source}

By default, site components take precedence over addons, followed by the theme and Valaxy core. Run this command at the site root to see which file wins for each name.

```sh
pnpm exec valaxy inspect --components --json
```

Look up the component by `name` and open the file in `from`. The path is relative to the site root and can point to a dependency outside it. The list covers scanned files. Page-local imports and components supplied only by dynamic resolvers have no separate entries.

### Inspect a component API {#component-api}

Pass a registered `name` from the inventory to `--component`. Try the built-in cover component.

```sh
pnpm exec valaxy inspect --component ValaxyCover --json
```

Each entry in `props` gives the name, type, required flag and any available description and default. Defaults are source strings, such as `"page"` for `context`. The `events` array includes names and parameter signatures. The `slots` array includes names and scoped slot types. On a Yun site, inspect `YunDropdownMenu` to see the `select` event and `item` slot.

The CLI loads site configuration and statically analyzes one `.vue` file using the site's `tsconfig.json` when present. Runtime additions and unresolved types may be missing. Check the file at `from` if the result is incomplete.

### Find examples in articles {#component-examples}

Add `--examples` to a single component query to see how articles pass props and use slots. Here is a command for the starter blog and an excerpt from its response.

```sh
pnpm exec valaxy inspect --component HelloValaxyCover --examples --json
```

```json
{
  "examples": [
    {
      "path": "pages/posts/hello-valaxy.md",
      "line": 24,
      "kind": "tag",
      "source": "<HelloValaxyCover subtitle=\"The same component, inside your story.\" />"
    }
  ]
}
```

`path` is relative to the site root. The one-based `line` counts frontmatter. For `kind: "tag"`, `source` includes the tag and its slot content. For `kind: "demo"`, it contains the demo fence. Results follow file path and source order, with up to five distinct snippets of at most 600 UTF-16 code units each. An empty result is `examples: []`.

The CLI scans Markdown files up to 1 MiB under `pages/`. It skips drafts, hidden pages, protected articles, pages with partial encryption markers, `search: false` pages and ordinary code examples. It does not expand includes, run content loaders or apply route hooks. Check the original article for variables a snippet may reference. Omit `--examples` to skip the scan.

### Disable Default Registration

You can place components in folders **other than** `components` or in the `components/.exclude` folder.

You can also customize the exclusion rules.

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  /**
   * Built-in `valaxy:components` options (compatible with `unplugin-vue-components` configuration)
   * `/[\\/]node_modules[\\/]/, ` Don't exclude components under node_modules/valaxy/client/components
   */
  components: {
    exclude: [/[\\/]\.git[\\/]/, /[\\/]\.exclude[\\/]/],
  },
})
```

### Custom Resolvers & Per-File Opt-Out

You can configure `components.resolvers` in `valaxy.config.ts` with third-party UI library resolvers or custom resolver functions/objects without installing `unplugin-vue-components` separately. Types such as `ComponentsOptions` and `ComponentResolver` can be imported directly from `'valaxy'` (or `'valaxy/node'`):

```ts [valaxy.config.ts]
import type { ComponentResolver } from 'valaxy'
import { defineValaxyConfig } from 'valaxy'

const customResolver: ComponentResolver = (name) => {
  if (name.startsWith('MyUi'))
    return { name, from: 'my-ui-lib' }
}

export default defineValaxyConfig({
  components: {
    resolvers: [customResolver],
  },
})
```

To skip auto-import transformation for a specific Vue SFC or Markdown file, include `/* valaxy-components disabled */` (or the legacy `/* unplugin-vue-components disabled */`) inside the file's `<script>` block.

### Custom Override Theme Component

Based on this, you can easily customize the theme anywhere!

For example, custom footer:

> Refer to [demo/yun/components/YunFooter.vue | GitHub](https://github.com/YunYouJun/valaxy/blob/main/demo/yun/components/YunFooter.vue)

In the `components` directory of the blog folder, create a new `YunFooter.vue` to overwrite the footer file of your theme.

You can replace the footer directly:

```vue
<template>
  <div>Footer content</div>
</template>
```

You can also inherit and extend the previous footer:

```vue
<script lang="ts" setup>
import YunFooter from 'valaxy-theme-yun/components/YunFooter.vue'
</script>

<template>
  <YunFooter>
    Customize footer content
  </YunFooter>
</template>
```

### More Examples

### Browser Template Compilation

Valaxy uses Vue's runtime-only build by default. HTML excerpts (`excerpt_type: html`)
and decrypted content load the template compiler when they are rendered. Pages
without dynamic templates do not download it. Server-rendered excerpts remain
visible while the compiler loads during hydration.

Use `ValaxyDynamicComponent` to render a template string with this behavior:

```vue
<template>
  <ValaxyDynamicComponent :template-str="html" :data="{ frontmatter }" />
</template>
```

The `rendered` event fires after the compiled component mounts, for work that
depends on its DOM. As with Vue templates generally, only compile trusted content
authored for your site.

If your own components use Vue's `template` option or call `compile()` from `vue`
directly, enable the eager compiler for compatibility:

```ts [valaxy.config.ts]
export default defineValaxyConfig({
  vue: {
    // 'lazy' (default): built-in dynamic templates load the compiler on demand.
    // true: include the compiler in the initial bundle.
    // false: disable browser compilation, including dynamic excerpts/decryption.
    browserTemplateCompilation: true,
  },
})
```

### Lazy Components

Any auto-registered `.vue` component can be used with a `Lazy` prefix (for example, `<MyChart />` -> `<LazyMyChart />`). Valaxy generates an on-demand wrapper that splits the target component into its own chunk and defers loading until it approaches the viewport (or is activated manually). If you define an explicit `LazyMyChart.vue` component file, your explicit component takes precedence over the generated wrapper.

All standard props, attributes, and non-placeholder slots are forwarded to the resolved component. The wrapper also accepts optional `lazy-*` props:

- `lazy-min-height`: Minimum CSS height reserved before the component loads to avoid layout shift.
- `lazy-root-margin`: `IntersectionObserver` root margin (default `'600px 0px'`).
- `lazy-eager`: Load immediately on mount instead of waiting for viewport intersection.
- `lazy-label`: Accessible label displayed in the cold placeholder.
- `lazy-inline`: Render an inline `<span>` placeholder/trigger instead of a block card.

You can provide a custom `#placeholder` slot receiving `{ activate, status }`:

```vue
<template>
  <LazyMyChart lazy-min-height="240px" lazy-label="Traffic Chart" :data="chartData">
    <template #placeholder="{ activate, status }">
      <p>Interactive chart ({{ status }})</p>
      <button type="button" @click="activate">
        Load now
      </button>
    </template>
  </LazyMyChart>
</template>
```

#### SSR and Print Behavior

- **SSR / SSG**: Before hydration and intersection, `<Lazy* />` renders its lightweight placeholder (`#placeholder` if provided, or the default load card / inline trigger), keeping the target component's JS chunk out of the initial payload (and deferring its CSS chunk as well when Vite `build.cssCodeSplit` is enabled; by default Valaxy sets `vite.build.cssCodeSplit: false` to bundle styles into a single CSS file).
- **Activation**: Loading triggers automatically via `IntersectionObserver`, manually on click/keyboard (`Enter`/`Space`), or on `beforeprint`.
- **Print (`@media print`)**: Unloaded `min-height` reservations collapse; bare unloaded placeholders are hidden; `#placeholder` slots hide the built-in header and placeholder `<button>` controls so their static content prints cleanly; static text inside the default slot renders as a print-only fallback; and `lazy-inline` content remains visible inline.
- **HTML structure**: Each `<Lazy* />` renders a `<div>` wrapper (or `<span>` when `lazy-inline` is set). Do not place `<Lazy* />` directly inside structurally restricted HTML containers such as `<table>`, `<tbody>`, `<thead>`, `<tr>`, `<ul>`, or `<ol>`; wrap the outer table or list component instead.

### Insert Busuanzi Statistics

> [Busuanzi Statistics](http://ibruce.info/2015/04/04/busuanzi/)

Take valaxy-theme-yun as an example:

> By default, operate in your blog folder.

Create a new `YunFooter.vue` under the `components/` folder to customize the footer and display *Busuanzi Statistics*.
You can customize its style freely according to your needs.

```vue [components/YunFooter.vue]
<script lang="ts" setup>
import { useScriptTag } from '@vueuse/core'
import YunFooter from 'valaxy-theme-yun/components/YunFooter.vue'

useScriptTag('//busuanzi.ibruce.info/busuanzi/2.3/busuanzi.pure.mini.js')
</script>

<template>
  <YunFooter>
    <!-- customize footer content -->
    <div>Total visits of this site <span id="busuanzi_value_site_pv" /></div>
    <div>Number of visitors <span id="busuanzi_value_site_uv" /></div>
  </YunFooter>
</template>
```

Create a new `YunPostMeta.vue` under the `components/` folder to customize the information of each article and display the statistics of each article.

```vue [components/YunPostMeta.vue]
<script lang="ts" setup>
import type { Post } from 'valaxy'
import { useLayout } from 'valaxy'
import YunPostMeta from 'valaxy-theme-yun/components/YunPostMeta.vue'

defineProps<{
  frontmatter: Post
}>()

// Display only in Post layout
const isPost = useLayout('post')
</script>

<template>
  <YunPostMeta :frontmatter="frontmatter">
    <span v-if="isPost" id="busuanzi_container_page_pv">
      Total reading of this article <span id="busuanzi_value_page_pv" />
    </span>
  </YunPostMeta>
</template>
```

The principle is to cover components. You can also freely cover any other components of the theme.

### Other

[valaxy-addon-components](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-addon-components) is also a plugin that makes full use of this mechanism. You can also refer to its implementation method and freely publish your custom components in the form of Valaxy plugin.

> Because Vue components published is native, it will be completely **on-demand** when packaging, without your extra worry.

[Example of using valaxy-addon-components to insert public components](https://yun.valaxy.site/examples/addons/components)
