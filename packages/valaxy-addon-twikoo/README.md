# valaxy-addon-twikoo

[![NPM version](https://img.shields.io/npm/v/valaxy-addon-twikoo?color=0078E7)](https://www.npmjs.com/package/valaxy-addon-twikoo)

**English** | [简体中文](https://valaxy.site/zh/addons/official/twikoo)

Integrate the [Twikoo](https://github.com/imaegoo/twikoo) comment system with Valaxy sites and themes.

## Installation

```bash
pnpm add valaxy-addon-twikoo
```

## Site configuration

Enable comments and load the addon in `valaxy.config.ts`:

```ts
import { defineValaxyConfig } from 'valaxy'
import { addonTwikoo } from 'valaxy-addon-twikoo'

export default defineValaxyConfig({
  siteConfig: {
    comment: {
      enable: true,
    },
  },
  addons: [
    addonTwikoo(),
  ],
})
```

## Theme integration

> Skip this section when you use a theme that already integrates Twikoo.

Create a theme component such as `YunTwikoo.vue`. See [`ValaxyMain.vue`](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/components/ValaxyMain.vue) for an integration example.

```vue
<script lang="ts" setup>
import { useTwikooWithOptions } from 'valaxy-addon-twikoo'
import 'valaxy-addon-twikoo/client/styles/index.scss'

useTwikooWithOptions()
</script>

<template>
  <div id="tcomment" w="full" />
</template>
```

## Post visitors

Twikoo tracks article visitors itself. With `visitors` enabled, `valaxy-theme-yun` shows the count in the post metadata (the equivalent of Waline's `pageview`) and syncs it on page load, without waiting for the comment widget.

```ts
addonTwikoo({
  envId: 'https://your-twikoo-url',
  visitors: true,
})
```

- `visitors` defaults to `false`.
- The count uses Twikoo's `getVisitorsCount` API. The addon loads `latest` by default.
- Yun counts visits on post pages with comments enabled, including when comments are lazy-loaded. Setting `comment: false` on a post or disabling site comments skips its counter.
- Local previews (`localhost`, `127.0.0.1`, ...) are not counted, the same as Twikoo's `#twikoo_visitors`.
- Do not add a manual `<span id="twikoo_visitors">`, or a single visit is counted twice.
- With Yun 1.6.3 or earlier, or with a custom theme, call `useTwikooVisitors` in your post metadata component to display the count.

```ts
const options = useAddonTwikoo()
const count = useTwikooVisitors(computed(() => options.value?.options))
```
