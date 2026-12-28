---
title: 命令行
categories:
  - guide
top: 99
---

Valaxy 内置了辅助命令行，你可使用 `valaxy` 或缩写 `vala` 来执行以下命令。


```bash
valaxy [args]

Commands:
  valaxy [root]        Start a local server for Valaxy                 [default]
  valaxy build [root]  build your blog to static content
  valaxy rss [root]    generate rss feed
  valaxy new <title>   Draft a new post
  valaxy inspect [root]  Inspect content conventions, articles or auto-imported components
  valaxy check [root]    Check a Markdown page and its demo references
  valaxy debug         Display debug information for your Valaxy project

Positionals:
  root  root folder of your source files                 [string] [default: "."]

Options:
  -p, --port     port                                                   [number]
  -o, --open     open in browser                      [boolean] [default: false]
      --remote   listen public host and enable remote control
                                                       [boolean] [default: true]
      --log      log level
         [string] [choices: "error", "warn", "info", "silent"] [default: "info"]
  -h, --help     Show help                                             [boolean]
  -v, --version  Show version number                                   [boolean]
```

## 使用 {#usage}


### 局部使用 {#local}


你可以在项目的 `package.json` 中配置快捷脚本。（**推荐**）


```json
{
  "scripts": {
    "build": "npm run build:ssg",
    "build:spa": "valaxy build",
    "build:ssg": "valaxy build --ssg",
    "dev": "valaxy dev",
    "new": "valaxy new",
    "rss": "valaxy rss"
  }
}
```

譬如通过 `npm run dev` 启动项目，通过 `npm run build` 可以在构建生成 ssg 站点后，再构建 RSS 源。
通过 `pnpm new post-title` 在 `posts` 文件夹下新建一个名为 `post-title` 的文章。


### 全局安装 {#global}


你也可以全局安装 valaxy 以在全局使用 `valaxy` 命令。（**非必须**）


```bash
pnpm add -g valaxy
```

## 常用命令 {#useful-commands}

### 桌面客户端

