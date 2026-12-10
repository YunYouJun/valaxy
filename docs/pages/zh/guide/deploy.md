---
title: 部署
categories:
  - getting-started
top: 99
---

Valaxy 的部署非常简单，我们推荐你直接通过第三方的 CI 构建并托管到任意平台。


## 自行部署 {#manual-deployment}


::: code-group

```bash [pnpm]
pnpm run build
```

```bash [yarn]
yarn build
```

```bash [npm]
npm run build
```

:::


执行 `build` 命令构建，`dist` 文件夹为构建后的内容。

SSG 会遵守 Node 的堆内存限制。在总内存为 4 GiB 的构建环境中，可先将堆设为 1.5 GiB，为打包器和其他进程留出空间：

```bash
NODE_OPTIONS=--max-old-space-size=1536 pnpm build
```

## 部署到子路径 {#deploy-under-base-path}

当站点部署在域名的子路径下时，请配置 Vite 的 `base`，并保留开头和结尾的 `/`。`siteConfig.url` 表示站点的规范 URL，不能代替资源路径的 `base`。例如，GitHub Pages 项目站点 `https://user.github.io/repo/` 应配置为：

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  siteConfig: {
    url: 'https://user.github.io/repo/',
  },
  vite: {
    base: '/repo/',
  },
})
```

从 Valaxy v1.0.0-rc.4 开始，这部分行为默认与 VitePress 对齐，不需要额外开启兼容开关。Vite 最终解析出的 `base` 会共享给页面、摘要/路由和本地搜索使用的 Markdown 渲染器。

Markdown 中的根绝对链接和静态资源会自动适配 `base`：

```md
[指南](/guide/)
![Logo](/logo.png)
[下载 PDF](/manual.pdf)
```

Vue 组件或主题配置中的动态 URL 请使用 `withBase()`：

```vue
<script setup lang="ts">
import { withBase } from 'valaxy'

const logo = '/logo.png'
</script>

<template>
  <img :src="withBase(logo)" alt="Logo">
