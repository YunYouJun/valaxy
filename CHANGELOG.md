# Valaxy changelog

## [1.8.0](docs/releases/v1.8.0.md)

- Add opt-in experimental static Markdown previews (`preview.enabled`), preview entry points for Valaxy, Yun, and Press, and a multi-site Playground.
- Keep dated posts in order when a timestamp is invalid or missing, detect component disable directives only in actual comments, and preserve theme defaults during HMR.
- Harden Theme Yun `YunSay` handling and prevent `go-down` from overlapping prologue navigation on short viewports.
- Replace `html-to-text` with `htmlparser2` for `excerpt_type: 'text'`, eliminating transitive `domutils@3.2.2` security advisories.

## [1.7.1](docs/releases/v1.7.1.md)

- Use the site timezone for feed timestamps, LLMS post ordering and full-text dates.
- Keep the selected year highlighted during long scrolls in Yun archives.
- Update the repository lockfile to resolve the [parse5 advisory](https://github.com/advisories/GHSA-wp8c-jm64-5g84).

## [1.7.0](docs/releases/v1.7.0.md)

- Write interactive Vue demos and share Markdown fragments across articles.
- Check articles affected by Git changes, preview fixes and diagnose browser errors.
- Discover content schemas, collections, capabilities and revisions from editors and AI clients.
- Search by locale and enable comments on Press documentation pages.

See the [upgrade instructions and fixes](docs/releases/v1.7.0.md#upgrade) and [earlier releases](https://github.com/YunYouJun/valaxy/releases).
