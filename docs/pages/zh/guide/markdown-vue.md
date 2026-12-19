---
title: 在 Markdown 中使用 Vue
categories:
  - guide
end: false
---

普通交互直接写 `<DemoCounter />`。想让读者同时看到完整源码时，再使用 Valaxy 的 `demo` 代码块。其他 Markdown 阅读器通常会把它显示为包含组件名的代码块。

## 交互式示例 {#demo}

点击下方按钮几次，再点「重置」。展开「查看源码」可以复制这个组件的完整代码。

```demo
DemoCounter
```

把上面的源码保存为站点下的 `components/DemoCounter.vue`，在文章中写入以下三行即可复现。

````md
```demo
DemoCounter
```
````

`demo` 代码块只接受一个自动注册的 Vue 文件组件名，使用 PascalCase。Valaxy 会挂载这个组件，并公开展示对应的整个 `.vue` 文件。仅使用你信任且愿意公开的源码。每次重置都会重新挂载当前示例，模块级状态和本地存储会保留。

如果示例需要参数、插槽或多个组件，把它们组合在一个示例组件里。源码面板只展示这个入口文件。RSS、搜索和自动摘要不会展开示例，建议在正文中描述交互效果。

## 只嵌入组件 {#embed}

需要传入属性、监听事件或隐藏源码时，直接写 Vue 标签。将组件单独放一段，前后留空行。

```md
点击计数器试试看。

<DemoCounter />
```

站点的 `components/` 目录会[自动注册组件](/zh/guide/custom/components)。需要显式导入时，可以在文章的 frontmatter 后写一个 `<script setup>`。

```md
<script setup lang="ts">
import { ref } from 'vue'

const count = ref(0)
</script>

当前计数为 {{ count }}。

<button type="button" @click="count++">加一</button>
```

组件也会参与静态生成。将浏览器 API 的调用放在 `onMounted` 中，详见 [SSR 兼容指南](/zh/guide/ssr-compat)。

## 检查组件和示例 {#check}

在站点根目录运行以下命令，将路径换成自己的文章。

```sh
pnpm exec valaxy inspect --components --json
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json
```

- `demo-invalid` 表示格式错误。去掉标签、路径、扩展名或属性，只保留组件名。
- `demo-missing` 表示没有找到对应的 `.vue` 文件。检查大小写、自动导入目录和排除配置。仅通过 resolver 动态解析的组件可用本地组件包一层。

加上 `--vue`，本地 CLI 还会检查文章中直接使用的组件和示例入口。假设 `UserCard` 声明了必填的 `userId`，写成 `<UserCard :usr-id="1" />` 时会同时收到未知属性警告和缺少必填属性的错误。改成 `<UserCard :user-id="1" />` 即可。若要展示源码，用一个无需传参的示例组件包住它。

| 诊断代码 | 含义和处理方式 |
| --- | --- |
| `vue-unknown-component` | 未找到 PascalCase 组件。核对拼写建议、全局注册和自定义 resolver。 |
| `vue-missing-prop` | 缺少必填属性。根据提示传值，或给示例增加包装组件。 |
| `vue-prop-type` | 字面量与声明类型不符。检查 `expected`、`actual` 和可选的 `fix`。 |
| `vue-unknown-prop` | 未声明该属性。检查拼写，并确认是否有意透传给根元素。 |
| `vue-unknown-event` | 对照组件的 `events` 和监听器属性检查 `event`，确认是否有意透传。 |
| `vue-unknown-slot` | 对照组件的 `slots` 检查 `slot` 的拼写和大小写，确认是否动态转发。 |
| `vue-metadata-unavailable` | 无法解析组件类型。检查组件导入和站点的 `tsconfig.json`。 |

缺少必填属性或字面量类型不匹配会导致检查失败。检查支持字符串、数字、布尔值、`null` 以及简单的联合类型，如 `'small' | 'large'`。普通代码块、行内代码、变量和函数调用会跳过。使用对象形式的 `v-bind` 或动态参数时，该标签会跳过必填属性和类型检查。

例如，组件声明了事件 `saveItem` 和插槽 `icon`，可写 `@save-item.once="save"` 和 `<template #icon>`。误写为 `@saev` 或 `#icno` 会在对应行给出警告。用 `inspect --component <name> --json` 核对声明。

仅检查静态 `v-on`、`v-slot` 及其简写，包含组件自身和直接子级 `template` 上的显式插槽。跳过动态参数、监听器对象和 TypeScript DOM 类型中的原生事件。不推断回调参数或插槽作用域类型。这两类警告不会自动修复，也不会单独导致检查失败。

## 预览并修复属性绑定 {#fix-props}

假设 `UserCard` 声明了 `userId: number` 和 `active?: boolean`。`<UserCard user-id="3" active="false" />` 传入两个字符串。先预览诊断，再按需写入。

```sh
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json --fix-dry-run
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json --fix
```

修复后得到 `<UserCard :user-id="3" :active="false" />`。只有在原文位置明确、添加 `:` 后值符合声明类型时才会生成修复。像 `"003"` 这样带前导零的编号、无效枚举值和缺失的必填属性留给作者处理。若允许字符串，如 `number | string`，原值会保留。

`--fix-dry-run` 自动启用 Vue 静态检查。它和 `--fix` 共用编辑校验逻辑，预览不会写入文件，退出码仍反映原文的问题。每篇成功分析的文章都有 `fixPlan`。

- `path` 是入口文件。`edits` 按原文位置升序排列，包含诊断码、组件、属性、行列、原文和替换文本。`start` 和 `end` 是包含 Frontmatter 的原文件 UTF-16 偏移量，左闭右开。
- `manualDiagnostics` 是没有自动编辑方案的诊断数，包括共享片段的问题。诊断列表最多显示 100 条，编辑计划覆盖全部可修复项。
- 用 `--changed` 或 `--affected` 批量预览时，读取 `pages[].fixPlan`。确认后用 `--file` 逐篇执行 `--vue --fix`，命令会基于当前文件重新计算并复查。

## 浏览器运行时诊断 {#runtime}

在可信的本地站点中安装可选的 Playwright 和 Chromium。已安装 `@playwright/test` 的项目可跳过第一条命令。

```sh
pnpm add -D playwright
pnpm exec playwright install chromium
pnpm exec valaxy dev
```

在另一终端执行检查，端口以开发服务器实际输出为准。传入本地服务的源地址，路径和部署前缀由 Valaxy 根据文章路由补全。

```sh
pnpm exec valaxy check --file pages/posts/hello-valaxy.md --runtime http://localhost:4859 --json
pnpm exec valaxy check --changed --fix-dry-run --runtime http://localhost:4859 --json
```

`runtimeUrls` 记录检查的地址。每条路由使用独立的 Chromium 上下文，等待 Vue 挂载和随后两帧。控制台诊断有时包含浏览器脚本位置 `source`，与 Markdown 的 `file`、`line` 分开。检查执行站点代码，分享输出前请检查控制台消息中的私有信息。

| 诊断码 | 含义 |
| --- | --- |
| `runtime-exception` | 页面抛出未捕获的异常。 |
| `runtime-console` | 控制台报错，包括加载资源失败。 |
| `runtime-vue-warning` | Vue 或水合警告，仅警告不会导致失败。 |
| `runtime-http` | 页面文档返回异常 HTTP 状态。 |
| `runtime-navigation` | 导航或挂载失败，或跳转到了其他路径。 |

默认检查不启动浏览器。`--runtime` 不能与 `--fix` 同用。初次挂载检查不会点击按钮、等待所有异步请求或滚动到懒加载区域，仍需单独测试这些交互。
