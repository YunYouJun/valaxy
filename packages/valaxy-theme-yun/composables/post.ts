import type { ComputedRef, MaybeRefOrGetter, StyleValue } from 'vue'
import { computed, toValue } from 'vue'
import { resolvePostType } from '../utils/postType'
import { useThemeConfig } from './config'

/**
 * get type card property (reactive)
 */
export function usePostProperty(type?: MaybeRefOrGetter<string | undefined>): {
  color: ComputedRef<string>
  icon: ComputedRef<string>
  styles: ComputedRef<StyleValue | undefined>
} {
  const themeConfig = useThemeConfig()

  const postType = computed(() => resolvePostType(themeConfig.value.types, toValue(type)))
  const color = computed(() => postType.value?.color || '')
  const icon = computed(() => postType.value?.icon || '')

  const styles = computed<StyleValue | undefined>(() => {
    const c = color.value
    return c ? { '--card-c-primary': c } : undefined
  })

  return {
    color,
    icon,
    styles,
  }
}
