import type { MenuItem } from '@valaxyjs/utils'
import type { DefaultTheme } from '../../../types'
import { filterOutlineHeadersByLocale, getHeaders } from '@valaxyjs/utils'
import { computed, onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRuntimeConfig, useThemeConfig } from '../../config'
import { onContentUpdated } from '../../utils'
import { useFrontmatter } from '../common'

/**
 * export headers & handleClick to generate outline
 */
export function useOutline() {
  const frontmatter = useFrontmatter()
  const themeConfig = useThemeConfig()
  const runtimeConfig = useRuntimeConfig()
  const { locale } = useI18n()
  const rawHeaders = shallowRef<MenuItem[]>([])
  const pageOutline = computed<DefaultTheme.Config['outline']>(
    () => frontmatter.value.outline ?? themeConfig.value.outline,
  )

  function updateHeaders() {
    if (pageOutline.value === false) {
      rawHeaders.value = []
      return
    }
    rawHeaders.value = getHeaders({
      range: pageOutline.value,
      selector: '.markdown-body',
      filter: el => !!el.id && el.hasChildNodes(),
    })
  }

  onContentUpdated(updateHeaders)
  onMounted(updateHeaders)

  const headers = computed(() => {
    const cssI18n = runtimeConfig.value.cssI18n
    return filterOutlineHeadersByLocale(rawHeaders.value, locale.value, {
      enabled: cssI18n?.enable ?? true,
      languages: cssI18n?.languages,
    })
  })

  const handleClick = ({ target: el }: Event) => {
    const id = (el as HTMLAnchorElement).href!.split('#')[1]
    const heading = document.getElementById(
      decodeURIComponent(id),
    ) as HTMLAnchorElement
    heading?.focus({
      preventScroll: true,
    })
  }

  return {
    /**
     * headers for toc
     */
    headers,
    /**
     * click hash heading
     */
    handleClick,
  }
}
