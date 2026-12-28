---
title: CMS 集成
categories:
  - third
end: false
---

## 发现本地内容 {#discovery}

v1 只描述 Markdown 内容。站点和主题的 TypeScript 配置保持只读，保存、冲突处理和发布由客户端负责。

CMS、编辑器和 AI 助手可在站点根目录运行以下只读查询。每次选择一个目标，先检查返回的 `version`。当前版本为 `1`，请忽略未知的新增字段，遇到不支持的版本时停止自动编辑。

```sh
pnpm exec valaxy inspect --capabilities --json
pnpm exec valaxy inspect --schema --json
pnpm exec valaxy inspect --collections --json
```

- `capabilities` 提供站点语言、发布规则、推荐内容格式和 `inspect`、`check` 支持的操作。操作名表示 CLI 支持该功能。Git、浏览器等运行条件仍需单独满足。
- `schema` 是可直接用于表单的 JSON Schema（2020-12），描述常用 Frontmatter 字段。所有字段可选。编辑时保留未知字段和 Markdown 正文，保存后用 [`check --file`](/zh/guide/commands#inspect-check) 复查日期、路由等站点规则。
- `collections[].files` 列出相对站点根目录的 Markdown 文件。每个文件只出现一次。`posts` 对应 `pages/posts/`，`collections/<目录>` 对应专栏目录，其余文件归入 `pages`。即使暂时没有内容，也保留 `posts` 和 `pages` 两组。分组依据源文件路径，具体预览路由用 `inspect --file` 查询。

`check --file` 会按字段报告类型错误。将 `lang`、`cover` 写成字符串，`toc`、`comment` 写成不带引号的布尔值。`tags` 支持单个字符串或一维字符串数组。`categories` 还支持用子数组表示分类路径，例如 `[[Web, Vue], Tools]`。

`title` 可以是字符串或非空的语言到文本的映射，如 `{ en: Hello, zh-CN: 你好 }`。`inspect --file` 的 `metadata.title` 按站点默认语言取值，缺少翻译时回退到首项。编辑时读取原始字段，避免用单个显示值覆盖其他翻译。[查看 Codex 编辑示例](/zh/guide/work-with-ai#content-cli)。

`--schema` 不读取站点配置。其余两项会解析本地项目配置，仅在可信项目中运行。查询不运行 Content Loader，也不导入专栏的 `index.ts`。文件清单遵循发布路径和路由排除规则，不包含生成的页面，但可能包含草稿、隐藏和加密文章的路径，请勿直接公开。

## 在独立 CMS 中编辑和预览 {#round-trip}

云栈桌面端在用户授权并启动真实站点预览后，从项目安装的 Valaxy 读取发现信息。已有站点实例的 Node 客户端可以复用解析好的配置，一次获取与三个命令相同的 v1 数据。

```ts
import * as valaxy from 'valaxy'

if (typeof valaxy.discoverContent === 'function') {
  const { version, capabilities, schema, collections } = await valaxy.discoverContent(app.options)
}
```

云栈只对清单内的文章补充描述、目录、评论和站点语言选项，优先使用显式 CMS 配置。未启动预览或旧版 Valaxy 缺少此接口时，仍可用本地表单编辑。以下是通用接入建议。

| Valaxy 输出 | CMS 用法 |
| --- | --- |
| `capabilities.format`、`capabilities.frontmatter` | 选择 Markdown 和 YAML 编解码器。 |
| `collections` 中的 `posts` | 用 `path` 设置集合根目录，用 `files` 选择站点相对路径，不再拼接根目录。 |
| `schema` | 将响应中的 `schema` 对象交给校验器，只校验解析后的 Frontmatter。 |

例如，把 `draft` 写成字符串 `"false"` 应在保存前得到 `/draft` 类型错误。改成布尔值后，编辑字段和正文并预览草稿。内容预览可用占位符表示 Vue 组件。

1. 打开文章时记录原始文件版本。若 `capabilities.revision` 为 `sha256`，用完整 UTF-8 源文件计算 SHA-256 小写十六进制值，保留 BOM、换行、注释和正文。它应与 `inspect --file` 的 `revision` 一致。
2. 保存时由 CMS 校验旧版本，发生冲突时保留草稿并重新读取。Valaxy 不锁定或写入 CMS 文档。
3. 保存后运行 `check --file <路径> --vue --json`，核对 `ok` 和 `page.revision`。版本缺失或与保存结果不符时，不要沿用这次检查。批量结果对应 `pages[].revision`。
4. 若 `capabilities.check` 包含 `fix-dry-run`，可用 [修复预览](/zh/guide/markdown-vue#fix-props) 展示 `fixPlan.edits`。用户确认后再次核对入口版本，版本变化时丢弃计划。应用已确认的修改后重新检查。
5. 按 `page.routes[].previewPath` 打开已授权的本地站点，验证标题、正文和组件交互。可用 [`--runtime`](/zh/guide/markdown-vue#runtime) 检查首次挂载。

版本只覆盖入口文件。共享片段或组件变更时仍需 [反查受影响的文章](/zh/guide/markdown-includes#affected)。公开只读 MCP 不返回文件版本。

## Content Loader <PressExperimentalBadge /> {#介绍}

Content Loader 的 API 可能会在后续版本中变化。

Valaxy 支持通过 **Content Loader** 从外部 CMS 平台获取内容。Content Loader 在 Vite 启动之前运行，将远程内容写入 `.md` 文件，并自动集成到路由和 Markdown 处理管道中。

这意味着：

- 来自 CMS 的内容与本地 `.md` 文件享有相同的功能（路由、搜索、RSS 等）
- 无需修改主题或布局
- 支持增量缓存，只更新变化的内容

## 工作原理

1. Content Loader 在 Vite 服务器/构建启动 **之前** 运行
2. 每个 Loader 从外部 CMS 获取内容，返回 `ContentItem[]`
3. 内容被写入 `.valaxy/content/pages/` 目录下的 `.md` 文件
4. 这些文件被 vue-router 的文件路由系统自动发现
5. 现有的 Markdown 处理、搜索索引和 RSS 生成等功能无需修改即可工作

## 定义 Content Loader

使用 `defineContentLoader()` 创建一个 Content Loader：

```ts [loaders/my-cms.ts]
import { defineContentLoader } from 'valaxy'

export default defineContentLoader({
  name: 'my-cms',
  async load(ctx) {
    // 从 CMS API 获取内容
    const response = await fetch('https://api.my-cms.com/posts')
    const posts = await response.json()

    return posts.map(post => ({
      path: `posts/${post.slug}.md`,
      content: [
        '---',
        `title: ${post.title}`,
        `date: ${post.publishedAt}`,
        '---',
        '',
        post.body,
      ].join('\n'),
    }))
  },
  // 可选：开发模式下每 30 秒轮询一次
  devPollInterval: 30000,
})
```

## 配置

在 `valaxy.config.ts` 中注册 Content Loader：

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'
import myCmsLoader from './loaders/my-cms'

export default defineValaxyConfig({
  loaders: [myCmsLoader],
})
```

### 通过插件使用

部分 Valaxy 插件会自动提供 Content Loader。使用这类插件时，无需手动配置 `loaders` —— 插件的 `setup()` 函数会自动注入 Loader：

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'
import { addonFeishu } from 'valaxy-addon-feishu'

export default defineValaxyConfig({
  addons: [
    addonFeishu({
      appId: process.env.FEISHU_APP_ID,
      appSecret: process.env.FEISHU_APP_SECRET,
      spaceId: 'your-wiki-space-id',
    }),
  ],
})
```

## API 参考

### ContentItem

表示一个从外部来源获取的内容项。

### ContentLoaderContext

传递给 `load()` 函数的上下文对象。

### ContentLoader

完整的 Loader 定义接口。

```ts
interface ContentItem {
  /** 相对于 pages/ 的路由路径，例如 'posts/my-post.md'。必须以 .md 结尾 */
  path: string
  /** 完整的 markdown 内容，包含 YAML frontmatter */
  content: string
  /** 可选的摘要值，用于增量缓存（未变化则跳过写入） */
  digest?: string
}

interface ContentLoaderContext {
  node: ValaxyNode
  /** .valaxy/content/ */
  cacheDir: string
  mode: 'dev' | 'build'
}

interface ContentLoader {
  name: string
  load: (ctx: ContentLoaderContext) => Promise<ContentItem[]> | ContentItem[]
  /** 开发模式轮询间隔（毫秒），undefined 表示不轮询 */
  devPollInterval?: number
  /** 写入缓存前的逐项转换 */
  transform?: (item: ContentItem) => ContentItem | Promise<ContentItem>
}
```

## 开发模式轮询

设置 `devPollInterval`（毫秒）后，Loader 会在开发模式下定期重新获取内容。这对于在编辑 CMS 内容时实现近实时预览非常有用。

```ts
defineContentLoader({
  name: 'my-cms',
  load: async (ctx) => { /* ... */ },
  devPollInterval: 60000, // 每 60 秒重新获取
})
```

::: tip
轮询仅在开发模式下生效。构建模式下只会获取一次内容。
:::

## 增量缓存

Content Loader 使用基于 digest 的增量缓存机制：

- 每个内容项的 MD5 摘要被记录在 manifest 文件中
- 下次加载时，如果摘要未变化，则跳过写入
- 不再存在于 Loader 输出中的旧文件会被自动清理
- 你也可以在 `ContentItem` 中提供自定义 `digest`（例如使用 CMS 的 revision ID）

## Transform

使用 `transform` 在写入文件之前对每个内容项进行转换：

```ts
defineContentLoader({
  name: 'my-cms',
  async load(ctx) { /* ... */ },
  transform(item) {
    // 为每篇文章添加页脚
    return {
      ...item,
      content: `${item.content}\n\n---\n\nFetched from My CMS`,
    }
  },
})
```

## Hooks

Content Loader 提供了两个生命周期钩子：

| Hook | 描述 |
| --- | --- |
| `content:before-load` <PressExperimentalBadge /> | 在所有 Content Loader 开始获取之前触发 |
| `content:loaded` <PressExperimentalBadge /> | 在所有 Content Loader 完成之后触发 |

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  hooks: {
    'content:before-load': () => {
      console.log('Content loading started...')
    },
    'content:loaded': () => {
      console.log('Content loading finished!')
    },
  },
})
```

## 集成插件

以下 Valaxy 插件使用 Content Loader 集成了具体的 CMS 平台：

- [valaxy-addon-feishu](https://github.com/YunYouJun/valaxy/tree/main/packages/valaxy-addon-feishu) <PressExperimentalBadge /> — 从飞书/Lark 文档获取内容

## 参考

- [VitePress CMS 指南](https://vitepress.dev/guide/cms) — VitePress 的类似功能
- [GitHub Issue #294](https://github.com/YunYouJun/valaxy/issues/294) — Content Loader 的设计讨论
