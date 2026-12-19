---
title: 自定义组件
categories:
  - custom
end: false
---

## 自动组件注册 {#automatic-component-registration}

Valaxy 内置了 Vue 3 组件自动引入插件（`valaxy:components`），兼容 [`unplugin-vue-components`](https://github.com/unplugin/unplugin-vue-components) 的配置项与 resolvers。

把 `DemoCounter.vue` 放进站点的 `components/` 目录，就可以在 Markdown 中写 `<DemoCounter />`。要同时展示源码和重置按钮，请使用[交互式示例](/zh/guide/markdown-vue#demo)。

### 确认组件来源 {#component-source}

默认情况下，同名组件按站点、插件、主题、Valaxy 核心的顺序优先选用。要确认实际生效的文件，在站点根目录运行以下命令。

```sh
pnpm exec valaxy inspect --components --json
```

按 `name` 查找组件，查看 `from` 指向的文件。它是相对站点根目录的路径，可能指向站点外的依赖。清单只列出扫描到的文件组件。文章内显式导入的局部组件、仅由 resolver 动态提供的组件不会单独列出。

### 查询组件 API {#component-api}

将清单中的 `name` 传给 `--component`。例如，查询内置封面组件。

```sh
pnpm exec valaxy inspect --component ValaxyCover --json
```

返回的 `props` 列出属性名、类型、是否必填以及可提取的说明和默认值。默认值以源码字符串表示，例如 `context` 的默认值为 `"page"`。`events` 包含事件名和参数签名，`slots` 包含插槽名和作用域参数类型。Yun 站点还可以查询 `YunDropdownMenu`，查看 `select` 事件和 `item` 插槽。

命令按站点的 `tsconfig.json` 静态分析单个 `.vue` 文件，仍会加载站点配置。运行时添加的成员或无法解析的类型可能缺失。查询结果有疑问时，检查 `from` 指向的源码。

### 查找文章中的用法 {#component-examples}

想知道站点里如何给组件传参？在单组件查询中加上 `--examples`，结果会在组件 API 之外附上 Markdown 示例。以下是初始博客模板的命令和部分输出。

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

`path` 相对站点根目录，`line` 从 1 开始，包含 frontmatter 所占的行。`kind` 为 `tag` 时，`source` 是标签及其插槽内容，为 `demo` 时则是完整的交互式示例围栏。按文件路径和出现顺序返回最多 5 个不同片段，每个至多 600 个 UTF-16 码元。没有匹配项时返回 `examples: []`。

查询只扫描 `pages/` 下不超过 1 MiB 的 Markdown 文件。它会跳过草稿、隐藏页、受保护或含局部加密标记的文章、`search: false` 页面和常规代码示例。它不会展开文件引用、运行内容加载器或执行路由钩子。片段可能引用文章中声明的变量，复用前请查看上下文。省略 `--examples` 就不会扫描文章。

### 取消默认注册 {#取消默认注册}

你可以将组件放置于**非** `components` 文件夹或 `components/.exclude` 文件夹下。

你也可以自定义排除规则。

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  /**
   * 内置 `valaxy:components` 组件自动注册配置（兼容 `unplugin-vue-components` 配置与 resolvers）
   * `/[\\/]node_modules[\\/]/, ` 不要排除 node_modules/valaxy/client/components 下的组件
   */
  components: {
    exclude: [/[\\/]\.git[\\/]/, /[\\/]\.exclude[\\/]/],
  },
})
```

### 自定义 Resolvers 与单文件禁用 {#custom-resolvers}

无需额外安装 `unplugin-vue-components`，你可以直接在 `valaxy.config.ts` 中通过 `components.resolvers` 配置第三方组件库 resolver 或自定义 `ComponentResolver`；`ComponentsOptions`、`ComponentResolver` 等类型可直接从 `'valaxy'`（或 `'valaxy/node'`）导入：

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

如需对单个 Vue SFC 或 Markdown 文件跳过组件自动引入转换，可在文件 `<script>` 块中加入 `/* valaxy-components disabled */`（同时向后兼容 `/* unplugin-vue-components disabled */`）。

### 自定义覆盖主题组件 {#custom-override-theme-component}

基于此，你可以非常容易地自定义主题的任何地方！

譬如自定义页脚：

> 可参见 [demo/yun/components/YunFooter.vue | GitHub](https://github.com/YunYouJun/valaxy/blob/main/demo/yun/components/YunFooter.vue)

在博客文件夹中 `components` 目录下，新建 `YunFooter.vue` 覆盖你的主题页脚文件。

你可以直接替换掉页脚内容：

```vue
<template>
  <div>页脚内容</div>
</template>
```

也可以继承扩展此前的页脚：

```vue
<script lang="ts" setup>
import YunFooter from 'valaxy-theme-yun/components/YunFooter.vue'
</script>

<template>
  <YunFooter>
    自定义页脚内容
  </YunFooter>