`valaxy app [path]` 转交给独立安装的 `yunzhan app [path]`，不加载项目配置。从 `1.0.0-rc.16` 起提供此命令。[下载云栈桌面版](https://cms.yunle.fun/download)，CLI 安装方法见 [客户端](/zh/ecosystem/client)。



- `valaxy .`: 启动 Valaxy，默认目录为当前目录（`.` 可不写）
- `valaxy rss`: 自动生成 RSS
- `valaxy build`: 默认采用 Vite 构建 SPA 应用
- `valaxy build --ssg`: 构建静态页面站点（内存友好，推荐），使用 Valaxy 内置 SSG 引擎
- `valaxy debug --plain`: 输出可粘贴到 Issue 的环境与项目信息



## 查询组件与检查文章 {#inspect-check}

每次 `inspect` 只选择一个查询目标。使用 [`--schema`、`--collections`、`--capabilities`](/zh/guide/third-party/cms#discovery) 查询 Frontmatter 结构、文章清单和站点能力。

在站点根目录运行以下命令，无需启动开发服务器或 MCP。将示例路径换成你的文章路径。

```sh
pnpm exec valaxy inspect --components --json
pnpm exec valaxy inspect --component ValaxyCover --json
pnpm exec valaxy inspect --file pages/posts/hello-valaxy.md --json
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json
```

- `inspect --components` 列出[自动导入名和来源文件](/zh/guide/custom/components#component-source)。
- `inspect --component ValaxyCover` 按注册名查询单个 Vue 组件的 [props、事件和插槽](/zh/guide/custom/components#component-api)。
- `inspect --component HelloValaxyCover --examples --json` 在组件 API 中附加最多 5 个[文章用例](/zh/guide/custom/components#component-examples)。
- `inspect --file` 返回页面路由、预览路径、公开元数据和[直接及嵌套引用](/zh/guide/markdown-includes#check)的文件路径（`dependencies`）。
- `inspect --affected <path>` [反查引用片段或 Vue 组件的文章](/zh/guide/markdown-includes#affected)。用 `check --affected <path> --vue` 批量检查，路径相对站点根目录。
- `check --file` 检查元数据、路由、布局、本地链接、图片和 [Demo 引用](/zh/guide/markdown-vue#check)。出现错误时退出码为 1，只有警告时为 0。加上 `--vue` 可检查自动导入的组件名、必填属性和未声明的属性。还会检查静态属性和简单绑定字面量的类型。
- `check --fix-dry-run` [预览结构化编辑计划](/zh/guide/markdown-vue#fix-props)，自动启用 Vue 检查。
- `check --runtime http://localhost:4859` 使用可选的 Playwright [检查浏览器挂载和控制台](/zh/guide/markdown-vue#runtime)。两项均支持 `--file`、`--affected` 和 `--changed`，不能与 `--fix` 同用。
- `check --vue --fix --file pages/posts/hello-valaxy.md --json` 写入可确定的数值和布尔绑定，随后重新检查。先去掉 `--fix` 预览[具体改动](/zh/guide/markdown-vue#fix-props)。

本地 `inspect --file` 返回 `revision`，可与 `check --file` 的 `page.revision` 对比，确认[检查对应的文章版本](/zh/guide/third-party/cms#round-trip)。

`--file` 相对站点根目录解析。例如在站点外可运行 `valaxy check ./blog --file pages/posts/hello-valaxy.md`。省略 `--json` 可阅读文本诊断。参阅[与 AI 协作](/zh/guide/work-with-ai#content-cli)了解如何处理检查结果。

## 按 Git 变更检查文章 {#changed}

```sh
pnpm exec valaxy check --changed --vue --json
pnpm exec valaxy check --changed --base HEAD~1 --vue --json
```

第一条命令读取站点根目录下已暂存、未暂存和未跟踪的文件，跳过被 Git 忽略的未跟踪文件。检查使用磁盘上的当前内容。第二条命令将当前工作树与指定提交比较，也包含未跟踪文件。CI 中请确保已拉取基准提交。缺少 Git 仓库或指定提交时命令失败。

`changed` 列出站点内的变更路径。Valaxy 根据[文章入口、片段引用和组件用法](/zh/guide/markdown-includes#affected)筛选文章，每篇只检查一次。`pages[].references[].target` 标明触发检查的路径。CSS、配置、普通链接和 Vue 内部依赖的变化不会单独触发关联文章检查。

删除或重命名 Vue 文件后，旧文件可能已不在组件注册表中。`fallback` 会列出这些路径，此时复查所有符合条件的 Markdown 入口，包括被 Git 忽略但仍参与发布的文章。批量检查不能与 `--file`、`--affected` 或 `--fix` 同用。

## SSG 引擎 {#ssg-engines}



Valaxy 使用内置的 SSG（Static Site Generation）引擎（Vue SSR + 纯字符串渲染，无 JSDOM），通过 `valaxy build --ssg` 生成静态页面。

::: tip
基于 JSDOM 的传统 `vite-ssg` 引擎已在 **v1.0 中移除**（它在 pnpm 下损坏，详见 [#706](https://github.com/YunYouJun/valaxy/issues/706)）。现在只有单一引擎，无需 `--ssg-engine` 参数。
:::

### 工作原理 {#how-it-works}

Valaxy SSG 引擎分为三个阶段：

1. **Client Build** — 使用 Vite 构建客户端产物（启用 `ssrManifest`）
2. **Server Build** — 构建 SSR 入口（`entry-ssr.ts`），生成可在 Node.js 中执行的渲染函数
3. **Render** — 加载 SSR 入口，遍历路由，调用 Vue 的 `renderToString` 生成 HTML，通过纯字符串替换注入 `<head>` 标签、preload 链接和初始状态，写入磁盘

由于不依赖 JSDOM，每页渲染的内存开销极低，因此可以使用更高的并发数（默认 20），整体构建速度更快且更稳定。首屏无样式闪烁由 [FOUC guard](../config/extend) 处理，而非 Critical CSS 内联。



### 文章 {#posts}



- `valaxy new <title>`: 在 `pages/posts` 目录下新建标题为 `title` 的帖子（.md）
  - `-f` 以文件夹的形式创建。

譬如：

- `valaxy new your-first-post`，将会在 `pages/posts` 下自动新建 `your-first-post.md` 文件，并附带日期。
- `valaxy new -f your-first-post`，将会在 `pages/posts` 下自动新建 `your-first-post/index.md` 文件。

> 你觉得还可以有其他更常用、更好用的命令？没问题，尽管来 [Issues](https://github.com/YunYouJun/valaxy/issues) 反馈吧！


- [自定义文章模板](/zh/guide/custom/templates)

### 插件命令 {#addon-commands}

已启用的插件可以在根据包名生成的命名空间下提供命令。例如，通过 `addonMoments()` 配置 `valaxy-addon-moments` 后：

```bash
valaxy moments new [title]
valaxy moments --help
```

插件命令仅在调用时从当前项目解析，因此全局 `valaxy --help` 只展示核心命令。插件不能覆盖核心命令，也不能与另一个已启用插件的命令重名。

#### 注册 `extendCli` 钩子 <PressExperimentalBadge /> {#extend-cli}

插件作者可通过 `defineValaxyAddon` 返回值中的 `extendCli` 钩子注册子命令。Valaxy 会根据包名生成根命名空间，并传入已经限制在该命名空间下的 CLI：

```ts
export const addonMoments = defineValaxyAddon(() => ({
  name: 'valaxy-addon-moments',
  extendCli(cli, { userRoot }) {
    cli.command('new [title]', 'Draft a new moment', () => {}, ({ title }) => {
      // 在 userRoot 下创建动态。
    })
  },
}))
```

CLI 钩子要求使用推荐的工厂/对象形式配置插件，例如 `addonMoments()`；字符串插件配置不携带 Node 钩子。

## FAQ {#faq}

### 控制台开发时日志太少，构建时日志太多？ {#more-logs-when-developing-and-less-when-building}



- 开发与（`valaxy`）构建（`valaxy build`）时默认日志等级为 `info`
- 可选项：['error', 'warn', 'info', 'silent']

您可以通过设置日志等级控制。

譬如 `valaxy build --log=warn`。


### 怀念 Hexo 的 `hexo deploy`? {#miss-hexo-deploy-from-hexo}



在创建 Valaxy 项目时，已内置了 `.github/workflows/gh-pages.yml`，在推送至 GitHub 时，会自动构建并部署到 GitHub Pages。

如果你仅想部署 `gh-pages` 分支，并且真的很想使用 `deploy`。
你也可以安装 `pnpm add -D gh-pages`，并在项目的 `package.json` 中配置快捷脚本。

```json
{
  "scripts": {
    "deploy": "valaxy build && gh-pages -d dist"
  },
  "devDependencies": {
    "gh-pages": "latest"
  }
}
```
