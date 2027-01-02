<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const props = withDefaults(defineProps<{
  targetId?: string
}>(), {
  targetId: 'valaxy-main-content',
})

const { t } = useI18n()

function skipToContent(event: MouseEvent) {
  const target = document.getElementById(props.targetId) || document.querySelector<HTMLElement>('main')
  if (!target)
    return

  event.preventDefault()

  if (!target.hasAttribute('tabindex'))
    target.setAttribute('tabindex', '-1')

  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'start' })
}
</script>

<template>
  <a
    class="valaxy-skip-link"
    :href="`#${targetId}`"
    @click="skipToContent"
  >
    {{ t('accessibility.skip_to_content') }}
  </a>
</template>

<style lang="scss">
.valaxy-skip-link {
  position: fixed;
  top: 0.75rem;
  left: 0.75rem;
  z-index: 99999;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
  border-radius: 0.375rem;
  color: var(--va-skip-link-color, var(--va-c-text, #1a1a1d));
  background-color: var(--va-skip-link-bg, var(--va-c-bg, #fff));
  text-decoration: none;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.25;

  &:focus,
  &:focus-visible {
    width: auto;
    height: auto;
    margin: 0;
    padding: 0.625rem 1rem;
    overflow: visible;
    clip-path: none;
    border: 2px solid var(--va-skip-link-border, var(--va-c-primary, #0078e7));
    outline: 2px solid var(--va-skip-link-outline, var(--va-c-primary, #0078e7));
    outline-offset: 2px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
  }
}

#valaxy-main-content {
  scroll-margin-top: var(--va-skip-link-scroll-margin, var(--pr-nav-height, var(--yun-nav-height, 4rem)));

  &:focus:not(:focus-visible) {
    outline: none;
  }
}
</style>
