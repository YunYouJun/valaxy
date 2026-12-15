---
title: Vue in Markdown
categories:
  - guide
end: false
---

Use `<DemoCounter />` for a plain interactive component. Choose Valaxy's `demo` fence when readers should also see the complete source. Other Markdown viewers typically show a code block containing the component name.

## Interactive examples {#demo}

Click the counter a few times, then select **Reset**. Expand **View source** to copy the entire component.

```demo
DemoCounter
```

Save the source above as `components/DemoCounter.vue` in your site. Add these three lines to an article to reproduce the example.

````md
```demo
DemoCounter
```
````

A `demo` fence takes one auto-imported Vue file component name in PascalCase. Valaxy mounts the component and publishes the entire `.vue` file. Only use trusted source you intend to share. Reset remounts this instance and leaves module state and local storage intact.

For props, slots or multiple components, compose them in a wrapper. Only the wrapper's source appears in the panel. Describe the interaction in prose for readers of feeds, search results and excerpts, which omit the demo.

## Embed a component without its source {#embed}

Use a Vue tag directly to pass props, listen for events or omit the source panel. Leave blank lines around a block component.

```md
Try the counter.

<DemoCounter />
```

Valaxy [auto-imports components](/guide/custom/components) from your site's `components/` directory. To import dependencies explicitly, add a `<script setup>` block after the frontmatter.

```md
<script setup lang="ts">
import { ref } from 'vue'

const count = ref(0)
</script>

Current count is {{ count }}.

<button type="button" @click="count++">Increment</button>
```

Components also render during static generation. Access browser APIs inside `onMounted`. See [SSR compatibility](/guide/ssr-compat).

## Troubleshooting {#check}

Run these commands from the site root, substituting your article's path.

```sh
pnpm exec valaxy inspect --components --json
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json
```

- `demo-invalid` means the syntax is invalid. Keep only the component name, without tags, paths, extensions or props.
- `demo-missing` means the registry has no matching `.vue` file. Check casing, auto-import directories and exclusions. Wrap resolver-only components in a local Vue file.

Add `--vue` to check direct component tags and demo entries locally. If `UserCard` requires `userId`, writing `<UserCard :usr-id="1" />` produces an unknown attribute warning and a missing prop error. Use `<UserCard :user-id="1" />` instead. For a demo, wrap it in a component that supplies the value.

| Code | What to check |
| --- | --- |
| `vue-unknown-component` | Check the suggested spelling of the PascalCase tag, global registration and custom resolvers. |
| `vue-missing-prop` | Supply the required prop directly or inside a demo wrapper. |
| `vue-unknown-prop` | Check the spelling or confirm the attribute should fall through to the root element. |
| `vue-metadata-unavailable` | Check component imports and the site's `tsconfig.json`. |

Of these four diagnostics, only missing required props fail the check. Object bindings and dynamic arguments can supply props, so the check skips missing props on those tags. It ignores regular fences and inline code. It does not check expression types or execute components.

See [Working with AI](/guide/work-with-ai#content-cli) for machine-readable diagnostics. Checks don't execute the demo, so verify the interaction in a browser.
