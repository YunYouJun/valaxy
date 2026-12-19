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
| `vue-prop-type` | Compare the literal in `actual` with the declared type in `expected`. Review `fix` when present. |
| `vue-unknown-prop` | Check the spelling or confirm the attribute should fall through to the root element. |
| `vue-unknown-event` | Compare `event` with the component’s `events` and listener props. Check intentional fallthrough. |
| `vue-unknown-slot` | Compare `slot` with the component’s case-sensitive `slots` and check dynamic forwarding. |
| `vue-metadata-unavailable` | Check component imports and the site's `tsconfig.json`. |

Missing required props and incompatible literals fail the check. It recognizes strings, numbers, booleans, `null` and simple unions such as `'small' | 'large'`. It skips ordinary code fences, inline code, variables and calls. Object bindings and dynamic arguments disable required prop and value checks on that tag.

For a component declaring the event `saveItem` and slot `icon`, use `@save-item.once="save"` and `<template #icon>`. Typos such as `@saev` or `#icno` produce warnings at the declaration line. Verify names with `inspect --component <name> --json`.

Checks cover static `v-on`, `v-slot` and their shorthands, including explicit slots on the component and its direct `template` children. They skip dynamic arguments, listener objects and native events from the TypeScript DOM types. Handler arguments and scoped slot values are not type-checked. Neither warning triggers a fix or fails the check on its own.

## Preview and fix prop bindings {#fix-props}

Suppose `UserCard` declares `userId: number` and `active?: boolean`. Writing `<UserCard user-id="3" active="false" />` passes two strings. Preview the diagnostics first, then apply the edits if appropriate.

```sh
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json --fix-dry-run
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json --fix
```

The result is `<UserCard :user-id="3" :active="false" />`. Valaxy proposes a fix only when it can locate the attribute and adding `:` produces a compatible value. Review leading zeros such as `"003"`, invalid enum values and missing props yourself. When the prop accepts strings, as in `number | string`, Valaxy preserves the original value.

`--fix-dry-run` enables Vue analysis and validates the same edits as `--fix`. The preview leaves files unchanged and reports the exit status of the original article. Each successfully analyzed article includes a `fixPlan`.

- `path` identifies the entry file. Each item in `edits` includes the diagnostic code, component, prop, line, column, original and replacement. Edits are sorted by ascending `start`. The half-open range `[start, end)` uses UTF-16 offsets in the original file including frontmatter.
- `manualDiagnostics` counts diagnostics without automatic edits, including issues in shared fragments. The diagnostic list is capped at 100, while the plan covers all fixable items.
- With `--changed` or `--affected`, review `pages[].fixPlan`. Apply `--vue --fix` to one `--file` at a time. Valaxy recalculates edits from the current file and rechecks it.

## Browser runtime diagnostics {#runtime}

Install optional Playwright and Chromium in a trusted local site. Skip the first command if you already use `@playwright/test`.

```sh
pnpm add -D playwright
pnpm exec playwright install chromium
pnpm exec valaxy dev
```

In another terminal, use the port printed by the dev server. Pass just the local origin. Valaxy adds the article route and deployment base.

```sh
pnpm exec valaxy check --file pages/posts/hello-valaxy.md --runtime http://localhost:4859 --json
pnpm exec valaxy check --changed --fix-dry-run --runtime http://localhost:4859 --json
```

`runtimeUrls` lists the checked URLs. Each route gets an isolated Chromium context. Valaxy waits for Vue to mount and for two animation frames. Console diagnostics may include a browser script location in `source`, separate from Markdown `file` and `line`. The check executes site code. Review console messages for private data before sharing output.

| Code | Meaning |
| --- | --- |
| `runtime-exception` | Uncaught page exception. |
| `runtime-console` | Console error, including resource load failures. |
| `runtime-vue-warning` | Vue or hydration warning. Warnings alone do not fail the check. |
| `runtime-http` | Unsuccessful HTTP response for the document. |
| `runtime-navigation` | Navigation or mount failure, or redirect away from the article. |

Default checks do not launch a browser. Run `--runtime` separately from `--fix`. Test interactions separately. This initial mount check does not click controls, wait for all asynchronous work or scroll to lazy content.
