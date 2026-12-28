---
title: Commands
categories:
  - guide
top: 99
---


Valaxy has a commandline tool. You can use `valaxy` or `vala` to execute the following commands.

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


## Usage


### Local


You can configure shortcut scripts in `package.json`. (**Suggested**)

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


For example, you can use `npm run dev` to run the project, use `npm run build` to build
SSG site followed by building RSS source, and use `pnpm new post-title` to create a new
post called `post-title` under the `posts` folder.


### Global


You can also install Valaxy globally to use `valaxy` command globally. (**Optional**)

```bash
pnpm add -g valaxy
```


## Useful Commands

### Desktop app

`valaxy app [path]` forwards to the separately installed `yunzhan app [path]` without loading project configuration. Available in `1.0.0-rc.16` and later. [Download the desktop app](https://cms.yunle.fun/download) and see [Client](/ecosystem/client) for separate CLI setup.


- `valaxy .`: Start Valaxy. The default directory is current directory. (`.` is optional)
- `valaxy rss`: Generate RSS
- `valaxy build`: Use Vite to build SPA app by default
- `valaxy build --ssg`: Build static pages (Memory-friendly, recommended), uses the built-in Valaxy SSG engine
- `valaxy debug --plain`: Print environment and project information that can be pasted into an issue


## Inspect components and check a page {#inspect-check}

Choose one target per `inspect` call. Use [`--schema`, `--collections` or `--capabilities`](/guide/third-party/cms#discovery) for frontmatter fields, source files or site capabilities.

Run these commands from the site root. Substitute the path to your own article. No dev server or MCP connection is needed.

```sh
pnpm exec valaxy inspect --components --json
pnpm exec valaxy inspect --component ValaxyCover --json
pnpm exec valaxy inspect --file pages/posts/hello-valaxy.md --json
pnpm exec valaxy check --vue --file pages/posts/hello-valaxy.md --json
```

- `inspect --components` lists [auto-import names and source files](/guide/custom/components#component-source).
- `inspect --component ValaxyCover` reports [props, events and slots](/guide/custom/components#component-api) for one registered Vue file.
- `inspect --component HelloValaxyCover --examples --json` adds up to five [examples from articles](/guide/custom/components#component-examples) to the API response.
- `inspect --file` reports resolved routes, preview paths, public metadata and the paths of [direct and nested includes](/guide/markdown-includes#check) in `dependencies`.
- `inspect --affected <path>` [finds articles using a fragment or Vue component](/guide/markdown-includes#affected). Use `check --affected <path> --vue` to check them together. Paths are site-relative.
- `check --file` checks metadata, routes, layouts, local links, images and [demo references](/guide/markdown-vue#check). Errors set exit code 1. Warnings alone leave it at 0. Add `--vue` to check auto-imported component names, required props and undeclared attributes locally. This also checks static values and simple bound literals.
- `check --fix-dry-run` enables Vue checks and [previews a structured edit plan](/guide/markdown-vue#fix-props).
- `check --runtime http://localhost:4859` uses optional Playwright to [check mounting and the browser console](/guide/markdown-vue#runtime). Both options work with `--file`, `--affected` or `--changed` and conflict with `--fix`.
- `check --vue --fix --file pages/posts/hello-valaxy.md --json` applies verified numeric and Boolean bindings and checks the file again. Omit `--fix` to [preview the edits](/guide/markdown-vue#fix-props).

Compare local `inspect --file` output `revision` with `page.revision` from `check --file` to [identify the checked article version](/guide/third-party/cms#round-trip).

Paths passed to `--file` are relative to the site root. For example, from the parent folder run `valaxy check ./blog --file pages/posts/hello-valaxy.md`. Omit `--json` for readable diagnostics. See [Work with AI](/guide/work-with-ai#content-cli) for handling results.

## Check articles affected by Git changes {#changed}

```sh
pnpm exec valaxy check --changed --vue --json
pnpm exec valaxy check --changed --base HEAD~1 --vue --json
```

The first command finds staged, unstaged and untracked changes under the site root, excluding ignored untracked files. Checks read current files on disk. The second compares the working tree to a specific commit and includes untracked files. Fetch the base commit in CI. A missing Git repository or revision fails the command.

`changed` lists site-relative paths. Valaxy checks each matching article once using [entries, includes and component uses](/guide/markdown-includes#affected). Each `pages[].references[].target` identifies the change that triggered the match. Changes to CSS, configuration, ordinary link targets and imports inside Vue files do not by themselves trigger checks of related articles.

When Vue files are deleted or renamed, the previous registrations may be unavailable. Valaxy lists the removed paths in `fallback` and checks all eligible Markdown entries, including Git-ignored articles still published by the site. Use `--changed` separately from `--file`, `--affected` and `--fix`.

## SSG Engine


Valaxy uses a built-in SSG (Static Site Generation) engine (Vue SSR + pure string rendering, no JSDOM) to generate static pages with `valaxy build --ssg`.

::: tip
The legacy JSDOM-based `vite-ssg` engine was **removed in v1.0** (it was broken under pnpm; see [#706](https://github.com/YunYouJun/valaxy/issues/706)). There is now a single engine — no `--ssg-engine` flag needed.
:::

### How It Works

The Valaxy SSG engine runs in three phases:

1. **Client Build** — Vite builds client assets (with `ssrManifest` enabled)
2. **Server Build** — Builds the SSR entry (`entry-ssr.ts`), producing a render function executable in Node.js
3. **Render** — Loads the SSR entry, iterates over routes, calls Vue's `renderToString` for HTML, injects `<head>` tags / preload links / initial state via pure string replacement, and writes to disk

Since it does not rely on JSDOM, per-page rendering has minimal memory overhead, enabling high concurrency (default 20) and fast, stable builds. Flash-of-unstyled-content is handled by the [FOUC guard](../config/extend) rather than Critical CSS inlining.


### Posts


- `valaxy new <title>`: Create a post (.md) titled `title` under the directory `pages/posts`.

For example, `valaxy new your-first-post` will create a file `your-first-post.md` under `pages/posts`,
and update the date.

> Do you think you have other more useful or better commands? That's great! Please report that by creating
> an issue at [GitHub Issues](https://github.com/YunYouJun/valaxy/issues)!

- [自定义文章模板](/guide/custom/templates)

### Addon Commands

Enabled addons may provide commands below a package-derived namespace. For example, after configuring `valaxy-addon-moments` with `addonMoments()`:

```bash
valaxy moments new [title]
valaxy moments --help
```

Addon commands are resolved from the current project only when invoked, so the global `valaxy --help` output lists core commands only. An addon cannot override a core command or another enabled addon's command.

#### Register the `extendCli` hook <PressExperimentalBadge /> {#extend-cli}

Addon authors register subcommands with the `extendCli` hook returned by `defineValaxyAddon`. Valaxy derives the root namespace from the package name and passes a CLI already scoped below it:

```ts
export const addonMoments = defineValaxyAddon(() => ({
  name: 'valaxy-addon-moments',
  extendCli(cli, { userRoot }) {
    cli.command('new [title]', 'Draft a new moment', () => {}, ({ title }) => {
      // Create the moment below userRoot.
    })
  },
}))
```

CLI hooks require the recommended factory/object addon configuration, such as `addonMoments()`. String addon entries do not carry Node hooks.

## FAQ


### More logs when developing and less when building?


- The default log level is `info` when developing (`valaxy`) and building (`valaxy build`).
- Options: ['error', 'warn', 'info', 'silent']

You can use arguments to set the log level.

For example, `valaxy build --log=info`.


### Miss `hexo deploy` from Hexo?


When you create a Valaxy project, a `.github/workflows/gh-pages.yml` file is included. When you push to GitHub, it will automatically build and deploy to GitHub Pages.

If you only want to deploy the `gh-pages` branch and really want to use `deploy`.

You can also install `pnpm add -D gh-pages` and configure shortcut scripts in `package.json`.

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
