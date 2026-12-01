export interface TwikooOptions {
  envId: string
  el?: string
  region?: string
  funcName?: string
  path?: string
  lang?: string
  /**
   * Show the post visitors count (阅读量) in the post metadata.
   *
   * Uses the Twikoo client’s `getVisitorsCount` API.
   * Local previews are not counted, the same as Twikoo's `#twikoo_visitors`.
   *
   * @default false
   */
  visitors?: boolean
}
