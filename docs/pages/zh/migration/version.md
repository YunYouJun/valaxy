---
title: 版本迁移
categories:
  - migration
top: 8
---

## v1.8.0 {#v180}

纯文本摘要（`excerpt_type: 'text'`）现已改用 Valaxy 现有的 `htmlparser2` 将 HTML 转为纯文本，不再依赖 `html-to-text`。标题将保留原始大小写，链接不再在文本后拼接 `[https://...]` 原始 URL，标题锚点的零宽空格会被移除，且带 `<figcaption>` 的图片不再重复输出 `alt` 文本。下游安装也不再引入 `html-to-text` 及其存在漏洞的传递依赖 `domutils@3.2.2`。

## v1.7.1 {#v171}

升级后重新构建站点，更新订阅源和 LLMS 文件。例如，在 `site.config.ts` 中设置 `timezone: 'Asia/Shanghai'` 时，文章时间 `2024-03-01 00:30:00` 在订阅源中对应 `2024-02-29T16:30:00Z`，在 `llms-full.txt` 中仍显示为 `2024-03-01`。已写明时区偏移的时间仍表示原来的时刻。

## v1.7.0 {#v170}

### 单页 CSS 国际化（`features.cssI18n`）{#css-i18n}

Valaxy 现已将单页 CSS 国际化（`::: zh-CN` / `::: en` 容器块与基于 CSS `lang` 的显隐切换）收口为 `valaxy.config.ts` 中的显式特性开关 `features.cssI18n`：

- **v1.x 默认值**：`true`（保持对已有双语博客的向后兼容）。
- **v2.0 计划默认值**：`false`（变为面向博客按需启用；届时独立标题或原生 HTML 也需显式标记 `data-valaxy-i18n`，`::: <lang>` 容器块会自动附加该属性）。

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  features: {
    // 纯单语站点或分路径多语言文档站建议设为 `false`。
    // 若博客依赖 `::: zh-CN` / `::: en`，可提前显式设为 `true` 以便平滑升级至 v2.0。
    cssI18n: false,
  },
})
```

本次收口同步带来以下行为改进：

- **按配置语言动态作用域化**：不再硬编码 `zh-CN` 与 `en`，而是根据 `siteConfig.languages` 与 `markdown.container.languages` 动态生成样式；未包含在站点语言列表中的普通外语 HTML 标注（如 `<span lang="ja">東京</span>`）会正常保留，不再被误隐藏。
- **保留匹配元素原生 `display`**：改用 `:not(...)` 隐藏非匹配元素，不再对匹配元素强行覆盖 `display: block` / `inline`（列表项、表格单元格、`flex` 容器等均保持原有布局）。
- **统一目录过滤与基础 i18n 隔离**：Theme Yun 与 Theme Press 共享同一套目录语言过滤；关闭 `features.cssI18n` 时，`$t()`、frontmatter 多语言对象、taxonomy i18n 及 Press 分路径 `locales` 均不受影响。

参见[国际化配置开关](/zh/guide/i18n#css-i18n-config)。

## v1.4.0 {#v140}

Valaxy 1.4.0 对以下两项变更作出兼容性例外。升级前请确认它们是否影响你的站点。

### CodePen 嵌入

Valaxy 1.4.0 移除了 `codepen: true` 和 `useCodePen()`。依赖该 frontmatter 开关的文章在迁移前只会显示原有嵌入占位内容。从 `valaxy` 导入 `useCodePen()` 的代码会构建失败。为受影响的文章选择一种嵌入方式，然后删除旧的 frontmatter 开关，并替换对该函数的调用。

1. **使用 `<CodePen>` 组件。** 安装 `valaxy-addon-components`，将 `addonComponents()` 加入 `valaxy.config.ts` 的 `addons`，然后在 Markdown 中使用组件。组件会自行加载嵌入脚本。参见[组件文档](/zh/guide/built-ins)。

   ```md
   <CodePen user="YunYouJun" id="WqXGpo" name="Margin Collapse" class="h-300px" />
   ```

2. **粘贴 CodePen 的 iframe。** 从 Pen 的 Embed 对话框复制 iframe 版本到 Markdown。这种方式无需安装 Valaxy 插件，也无需在文章页面加载嵌入脚本。参见 [CodePen iframe 文档](https://blog.codepen.io/docs/embeds/#iframe)。

   ```html
   <iframe
     src="https://codepen.io/YunYouJun/embed/WqXGpo"
     title="Margin Collapse"
     width="100%"
     height="300"
     loading="lazy"
   ></iframe>
   ```

如果希望保留已有的 `<p class="codepen">` 标记，按[脚本示例](/zh/guide/post#scripts)用 `useScriptTag()` 加载脚本。

### Yun 标题样式

`pageTitleClass` 和 `postTitleClass` 的类型由 `valaxy-theme-yun` 提供。仅加载 Valaxy 核心类型的项目会把它们当作通用自定义字段，失去这两个字段的专用补全和类型检查。Yun 接受 Markdown frontmatter 和 `site.config.ts` 的 `frontmatter` 中原有的字段名。脚手架中导入的 `UserThemeConfig` 已经加载 Yun 的声明。如果项目仅通过主题名称启用 Yun，请在 `env.d.ts` 等项目声明文件中添加 `import 'valaxy-theme-yun'`。

## v1.3.0 {#v130}

### 脚注预览与提示 {#footnote-previews-and-tooltips}

脚注预览现在统一使用 Reka UI。升级时请从站点配置中移除 `footnote.preview` 和 `floatingVue`。如果自定义内容仍使用 `v-tooltip`，请参考[从 Floating Vue 迁移](/zh/guide/markdown#从-floating-vue-迁移)，按需替换或显式注册。

### 浏览器端模板编译 {#browser-template-compilation}

`vue.browserTemplateCompilation` 现在默认为 `'lazy'`，HTML 摘要和解密模板在需要时才加载编译器。自定义模板字符串可用 [`ValaxyDynamicComponent`](/guide/custom/components#browser-template-compilation)。如果代码在浏览器里使用 Vue 的 `template` 选项或直接调用 `compile()`，请在 `valaxy.config.ts` 中设为 `true`。站点完全不需要在浏览器中编译模板时，可以设为 `false`。

## v1.0.0 {#v100}

v1.0.0 是首个稳定版本，包含若干破坏性变更，主要是移除长期已弃用的选项。大多数博客无需改动；若你使用过下列功能，请对照检查。

### Mermaid → `valaxy-addon-mermaid`

从 Valaxy **1.0.0-rc.16** 起，Mermaid 已迁移到官方可选插件 `valaxy-addon-mermaid`。使用图表的站点需要安装并启用；不使用的站点无需安装。原有 Markdown 代码块保持不变。

```bash
pnpm add valaxy@latest valaxy-addon-mermaid
```

```ts
// valaxy.config.ts
import { defineValaxyConfig } from 'valaxy'
import { addonMermaid } from 'valaxy-addon-mermaid'

