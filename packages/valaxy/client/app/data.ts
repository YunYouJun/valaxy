import type { ComputedRef, Ref } from 'vue'
import type { Router } from 'vue-router'
import type { PageData, Post, ValaxyConfig } from '../../types'
import { computed, ref } from 'vue'
import { valaxyConfigRef } from '../config'
import { mergeFrontmatterDefaults } from '../utils/frontmatter'

export interface ValaxyData<FM = PageData['frontmatter']> {
  page: Ref<PageData>
  frontmatter: Ref<FM & PageData['frontmatter']>
  /**
   * Notify reactive consumers when a page component attaches `pageData`
   * to the active route.
   * @internal
   */
  _notifyPageData?: () => void
}

/**
 * init valaxy data
 */
export function initData(router: Router, valaxyConfig?: ComputedRef<ValaxyConfig>): ValaxyData {
  const pageDataVersion = ref(0)
  const getSiteFrontmatter = () => (valaxyConfig?.value ?? valaxyConfigRef.value)?.siteConfig?.frontmatter

  return {
    page: computed(() => {
      void pageDataVersion.value
      return (router.currentRoute.value as unknown as {
        data: PageData
      }).data
    }),
    frontmatter: computed(() => {
      void pageDataVersion.value
      return mergeFrontmatterDefaults(
        getSiteFrontmatter(),
        router.currentRoute.value.meta.frontmatter,
      )
    }) as Ref<Post>,
    _notifyPageData() {
      pageDataVersion.value++
    },
  }
}