</template>
```

Markdown 页面与文件链接会直接补上 `base`；Markdown 图片则会进入 Vue/Vite 静态资源处理链路，由它在最终产物中为根绝对 public 资源应用 `base`。

外部 URL 和相对路径不会被修改。原生 HTML `<a>` 链接也保持原样，以便显式链接到 `base` 之外的位置；原生 HTML 图片仍可能由 Vue/Vite 转换。



## 页面地址 {#urls}

`pages/posts/hello.md` 会写成 `dist/posts/hello.html`，规范地址是 `/posts/hello`。构建还会把同一份 HTML 复制到 `dist/posts/hello/index.html`，让按目录索引查找的静态托管也能通过 `/posts/hello/` 打开同一页。

`pages/about/index.md` 对应目录地址 `/about/`（在会把目录索引映射到短地址的托管上，`/about` 同样可用）。两个地址同时存在时，sitemap 使用 `/about/`。

`pages/404.md` 会构建为 `404.html`，供托管平台响应未知路径。Valaxy 不会把它列入 sitemap，也不会复制成 `404/index.html`。如果托管平台把 `/404` 或 `/404/` 直接映射到 `404.html`，请在托管层为这些请求配置 HTTP 404 状态码。

sitemap 使用 `siteConfig.url` 指定的绝对地址，并保留部署子路径。页面有 `updated` 或 `date` 时，对应条目会带上 `lastmod`。标记为 `noindex` 的页面（404，以及生成的 `/page/2` 分页；把 `siteConfig.seo.pagination` 设为 `'index'` 时分页除外）不会列入。可以添加 `public/robots.txt` 来自定义抓取规则和 sitemap 链接。

Valaxy 现在根据实际渲染的路由生成 sitemap。以前的 `vite-ssg-sitemap` 会扫描输出目录，可能把 `about.html` 和 `about/index.html` 都转换成 `/about`，于是同一个网址会被列两次。现在直接读取每个渲染页面的 canonical 标签，既能让 sitemap 与页面声明的网址一致，也能保留静态托管所需的两份 HTML。

可以在页面的 frontmatter 里用 `canonical` 同时指定页面的规范链接和 sitemap 条目。`/posts/original` 这样的站点相对地址会拼到 `siteConfig.url` 下。如果 canonical 指向其他站点，页面仍保留这个链接，但不会列入本站 sitemap。

## 第三方部署 {#third-party-deployment}


::: tip


第三方部署的各配置文件已内置在 Valaxy 的初始化模版项目中，您可以按需使用。

如果部署失败，推荐您先在本地通过 `npm run build` 检查潜在的构建错误。



:::

### GitHub Pages {#github-pages}

<BrandIcon icon="i-logos:github-icon" link="https://pages.github.com/" />

::: tip


名为 `你的用户名.github.io` 的仓库会部署在根路径 `/`，无需额外设置 `base`。其他仓库名也可以作为项目站点部署，请按照上文配置 `base: '/仓库名/'`。



:::

::: details .github/workflows/gh-pages.yml
<<< @/../packages/create-valaxy/template-blog/.github/workflows/gh-pages.yml
:::

在使用 `pnpm create valaxy` 创建模版项目时，已内置文件[`.github/workflows/gh-pages.yml`](https://github.com/YunYouJun/valaxy/blob/main/packages/create-valaxy/template-blog/.github/workflows/gh-pages.yml) 以实现 GitHub Actions 的自动部署工作流。

- 将项目推送到 GitHub 仓库。
- 打开 `Settings` -> `Pages`，将 Pages 的源选择为 `GitHub Actions`。

工作流使用 Node.js LTS 和 `package.json` 的 `packageManager` 字段固定的 pnpm 版本，安装依赖并执行 `pnpm run build`，再通过 GitHub 官方的 Pages Actions 发布 `dist` 目录，包括 `.well-known/` 等隐藏资源。工作流令牌只需要 `contents: read`、`pages: write` 和 `id-token: write`。选择源之后，如果第一次运行没有发布站点，请重新运行该工作流。

> 注意修改 `gh-pages.yml` 中的 `on.push.branches` 为你源代码所在的分支，默认包含 `main`。



### Netlify {#netlify}

<BrandIcon icon="i-logos:netlify-icon" link="https://www.netlify.com/" />

已内置 `netlify.toml`。

- 连接 GitHub 仓库，可自动部署。


### Vercel {#vercel}

<BrandIcon icon="i-logos:vercel-icon" link="https://vercel.com/" />


对于已有的 Valaxy 博客，在开始部署之前，您需要先对您博客的 `vercel.json` 进行修改以便[启用 `cleanUrls` 支持](https://vercel.com/docs/projects/project-configuration#cleanurls)：

```json [vercel.json]
{
  "cleanUrls": true
}
```

对于新创建的 Valaxy 博客，您只需要直接进行接下来的步骤即可。

- 在 Vercel 的 Dashboard 上，点击 `Add New...`，随后点击 `Project` 新建一个项目。
- 在左侧选择要部署的仓库，点击 `Import`，随后将 `Framework Preset` 设置为 `Other` 并更改 `Build and Output Settings`。
- 将 `Output Directory` 设置为 `dist` 后，点击 `Deploy`。
- 等待屏幕上撒下彩带后访问即可。


::: details netlify.toml
<<< @/../packages/create-valaxy/template-blog/netlify.toml
:::

### Cloudflare Pages {#cloudflare-pages}

<BrandIcon icon="i-logos:cloudflare-icon" link="https://pages.cloudflare.com/" />


- 登录你的 [Cloudflare](https://www.cloudflare-cn.com/) 账号，从侧边栏导航至 “Workers 和 Pages” 页面。
- 点击 `创建项目`、`连接到 Git`，选择你的 GitHub 或者 GitLab 仓库，并点击 `开始设置`。
- 选择你的部署分支。
- 将 `构建命令` 设置为 `pnpm build` 。
- 将 `构建输出目录` 设置为 `dist` 。
- 点击 `保存并部署`。


### Floo {#floo}

[Floo](https://getfloo.com/) 是为智能体运行生产环境 Web 应用的平台，提供托管、Postgres、登录、定时任务与文件存储，并通过其 [MCP 服务器](https://getfloo.com/docs/guides/mcp) 与 API 管理。Valaxy 构建后是纯静态产物，因此可以像部署到其他静态托管一样部署到 Floo。

- 先在本地执行 `pnpm run build`，确认 `dist` 中有构建产物。
- 让你的智能体为站点创建一个 Floo 应用，或自行创建，并指向本项目。
- 将构建命令设置为 `pnpm run build`，输出目录设置为 `dist`。
- 部署后，将 `siteConfig.url` 改为部署后的地址并重新构建，使规范链接与 sitemap 使用正确地址。

Valaxy 已同时生成 `posts/hello.html` 与 `posts/hello/index.html`（见[页面地址](#urls)），并将 `pages/404.md` 构建为 `404.html`，因此干净地址与 404 页面在 Floo 上无需额外配置即可工作。

### Nginx {#nginx}

> [Nginx Docs](https://nginx.org/en/docs/)


下面是一个 Nginx 服务器块配置示例 `nginx.conf`。此配置包括对基于文本的常见资源的 gzip 压缩、使用适当缓存头为 Valaxy 站点静态文件提供服务的规则以及处理 `cleanUrls: true` 的方法。



::: details nginx.conf

```nginx [nginx.conf]
server {
    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss text/javascript;

    listen 80;
    server_name _;
    index index.html;

    location / {
        # content location
        # root /app;
        root /usr/share/nginx/html;

        # exact matches -> reverse clean urls -> folders -> not found
        try_files $uri $uri.html $uri/ =404;

        # non existent pages
        error_page 404 /404.html;

        # a folder without index.html raises 403 in this setup
        error_page 403 /404.html;

        # adjust caching headers
        # files in the assets folder have hashes filenames
        location ~* ^/assets/ {
            expires 1y;
            add_header Cache-Control "public, immutable";
        }
    }
}
```

:::


本配置默认已构建的 Valaxy 站点位于服务器上的 `/usr/share/nginx/html` 目录中。如果站点文件位于其他位置，请相应调整 `root` 指令。



### Docker {#docker}

> [Docker Docs](https://docs.docker.com/)


下面是一个 Dockerfile 示例，用于构建 Valaxy 站点并将其部署到 Nginx 服务器中。

请参考 Nginx 部分配置 `nginx.conf`，并将其放置于 `Dockerfile` 同一目录下。



::: details Dockerfile

```Dockerfile [Dockerfile]
FROM node:22.12-alpine as build-stage

WORKDIR /app
RUN corepack enable

COPY .npmrc package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.pnpm-store \
    pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

FROM nginx:stable-alpine as production-stage

COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build-stage /app/dist /usr/share/nginx/html
EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
```

:::

### 其他 {#others}


<BrandIcon class="text-xl!" icon="i-simple-icons-render" link="https://render.com/" />

你还可以使用 [Render](https://render.com/) 等进行托管。



::: tip


Valaxy 与 VitePress 同样是静态站点。你也可以参考 [VitePress 部署指南](https://vitepress.dev/zh/guide/deploy) 进行部署。


:::
