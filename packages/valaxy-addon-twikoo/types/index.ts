export interface TwikooOptions {
  envId: string
  el?: string
  region?: string
  path?: string
  lang?: string
  /**
   * Show the post visitors count (阅读量) in the post metadata.
   *
   * Requires Twikoo >= 2.0.17 and the `valaxy-theme-yun` post meta integration.
   * Local previews are not counted, the same as Twikoo's `#twikoo_visitors`.
   *
   * @default false
   */
  visitors?: boolean
}
