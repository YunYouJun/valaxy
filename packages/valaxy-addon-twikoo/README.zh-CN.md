# valaxy-addon-twikoo

[![NPM version](https://img.shields.io/npm/v/valaxy-addon-twikoo?color=0078E7)](https://www.npmjs.com/package/valaxy-addon-twikoo)

[English](https://valaxy.site/addons/official/twikoo) | **简体中文**

为 Valaxy 站点与主题集成 [Twikoo](https://github.com/imaegoo/twikoo) 评论系统。

## 安装

```bash
pnpm add valaxy-addon-twikoo
```

## 站点配置

在 `valaxy.config.ts` 中启用评论并加载插件：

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

## 主题集成

> 如果使用的主题已经集成 Twikoo，可以跳过本节。

新建一个主题组件，例如 `YunTwikoo.vue`。可以参考 [`ValaxyMain.vue`](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/components/ValaxyMain.vue) 的集成方式。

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

## 文章阅读量

Twikoo 自带文章访问量计数。开启 `visitors` 后，`valaxy-theme-yun` 会在文章元信息中显示阅读量（对应 Waline 的 `pageview`），并在页面加载时同步，无需等待评论区加载。

```ts
addonTwikoo({
  envId: 'https://your-twikoo-url',
  visitors: true,
})
```

- `visitors` 默认为 `false`。
- 计数使用 Twikoo 的 `getVisitorsCount` 接口，插件默认加载 `latest`。
- Yun 在启用评论的文章页统计阅读量，支持评论懒加载。文章设置 `comment: false` 或全站关闭评论时会跳过计数。
- 本地预览（`localhost`、`127.0.0.1` 等）不计数，与 Twikoo 的 `#twikoo_visitors` 行为一致。
- 不要再手动添加 `<span id="twikoo_visitors">`，否则同一次访问会被重复计数。
- 使用 Yun 1.6.3 或更早版本、自定义主题时，可在文章元信息组件中调用 `useTwikooVisitors` 显示阅读量。

```ts
const options = useAddonTwikoo()
const count = useTwikooVisitors(computed(() => options.value?.options))
```