export default defineValaxyConfig({
  addons: [addonMermaid()],
})
```

未启用时，Valaxy 检测到实际 Mermaid 代码块或旧 `setup/mermaid.ts` 会提示安装和配置方法，并保留源码显示。旧 setup 文件可继续使用，建议将 `defineMermaidSetup`、`MermaidOptions` 和 `MermaidSetup` 改从 addon 导入。

[Mermaid addon](/zh/addons/official/mermaid)

### Node.js：最低版本升至 `>=22.12.0` {#nodejs-version}

Valaxy 现在要求 Node.js `>=22.12.0`（此前为 `^18 || >=20`）。这是由 `unplugin-vue-markdown@32`（要求 Node `>=22`）与 Vite 8（`^20.19.0 || >=22.12.0`）共同决定的——在 Node 22 分支上最低需要 `22.12.0`。**不再支持 Node 18 与 20。** 更新前请先升级本地、CI 与部署环境的 Node 版本（见 [#710](https://github.com/YunYouJun/valaxy/pull/710)）。

### SSG：移除传统 `vite-ssg` 引擎 {#ssg-remove-vite-ssg}

基于 JSDOM 的 `vite-ssg` SSG 引擎已被移除（它在 pnpm 下损坏，详见 [#706](https://github.com/YunYouJun/valaxy/issues/706)）。现在只有单一的内置 Valaxy SSG 引擎。

- `--ssg-engine` 命令行参数与 `build.ssg.engine` 配置项均已移除——直接运行 `valaxy build --ssg` 即可。
- `vite.ssgOptions` 仍然支持，但形状改为 `ValaxySSGOptions`：`concurrency`、`includedRoutes`、`includeAllRoutes`、`onBeforePageRender`、`onPageRendered`、`onFinished`。`vite-ssg` 专属选项（`dirStyle`、`beastiesOptions`、`formatting`、`script`）不再存在。
- **Critical CSS 内联（beasties）已移除。** 首屏无样式闪烁改由 FOUC guard 处理（`build.foucGuard`）。
- 如需目录式输出（`/foo/index.html`），请用目录索引页（`pages/foo/index.md`）替代旧的 `dirStyle: 'nested'` 选项。

### 音乐播放器迁移至 `valaxy-addon-meting` {#music-player-addon}

内置的 `aplayer: true` frontmatter 开关不再加载音乐播放器。请安装并启用该插件：

```ts
// valaxy.config.ts
import { addonMeting } from 'valaxy-addon-meting'

export default defineValaxyConfig({
  addons: [addonMeting()],
})
```

行内播放器请使用插件提供的 `<MetingJs>` Vue 组件，它会加载所需脚本。原生 `<meting-js>` 标签只会在页面已经加载 MetingJS 时工作，例如启用 `addonMeting({ global: true })` 的全局播放器后。参见 [音乐播放器](/zh/guide/third-party#music-player)。

### 配置与 frontmatter 移除 {#config-frontmatter-removals}

- **顶层 `ignoreDeadLinks`** → 改用 `build.ignoreDeadLinks`。
- **`unocssPresets.uno`** → 改用 `unocssPresets.wind4`（自 wind3→wind4 迁移后它早已失效）。
- **frontmatter `color`**（标题颜色）已从核心类型移除。它属于主题范畴——`valaxy-theme-yun` 运行时仍读取它；建议改用 `pageTitleClass` / `postTitleClass`。

### SSR 全局对象 {#ssr-globals}

如果某个主题或插件依赖旧引擎的 JSDOM（它在 SSR 期间默默提供 `window` / `document` / `navigator`），请守护这些访问——当前引擎以纯字符串渲染、没有 DOM。参见 [SSR 兼容性](/zh/guide/ssr-compat)。

### 构建插件类型 {#build-plugin-types}

Valaxy 现在自行提供布局和多语言编译集成，以移除存在漏洞的花括号解析依赖。
虚拟模块类型已由 `valaxy/client` 提供。升级已有项目时，请从 `tsconfig.json` 的
`compilerOptions.types` 移除 `vite-plugin-vue-layouts-next/client` 和
`@intlify/unplugin-vue-i18n/messages`，保留 `vite/client` 与 `valaxy/client`。
布局选项、语言文件、SFC `<i18n>` 块和组件覆盖继续可用；新建项目已采用此配置。

## v0.21.0 {#v0210}

### 自行引入公共样式 {#自行引入公共样式}

主题开发者需要自行引入公共样式 `valaxy/client/styles/common/index.scss`。

参见 [引入默认样式](/zh/themes/write#引入默认样式)。