</template>
```

### 更多示例 {#more-examples}

### 懒加载组件 {#lazy-components}

所有自动注册的 `.vue` 组件都可以直接加上 `Lazy` 前缀使用（例如 `<MyChart />` -> `<LazyMyChart />`）。Valaxy 会为其生成按需加载包装器，将目标组件拆分为独立 chunk，并在接近视口（或用户手动触发）时才加载。如果你自己编写了显式的 `LazyMyChart.vue` 组件文件，显式组件会优先于自动生成的懒加载包装器生效。

所有常规 props、attributes 以及除 `placeholder` 外的插槽都会透传给目标组件。包装器本身还支持以下可选 `lazy-*` props：

- `lazy-min-height`：加载前占位的最小高度（如 `'240px'`），用于减少布局抖动。
- `lazy-root-margin`：`IntersectionObserver` 提前触发边距（默认 `'600px 0px'`）。
- `lazy-eager`：组件挂载后立即加载，不等待进入视口。
- `lazy-label`：未加载占位卡片中显示的标题文本。
- `lazy-inline`：使用行内 `<span>` 占位/触发器，而非块级卡片。

你也可以通过 `#placeholder` 插槽自定义冷启动占位内容（接收 `{ activate, status }`）：

```vue
<template>
  <LazyMyChart lazy-min-height="240px" lazy-label="访问趋势图" :data="chartData">
    <template #placeholder="{ activate, status }">
      <p>交互式图表（当前状态：{{ status }}）</p>
      <button type="button" @click="activate">
        立即加载
      </button>
    </template>
  </LazyMyChart>
</template>
```

#### SSR 与打印降级行为 {#lazy-components-ssr-print}

- **SSR / SSG**：在客户端激活与进入视口前，`<Lazy* />` 仅渲染轻量占位内容（`#placeholder` 或默认加载卡片/行内触发器），不会把目标组件的 JS chunk 打入首屏资源；当开启 Vite `build.cssCodeSplit` 时，目标组件的 CSS chunk 也会随之延迟加载（Valaxy 默认配置为 `vite.build.cssCodeSplit: false`，会将全站样式合并为单一 CSS 文件）。
- **触发时机**：可通过 `IntersectionObserver` 滚动接近自动触发、点击或键盘（`Enter`/`Space`）手动触发，或在 `beforeprint` 事件时触发。
- **打印（`@media print`）**：未加载状态的 `min-height` 会折叠；无自定义内容的普通占位卡片会自动隐藏；传入 `#placeholder` 时会隐藏内置头部与其中的 `<button>` 交互按钮，保留静态占位内容以便打印；默认插槽中的纯文本会作为打印兜底文本输出；`lazy-inline` 行内文本在打印时保持可见。
- **HTML 结构约束**：`<Lazy* />` 默认渲染一个 `<div>` 外层容器（开启 `lazy-inline` 时为 `<span>`），因此请勿直接将其放入 `<table>`、`<tbody>`、`<thead>`、`<tr>`、`<ul>`、`<ol>` 等有严格子元素约束的 HTML 标签内；需要懒加载表格或列表时，请包裹外层的整个表格或列表组件。

### 插入不蒜子统计 {#insert-busuanzi-statistics}

> [不蒜子统计](http://ibruce.info/2015/04/04/busuanzi/)

以 valaxy-theme-yun 为例：

> 默认指在你的博客文件夹下进行操作。

在 `components/` 文件夹下新建 `YunFooter.vue` 以自定义页脚并显示不蒜子统计。
你可以根据你的需要自由定制它的样式。

```vue [components/YunFooter.vue]
<script lang="ts" setup>
import { useScriptTag } from '@vueuse/core'
import YunFooter from 'valaxy-theme-yun/components/YunFooter.vue'

useScriptTag('//busuanzi.ibruce.info/busuanzi/2.3/busuanzi.pure.mini.js')
</script>

<template>
  <YunFooter>
    <!-- 自定义页脚内容 -->
    <div>本站总访问量 <span id="busuanzi_value_site_pv" /> 次</div>
    <div>本站访客数 <span id="busuanzi_value_site_uv" /> 人次</div>
  </YunFooter>
</template>
```

在 `components/` 文件夹下新建 `YunPostMeta.vue` 以自定义每篇文章的信息并显示不蒜子单篇文章统计。

```vue [components/YunPostMeta.vue]
<script lang="ts" setup>
import type { Post } from 'valaxy'
import { useLayout } from 'valaxy'
import YunPostMeta from 'valaxy-theme-yun/components/YunPostMeta.vue'

defineProps<{
  frontmatter: Post
}>()

// 仅在 Post 布局显示
const isPost = useLayout('post')
</script>

<template>
  <YunPostMeta :frontmatter="frontmatter">
    <span v-if="isPost" id="busuanzi_container_page_pv">
      本文总阅读量 <span id="busuanzi_value_page_pv" /> 次
    </span>
  </YunPostMeta>
</template>
```

原理即覆盖组件，您还可以自由覆盖主题的任意其他组件。

### 其他 {#other}

[valaxy-addon-components](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-addon-components) 也是一个充分利用该机制的插件，你也可以参考它的实现方式，以 Valaxy 插件的形式自由发布你的自定义组件。

> 由于发布的是原生的 Vue 组件，所以打包时它将会完全是**按需**的，无需您额外担忧。

[使用 valaxy-addon-components 插入公共组件的示例](https://yun.valaxy.site/examples/addons/components)

