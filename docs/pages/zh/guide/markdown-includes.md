---
title: 拆分与复用文章片段
description: 用 Markdown 引用拆分长文，复用交互式示例，并定位嵌套片段中的错误。
categories:
  - guide
end: false
---

长文可以保留一个网址，同时把章节、安装步骤或示例拆到不同文件。把标题、日期和其他 frontmatter 留在 `pages/` 下的入口文章里。共享片段只写正文，放在站点根目录的 `snippets/` 下，避免单独生成路由。

## 在两篇文章中复用一个示例

在需要展示示例的文章里各写一行，前后留空行。

```md
<!-- @include: @/snippets/article/interaction.md -->
```

`@/` 从站点根目录开始。片段还可以引用其他片段，`./` 和 `../` 从当前写下引用的文件所在目录开始计算。这两个文件就是本页使用的源码。

```md [snippets/article/interaction.md]
<!-- @include: ./counter.md{2,4} -->
```

````md [snippets/article/counter.md]
<!-- Reuse just the demo below. -->
```demo
DemoCounter
```
````

本页实际引用的效果如下。复用时请先准备好 [DemoCounter 组件](/zh/guide/markdown-vue#demo)。

<!-- @include: @/snippets/article/interaction.md -->

`{2,4}` 选取原文件的第 2 至 4 行，包含两端。`{2,}` 从第 2 行取到末尾，`{,4}` 从开头取到第 4 行。省略范围即可复用整个文件。经常调整内容的章节建议单独存文件，避免增删行导致引用偏移。

引用会在 Markdown 渲染前展开。普通链接和图片仍按入口文章解析。跨目录复用时，建议使用站点根路径，例如 `![示意图](/images/example.png)`。代码围栏和行内代码中的引用指令会保留原样。只引用可以随文章公开的文件，片段的 frontmatter 不会单独控制访问权限。

## 追踪依赖和定位错误 {#check}

在站点根目录运行以下命令，把路径换成你的入口文章。

```sh
pnpm exec valaxy inspect --file pages/posts/guide.md --json
pnpm exec valaxy check --file pages/posts/guide.md --vue --json
```

`inspect` 返回 `dependencies`，`check` 在 `page.dependencies` 返回同一份去重列表。本例包含 `snippets/article/interaction.md` 和 `snippets/article/counter.md`。开发时，修改嵌套片段会让引用它的文章重新渲染，启用本地搜索时也会更新对应索引。

若把 `DemoCounter` 写成不存在的组件，`check` 会报告 `demo-missing`，其中 `file` 是 `snippets/article/counter.md`，`line` 是围栏起始行 2。没有 `file` 时查看入口文章。`--vue --fix` 只会写入入口文章，修正共享片段后应复查所有引用它的文章。

| 诊断 | 处理方式 |
| --- | --- |
| `include-missing` | 检查文件是否存在、可读，路径是否从正确的目录开始。 |
| `include-invalid` | 在指令中填写文件路径。 |
| `include-range` | 检查行号是否从 1 开始、按升序排列且未超出文件范围。 |
| `include-cycle` | 沿错误中的引用链找到回到上游文件的指令并移除。 |
| `include-limit` | 减少嵌套或重复引用。每篇最多 32 层（含入口）、1,024 次引用。 |

开发服务器会提示引用错误。生产构建和本地 `check` 会失败，避免发布缺少章节的文章。

## 反查受影响的文章 {#affected}

修改共享片段或组件时，先找出引用位置，再批量检查。以下命令在 Valaxy 仓库的 `docs/` 下运行。自己的站点请换成相对站点根目录的路径。

```sh
pnpm exec valaxy inspect --affected snippets/article/counter.md --json
pnpm exec valaxy check --affected snippets/article/counter.md --vue --json
pnpm exec valaxy check --affected components/DemoCounter.vue --vue --json
```

第一条命令的 `pages` 包含本文的中英文入口。每篇文章只列一次。`path` 是文章入口，`references` 指向实际写下引用的位置。这里两篇文章都在 `snippets/article/interaction.md` 第 1 行间接引用计数器。删除计数器片段后仍能查到这条引用。

- `kind` 为 `entry`（入口自身）、`include`（片段引用）、`tag`（Vue 标签）或 `demo`（Demo 代码块）。`file` 和 `line` 给出源文件和从 1 开始的行号。
- `check` 对每个入口执行完整检查，结果写入各自的 `diagnostics`。按 `diagnostic.file ?? page.path` 定位问题。批量检查不能与 `--fix` 同用。
- 先检查顶层 `ok` 和 `skipped`。跳过无法读取或解析的入口、或检查发现错误时，退出码为 1。完整扫描且没有匹配时返回空数组。

本地扫描覆盖 `pages/` 中未被排除的 Markdown 入口，包括草稿、隐藏和受保护的文章。分享结果前请检查路径和诊断。Vue 文件必须仍在自动导入列表中，扫描只识别展开片段后的静态标签和 Demo，不追踪动态组件或 Vue 文件内部的导入。
