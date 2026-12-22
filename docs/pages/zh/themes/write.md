---
title: 如何编写一个 Valaxy 主题
categories:
  - theme
end: false
top: 50
---

::: tip

Valaxy 与 Vite/Vue 的生态完全兼容，因此你在编写主题时，可以任意使用第三方的 `Vite`/`Vue` 插件。

- [Authoring a Plugin | Vite](https://vitejs.dev/guide/api-plugin.html#authoring-a-plugin)
- [Writing a Plugin | Vue](https://vuejs.org/guide/reusability/plugins.html#writing-a-plugin)

:::

Valaxy 主题可以直接发布源文件，无需预编译。建议从主题模板开始，并参考下方的主题示例、目录结构和扩展 API 完成开发。也可以使用[主题 AI 生成工具](#generate-a-theme-with-ai)准备设计简报，辅助创建主题。

如果在开发过程中遇到问题，或希望交流主题开发需求，欢迎前往 QQ 频道[「云乐坊」](https://pd.qq.com/s/grfe9jxoe)或发起 [GitHub Discussion](https://github.com/YunYouJun/valaxy/discussions)；缺陷报告和具体的功能建议可以提交 [Issue](https://github.com/YunYouJun/valaxy/issues)。我们会持续整理常见问题并完善文档。

更多 Valaxy 相关的主题、插件及其他生态项目，可在 [valaxyjs GitHub 组织](https://github.com/valaxyjs)中查找。

## 主题示例 {#theme-examples}

- [valaxy-theme-starter](https://github.com/valaxyjs/valaxy-theme-starter): Valaxy 主题开发模版
- [valaxy-theme-yun](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-theme-yun): valaxy-theme-yun 一个更完善的主题示例
- [valaxy-theme-press](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-theme-press): valaxy-theme-press 当前文档主题示例

## 使用 AI 生成主题 {#generate-a-theme-with-ai}

把视觉想法变成一个可运行、可继续维护的主题。推荐安装主题 Skill，再用下面的生成器准备这一次的设计简报，交给你选择的 AI 编程助手。

这个页面生成提示词，不会调用模型或上传你的项目。你可以搭配自己选择的编程助手使用。

<ThemePrompt />

### Skill 与提示词如何选择 {#skill-and-prompt}

推荐 **Skill + 设计简报**。Skill 是可复用的开发手册，负责框架 API、主题结构、SSR、无障碍和验证；设计简报说明这次要做什么，包括主题名称、视觉方向、工作区和功能。后续改版可以继续使用同一个 Skill，只补充新的需求。

生成器默认输出精简的「设计简报 + Skill」，不会重复整套工程规范。尚未安装 Skill，或助手不支持 Skill 时，切换到「完整提示词」即可独立使用。两种输出共享你填写的需求，切换不会清空表单。

### 安装主题开发 Skill {#theme-skill}

```bash
pnpm dlx skills add YunYouJun/valaxy --skill valaxy-theme
```

[主题 Skill](https://github.com/YunYouJun/valaxy/tree/main/skills/valaxy-theme) 提供框架约定、样式接入、静态构建和打包验证流程。它与负责站点配置、内容及 MCP 的 [Valaxy Skill](/zh/guide/work-with-ai#agent-skills) 可以一起使用。

### 从官方模板开始

```bash
pnpm dlx degit valaxyjs/valaxy-theme-starter valaxy-theme-my-blog
cd valaxy-theme-my-blog
pnpm theme:init my-blog --owner your-github-name
pnpm install
pnpm dev
```

模板将可发布的 `theme/` 和消费它的 `demo/` 分开。初始化命令统一修改包引用、主题名称和组件前缀；`pnpm lint` 与 `pnpm typecheck` 可独立运行（全新工作区先构建生成类型），`pnpm check` 一次完成检查，`pnpm pack:theme` 生成可安装的主题归档。

### 示例：AK UI × Arknights

[在线预览](https://arknights.valaxy.site/) · [npm 安装](https://www.npmjs.com/package/valaxy-theme-arknights)

[Arknights 主题](https://github.com/valaxyjs/valaxy-theme-arknights) 将 [AK UI](https://ak-ui.yyj.moe/) 的工业几何、石墨色与黄色行动色应用到个人博客，包含真实文章列表、标题与标签筛选、文章目录、深浅色和移动端布局。

[使用这款主题](/zh/themes/arknights)：从源码试用、安装到现有博客、主题配置，到 SSG 与子路径部署。更新后的示例使用 AK UI 1.1 的移动菜单控制器，并验证键盘焦点、无 JavaScript 导航和减少动态效果。

![Arknights 主题首页：边境手记、精选文章和可筛选归档](/themes/arknights-preview.webp)

选择上面的 **AK UI / Arknights** 预设即可生成同类设计任务。AK UI 以 CSS Core 接入，主题中的页面与交互由 Vue 组件实现；正文仍是普通 Markdown。可额外安装其设计 Skill：

```bash
pnpm dlx skills add YunYouJun/ak-ui --skill ak-ui
```

该主题是独立、非官方的原创风格示例，不包含游戏素材。生成后仍需检查设计、依赖与阅读体验；发布 npm 包和部署站点由你决定。

## 创建主题模板 {#creating-a-theme-template}

::: tip

如果你只想简单点，创建一个自己使用的博客主题而不发布，你可以直接在本地引用你的主题。

可参见 [demo/custom](https://github.com/YunYouJun/valaxy/tree/main/demo/custom)。

:::

```bash
# 使用 valaxy-theme-starter 模版
pnpm create valaxy
# choose Theme
```

在动手之前，我们先来了解一下一个 Valaxy 主题的基础结构，它与正常的用户目录结构也十分相似。

以 [valaxy-theme-yun](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-theme-yun) 为例：

> 尽管它们看起来很多，但是大部分都是可选的，你可以根据主题的需求按需编写。

- `App.vue`: 主题的入口文件，用于挂载全局的主题组件
- `README.md`: 主题的说明文档（毫无疑问，这是必不可少的 :P）
- `client`：主题所暴露给用户的客户端辅助函数
  - `index.ts`: 主题的客户端辅助函数入口文件
- `components`: 主题的组件
  - `ValaxyMain.vue`: 主题的文章渲染组件
  - `YunSidebar.vue`: 主题的侧边栏组件
  - `YunSponsor.vue`: 主题的赞助组件
  - `YunWaline.vue`: 第三方评论 Waline 适配组件
- `composables`: 辅助的 Composition API
  - `config.ts`: 主题的配置文件
  - `helper.ts`: 主题的辅助函数
  - `index.ts`: 主题的 Composition API 入口文件
  - `post.ts`: 主题的文章相关的辅助函数
- `docs`: 主题的文档（自由用你喜欢的结构组织并展示吧！）
  > 出于定制化与 [DogFooding](https://zh.wikipedia.org/zh-sg/%E5%90%83%E8%87%AA%E5%B7%B1%E7%9A%84%E7%8B%97%E7%B2%AE) 的考虑，Valaxy 的文档采用自身制作，并制作了一个文档主题 [valaxy-theme-press](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-theme-press)，如果你只是想要一个简单轻量的文档站点，[Vitepress](https://vitepress.vuejs.org/) 是个不错的选择。（[valaxy-theme-starter](https://github.com/valaxyjs/valaxy-theme-starter) 在未来也许会内置该示例模版。）
  - `en-US`: 英文文档
  - `zh-CN`: 中文文档
- `features`: 主题特色功能，一些不依赖于 Vue Composition API 的功能（区别于 `composables`）
  - `fireworks.ts`: 烟花点击效果
- `layouts`: 主题的布局（扩展更多布局）
  - `default.vue`: 默认布局
  - `home.vue`: 首页布局
  - `layout.vue`: 文章列表布局
  - `post.vue`: 文章布局（放置于 `pages/posts/` 文件夹下的文章默认为 `post 布局）
  - `tags.vue`: 标签布局
- `locales`: 主题的多语言支持
  - `en.yml`: 英文语言文件
  - `zh-CN.yml`: 中文语言文件
- `node_modules`: 主题的依赖（请勿提交至仓库）
- `node`: 主题的 Node 端逻辑
- `package.json`: 主题的相关信息与依赖
- `pages`: 主题的默认页面（扩展更多页面）
  - `index.vue`: 首页
  - `page`: 普通页
    - `[page].vue`: 文章列表页，动态路由，如 `/page/2`
- `setup`: 主题的入口文件（可注册 Vue 插件等）
  - `main.ts`: 主入口文件 `defineAppSetup`
- `stores`: 主题的状态管理
  - `app.ts`: 全局状态管理文件
- `styles`: 主题的样式
  - `index.ts`: 主题的样式入口文件
- `tsconfig.json`: 主题的 TypeScript 配置
- `types`: 主题的类型声明
  - `index.d.ts`: 主题的类型声明入口文件
- `unocss.config.ts`: 主题的 unocss 配置
- `utils`: 主题的工具函数
- `valaxy.config.ts`: 主题的配置文件

## APIs {#apis}

我们提供了一个扩展函数 `extendMd`，以供你快速扩展页面信息。

在主题的 `valaxy.config.ts` 中，你可以通过 `extendMd` 来访问每个 Markdown 页面的路由、frontmatter 数据、摘要和文件路径，并在构建时对其进行修改。

```ts [valaxy.config.ts]
import { defineTheme } from 'valaxy'

export default defineTheme({
  extendMd(ctx) {
    // ctx.route - EditableTreeNode，可修改路由 meta 信息
    // ctx.data  - 只读的 frontmatter 原始数据
    // ctx.content - 原始 Markdown 内容
    // ctx.excerpt - 摘要内容（如果存在）
    // ctx.path  - Markdown 文件的绝对路径

    // 示例：为所有页面添加自定义 meta
    ctx.route.addToMeta({
      frontmatter: {
        customField: 'hello from theme',
      },
    })
  },
})
```

你也可以直接扩展 [`vue-router/vite`](https://router.vuejs.org/file-based-routing/) 插件中的 `extendRoute`。

> <https://github.com/posva/unplugin-vue-router/issues/43#issuecomment-1433140464> (now part of vue-router)

```ts [valaxy.config.ts]
import { defineTheme } from 'valaxy'

export default defineTheme({
  router: {
    extendRoute(route) {
      // want to get component absolute paths?
      // const path = route.components.get('default')
      console.log(route)
    },
  },
  extendMd(ctx) {
    console.log(ctx.path)
  },
})
```

```ts
import type { ComponentsOptions } from 'valaxy'
import type { EditableTreeNode } from 'vue-router/unplugin'

// provided by valaxy, just as a tip
export interface ValaxyConfig {
  vue?: Parameters<typeof Vue>[0]
  components?: ComponentsOptions
  unocss?: UnoCSSConfig
  pages?: Parameters<typeof Pages>[0]
  extendMd?: (ctx: {
    route: EditableTreeNode
    data: Readonly<Record<string, any>>
    excerpt?: string
    path: string
  }) => void
}
```

::: tip

`data` 解析自 Markdown frontmatter，供 `extendMd` 只读访问。只有部分字段会写入 `route.meta.frontmatter`，详见[获取 Front-matter](#get-front-matter)。

:::

### Client {#client}


#### 切换亮暗模式 {#toggle-dark}



以下变量被存储在全局状态中，你可以通过 `useAppStore` 获取。

- `isDark`: 是否启用了暗黑模式
- `themeColor`: 主题色（可跟随 isDark 变化）
- `toggleDark`: 切换暗黑模式
- `toggleDarkWithTransition`: 带有过渡效果的切换暗黑模式

```vue [components/YunToggleDark.vue]
<script lang="ts" setup>
import { useAppStore } from 'valaxy'

const appStore = useAppStore()
</script>

<template>
  <button class="yun-icon-btn" @click="app.toggleDarkWithTransition">
    <div i="ri-sun-line dark:ri-moon-line" />
  </button>
</template>
```



> 你可以通过 `themeConfig.valaxyDarkOptions` 来配置暗黑模式的相关选项。


::: details Default Theme Config.valaxyDarkOptions

<<< @/../packages/valaxy/types/default-theme.ts {6-41 ts:line-numbers}

:::

### Node {#node}

#### Hooks {#hooks}

- [钩子](/zh/guide/custom/hooks.md)

## 开始编写 {#start-writing}

### App.vue {#app-vue}

> 你的入口文件

譬如我想要为主题添加一个全局的 Loading 页面。

你可以从 valaxy 导入全局状态 `useAppStore`，记录 `showLoading` 来实现。

> 你也可以使用你自己的全局状态管理。参见 [全局状态管理](#global-state-management)。

```vue [valaxy-theme-yun/App.vue]
<script lang="ts" setup>
import { useHead } from '@unhead/vue'
import { useAppStore } from 'valaxy'
import { onMounted } from 'vue'

// ...

const app = useAppStore()
onMounted(() => {
  app.showLoading = false
})
</script>

<template>
  <!-- ... -->
  <!-- 添加 Loading 组件，components/YunLoading.vue -->
  <!-- https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/components/YunLoading.vue -->
  <Transition name="fade">
    <YunLoading v-if="app.showLoading" />
  </Transition>
</template>
```

::: tip

- 你可以通过 `ValaxyApp.vue` 组件完全覆盖根组件，来达成你更深层次的定制化需求。（完全由你自定义，不再默认挂在 `router-view` 等默认处理。）


:::

### ValaxyMain {#valaxymain}

你需要自定义一个 `ValaxyMain` 组件来决定主题的文章渲染部分。

> 你可以从 `ValaxyMain` 的 `props` 中获取 `frontmatter` 与 `pageData`。

```vue [valaxy-theme-yun/components/ValaxyMain.vue]
<script lang="ts" setup>
import type { PageData, Post } from 'valaxy'

defineProps<{
  frontmatter: Post
  data?: PageData
}>()
</script>

<template>
  <main>
    <slot name="main-content">
      <ValaxyMd :frontmatter="frontmatter">
        <slot name="main-content-md" />
        <slot />
      </ValaxyMd>
    </slot>
  </main>
</template>
```

> 示例可参考 [ValaxyMain.vue | valaxy-theme-yun](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/components/ValaxyMain.vue)

## 样式 {#styles}

### 引入默认样式 {#import-default-styles}

Valaxy 提供了一些默认样式，你需要在主题中自行引入。

例如，新建 `valaxy-theme-yun/setup/main.ts`:

```ts [setup/main.ts]
import { defineAppSetup, scrollTo } from 'valaxy'
import { nextTick } from 'vue'

// 引入 valaxy 公共样式
import 'valaxy/client/styles/common/index.scss'

// 你也可以按需引入
// common
import 'valaxy/client/styles/common/code.scss'
import 'valaxy/client/styles/common/hamburger.scss'
import 'valaxy/client/styles/common/transition.scss'
// Markdown Style
import 'valaxy/client/styles/common/markdown.scss'

export default defineAppSetup((ctx) => {
  const { router, isClient } = ctx
  if (!isClient)
    return

  router.afterEach((to, from) => {
    if (to.path !== from.path)
      return

    nextTick(() => {
      scrollTo(document.body, to.hash, {
        smooth: true,
      })
    })
  })
})
```

### Markdown 样式 {#markdown-styles}

Markdown 样式是主题呈现文章样式的部分，需要由主题自定义。

你可以参考 [valaxy-theme-press](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-press/) 自定义 Markdown 主题的方式，见 [styles/markdown.scss](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-press/styles/markdown.scss)。

> 如果你想先使用常见的默认样式（后续再进行定制），可以直接引入 Valaxy 内置的 Markdown 样式 `@use "valaxy/styles/markdown.scss" as *;`（基于 `--va-md-*` 变量与 `:where(.markdown-body)` 低特异性规则，便于覆盖），也可以自行选用 [star-markdown-css](https://github.com/YunYouJun/star-markdown-css) 等外部样式包。
> 使用方式可参见 [valaxy-theme-yun/styles/main.scss](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/styles/main.scss)。

### NProgress 进度条 {#nprogress-progress-bar}

内置了基础的 [nprogress](https://github.com/rstacruz/nprogress) 样式，你可以通过覆盖 nprogress 的默认样式进行定制：

```scss [your-theme/styles/index.scss]
#nprogress {
  pointer-events: none;

  .bar {
    background: var(--va-c-primary);
    opacity: 0.75;
    position: fixed;
    z-index: 1024;
    top: 0;
    left: 0;
    width: 100%;
    height: 2px;
  }
}
```

## 功能 {#features}

### API {#api}

> 你还可以使用 Valaxy 内置的 API 以快速实现相关功能。

#### 获取用户的 Valaxy Config {#get-user-s-valaxy-config}

你可以通过内置的 `useValaxyConfig` 获取用户的 Valaxy 配置。

::: tip

这部分配置与用户的 `valaxy.config.ts` 中的配置相对应，但它仅在客户端使用，因此并不包含 Node 端相关配置（如 `vite` 等）。

:::

```ts [composables/config.ts]
import { useSiteConfig, useValaxyConfig } from 'valaxy'
import { useThemeConfig } from 'valaxy-theme-custom'

const config = useValaxyConfig()
// site.config.ts or config.value.siteConfig
const siteConfig = useSiteConfig()
// theme.config.ts or config.value.themeConfig
const themeConfig = useThemeConfig()
```

#### 提供 Typed useThemeConfig {#provide-typed-usethemeconfig}

你可以提供一个主题的 `useThemeConfig` 函数，以便自己/用户获得带有类型约束的配置。

```ts [composables/config.ts]
// custom your theme type
import type { YunTheme } from '../types'
import { useValaxyConfig } from 'valaxy'
/**
 * getThemeConfig
 */
export function useThemeConfig<ThemeConfig = YunTheme.Config>() {
  const config = useValaxyConfig<ThemeConfig>()
  return computed(() => config!.value.themeConfig)
}
```

```vue [components/Example.vue]
<script lang="ts" setup>
import { useThemeConfig } from 'valaxy-theme-custom'

const themeConfig = useThemeConfig()
</script>
```

#### 获取文章列表 {#get-post-list}

获取文章列表有两种方式。

- `usePostList`: 获取文章列表（不推荐）

```ts
import { usePostList } from 'valaxy'

const postList = usePostList()
```

- `useSiteStore`: 获取全局站点信息（推荐）

```ts
const site = useSiteStore()

// site.postList
```

以上两者之间的区别是，`usePostList` 是一个基础函数，每次调用都会获取所有文章并重新过滤一次，而 `useSiteStore` 则会先调用 `usePostList` 并将获取的文章列表缓存在全局的状态中，以供你后续调用。

（此外，`useSiteStore` 还实现了保存文章时（如标题）热更新列表信息的功能。）

> [valaxy/packages/valaxy-theme-yun/components/YunPostList.vue](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/components/YunPostList.vue) 是一个使用 `useSiteStore` 展示文章列表的示例。
> 分页功能可参考 [valaxy-theme-yun/pages/page/[page].vue](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/pages/page/%5Bpage%5D.vue) 与 [valaxy-theme-yun/components/YunPostList.vue](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/components/YunPostList.vue)。

#### 获取文章分类与标签 {#get-post-categories-and-tags}

在你获取文章列表后，`site.postList` 中的每篇文章都具有 `categories`（分类） 与 `tags`（标签） 属性。

你还可以通过 `useCategories` 与 `useTags` 获取所有分类、标签，其中便包含了与文章的对应关系。

```ts
import { useCategories, useTags } from 'valaxy'

const categories = useCategories()
const tags = useTags()
```

- [valaxy/packages/valaxy-theme-yun/layouts/categories.vue](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/layouts/categories.vue) 是一个使用 `useCategories` 展示文章分类的示例。
- [valaxy/packages/valaxy-theme-yun/layouts/tags.vue](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/layouts/tags.vue) 是一个使用 `useTags` 展示文章标签的示例。([`useYunTags`](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/composables/tags.ts) 是主题对 `useTags` 的封裝。)

> `useTags` 中的 `tags` 为一个对象，其键为标签名，值为对应的文章列表。
> `useCategories` 可传入参数 `category`（`useCategories('aaa')`） 以获取指定分类的文章列表。

#### 获取 Front-matter {#get-front-matter}

`useFrontmatter()` 读取当前路由的 `route.meta.frontmatter`。为减小路由表体积，Valaxy 默认跳过 Markdown 中的 `albums`、`girls`、`links` 和 `photos`。处理后的摘要单独存放在 `route.meta.excerpt`。

使用 Yun 主题时，可在 Markdown 页面中用 `<YunLinks :links="frontmatter.links" />` 将友链列表直接传给组件。

例如，在主题组件中读取标题。

```vue
<script lang="ts" setup>
import { useFrontmatter } from 'valaxy'

const fm = useFrontmatter()
</script>

<template>
  <h1>{{ fm.title }}</h1>
</template>
```

在主题公开类型入口加载的声明文件中定义主题的 frontmatter 字段。页面和文章共用的字段扩充 `PageFrontMatter`，文章专用字段扩充 `PostFrontMatter`。

```ts [types/frontmatter.d.ts]
import 'valaxy'

declare module 'valaxy' {
  interface PageFrontMatter {
    titleStyle?: string
  }
}
```

项目加载主题类型后，`useFrontmatter()` 和 `defineSiteConfig()` 的 `frontmatter` 默认值都能获得该字段的类型提示。
如需用 Vue 语言工具检查 Markdown 内的 Vue 脚本，请在项目 tsconfig 中将 `vueCompilerOptions.vitePressExtensions` 设为 `[".md"]`。

#### 全局状态管理 {#global-state-management}

你可以借助 [Pinia](https://pinia.vuejs.org/) （Valaxy 内置）建立自己的全局状态，并在随后使用它，

```ts [stores/app.ts]
import { acceptHMRUpdate, defineStore } from 'pinia'

// custom your theme name
export const useYunAppStore = defineStore('yun-app', () => {
  // global cache for yun

  return {}
})

if (import.meta.hot)
  import.meta.hot.accept(acceptHMRUpdate(useYunAppStore, import.meta.hot))
```

```ts
// where you want to use
// components/YunExample.vue
import { useYunAppStore } from '../stores/app'

const yun = useYunAppStore()
```

#### 上一篇/下一篇 {#previous-next-post}

文章底部通常存在切换上一篇/下一篇的导航。

你可以利用 `siteStore.postList` 自行实现，也可以使用 Valaxy 提供的 `usePrevNext`。

> 可参见：[valaxy-theme-yun/components/YunPrevNext.vue](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-yun/components/YunPostNav.vue)

```ts
import { usePrevNext } from 'valaxy'

const [prev, next] = usePrevNext()
// prev/next type is PostFrontMatter
// prev.title prev.path
```

### 目录 {#table-of-contents}

如果你想要快速实现一个目录，Valaxy 提供了一个内置钩子函数 `useOutline`。

你可以用它快速获取文章页的目录信息 `headers` 与对应点击事件 `handleClick`，如：

```vue
<script setup lang="ts">
import { useOutline } from 'valaxy'

const { headers, handleClick } = useOutline()
</script>

<template>
  <nav aria-labelledby="doc-outline-aria-label">
    <span id="doc-outline-aria-label" class="visually-hidden">
      Table of Contents
    </span>

    <PressOutlineItem
      class="va-toc relative z-1 css-i18n-toc"
      :headers="headers"
      :on-click="handleClick"
      root
    />
  </nav>
</template>
```

> 更多可参见 [PressOutline | valaxy-theme-press](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-theme-press/components/PressOutline.vue)。

## 引用静态资源 {#referencing-static-assets}

当主题需要内置一些静态资源（如：图片等），你可以通过相对引用的方式实现。(这在 `scss` 样式文件中也适用)

譬如 `assets` 与 `components` 处于同一目录下时：

```bash
├── components
│   └── ValaxyLogo.vue
└── assets
    └── images
        └── valaxy-logo.png
```

```vue [components/ValaxyLogo.vue]
<script lang="ts" setup>
import valaxyLogoPng from '../assets/images/valaxy-logo.png'
</script>

<template>
  <img max-w="50" m="auto" :src="valaxyLogoPng" alt="Valaxy Logo" z="1">
</template>

<style scoped>
.test-image {
  background-image: url('../assets/images/valaxy-logo.png');
}
</style>
```

## Third Party Plugin {#third-party-plugin}

### 实现评论 {#implement-comments}

作为博客，用户通常会有评论的需求。

而由于评论系统各不相同，如 Hexo 等主题开发者们通常需在主题侧重复实现多款评论系统。
这显然是繁琐的。

Valaxy 决定通过插件中心化地提供各类封装好的评论组件和辅助函数。

譬如主题开发者，可以借助 `valaxy-addon-waline` 来快速实现 [Waline](https://waline.js.org/) 评论系统的集成。
而用户则可以使用相同的配置穿梭漫游于不同的主题之间。

> 集成参见 [valaxy-addon-waline](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-addon-waline/README.md)。

## 性能优化 {#performance-optimization}


### 添加依赖预构建 `optimizeDeps` {#add-dep-pre-bundling-optimizedeps}



- [原因｜依赖预构建](https://cn.vite.dev/guide/dep-pre-bundling.html#the-why)

为了提高后续页面的加载性能，Vite 将那些具有许多内部模块的 ESM 依赖项转换为单个模块。
如果你的主题依赖了一些大型的 ESM 包，你可以通过添加 `optimizeDeps` 选项来预构建这些依赖项。

> `dayjs` 已被默认预构建，您无需再次添加。
> [为什么用 dayjs 而不是 date-fns？](/dev/notes/app-bundle-size#date-fns-vs-dayjs?)



```ts [valaxy.config.ts]
import { defineTheme } from 'valaxy'

export default defineTheme({
  vite: {
    optimizeDeps: {
      include: ['lodash-es'],
    },
  }
})
```

### 在主题中使用插件配置 {#using-addon-config-in-themes}

当你的主题集成了可选插件（如 Algolia 搜索、Waline 评论）时，可以使用 `valaxy` 提供的 `useAddonConfig` 读取插件选项，而**无需**对插件包产生硬依赖。

```vue [components/ThemeSearch.vue]
<script lang="ts" setup>
import type { AlgoliaSearchOptions } from '../types/algolia'
import { useAddonConfig } from 'valaxy'

const algolia = useAddonConfig<AlgoliaSearchOptions>('valaxy-addon-algolia')
// 插件未安装时 algolia.value 为 undefined
</script>
```

这避免了以往使用动态 `import('valaxy-addon-xxx')` + `.then()` / `.catch()` 的方式，后者容易出错且不具备响应式。

### 提醒特殊需求的用户安装第三方插件 {#remind-users-with-special-needs-to-install-third-party-plugins}

如果您的主题适配了多个 `addon`，但用户并非都需要安装。
如评论插件：

- `valaxy-addon-waline`
- `valaxy-addon-twikoo`

当用户没有主动安装对应 `addon` 时（即 `addon` 不存在的情况），则会默认重定向至一个空函数。

因此，如果某个插件不是必须的，请在主题文档中提醒想要使用该功能的用户安装对应插件。
