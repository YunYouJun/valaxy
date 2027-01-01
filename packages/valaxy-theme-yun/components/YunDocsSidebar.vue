<script setup lang="ts">
import type YunDrawerHeader from './ui/YunDrawerHeader.vue'
import { useMediaQuery } from '@vueuse/core'
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  VisuallyHidden,
} from 'reka-ui'
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useThemeConfig } from '../composables'
import { hasYunDocsSidebarNavigation, resolveYunDocsSidebar } from '../utils/sidebar'

withDefaults(defineProps<{
  floatingTrigger?: boolean
}>(), {
  floatingTrigger: true,
})

const isOpen = defineModel<boolean>('open', { default: false })

const route = useRoute()
const themeConfig = useThemeConfig()
const { t } = useI18n()

const sidebarItems = computed(() => resolveYunDocsSidebar(themeConfig.value.sidebar, route.path))
const hasNavigation = computed(() => hasYunDocsSidebarNavigation(sidebarItems.value, route.path))
const isDesktop = useMediaQuery('(min-width: 1024px)', { ssrWidth: 1280 })
const drawerHeader = useTemplateRef<InstanceType<typeof YunDrawerHeader>>('drawerHeader')
const triggerRef = useTemplateRef<HTMLButtonElement>('trigger')
let shouldRestoreFocus = false

function focusCloseButton() {
  if (drawerHeader.value) {
    drawerHeader.value.focusClose()
    return
  }
  nextTick(() => drawerHeader.value?.focusClose())
}

watch(isOpen, (open) => {
  if (open) {
    shouldRestoreFocus = false
    nextTick(() => drawerHeader.value?.focusClose())
  }
})

watch(
  () => route.fullPath,
  () => close(),
)
watch(isDesktop, (desktop) => {
  if (desktop)
    close()
})

function close(restoreFocus = false) {
  if (!isOpen.value)
    return
  shouldRestoreFocus = restoreFocus
  isOpen.value = false
}

function onCloseAutoFocus(event: Event) {
  event.preventDefault()
  const restore = shouldRestoreFocus
  shouldRestoreFocus = false
  if (restore)
    nextTick(() => (triggerRef.value || document.querySelector<HTMLElement>('[aria-controls="yun-docs-sidebar"][aria-expanded="false"]'))?.focus({ preventScroll: true }))
}
</script>

<template>
  <template v-if="hasNavigation">
    <button
      v-if="floatingTrigger"
      ref="trigger"
      type="button"
      class="yun-docs-sidebar-trigger yun-action-btn lg:hidden"
      :aria-label="t('theme.docsSidebar')"
      :aria-expanded="isOpen"
      aria-controls="yun-docs-sidebar"
      @click="isOpen = !isOpen"
    >
      <span i-ri-side-bar-line aria-hidden="true" />
    </button>

    <aside
      id="yun-docs-sidebar-desktop"
      class="va-card yun-docs-sidebar yun-docs-sidebar-desktop"
    >
      <nav :aria-label="t('theme.docsSidebar')">
        <YunDocsSidebarNav :items="sidebarItems" @navigate="close()" />
      </nav>
    </aside>

    <DialogRoot :open="isOpen" @update:open="value => !value && close(true)">
      <DialogPortal to="#valaxy-teleports">
        <Transition name="fade">
          <DialogOverlay
            v-if="isOpen"
            force-mount
            class="yun-overlay z-$yun-z-overlay"
            @click="close(true)"
          />
        </Transition>

        <Transition name="yun-docs-drawer">
          <DialogContent
            v-if="isOpen"
            force-mount
            as-child
            @open-auto-focus.prevent="focusCloseButton"
            @close-auto-focus="onCloseAutoFocus"
            @escape-key-down.prevent="close(true)"
            @pointer-down-outside.prevent="close(true)"
          >
            <aside
              id="yun-docs-sidebar"
              aria-modal="true"
              class="va-card yun-docs-sidebar yun-docs-sidebar-mobile"
            >
              <VisuallyHidden as-child>
                <DialogTitle>{{ t('theme.docsSidebar') }}</DialogTitle>
              </VisuallyHidden>
              <VisuallyHidden as-child>
                <DialogDescription>{{ t('theme.docsSidebar') }}</DialogDescription>
              </VisuallyHidden>
              <YunDrawerHeader
                ref="drawerHeader"
                class="yun-docs-sidebar-mobile-header"
                :title="t('theme.docsSidebar')"
                :close-label="t('theme.closeMenu')"
                @close="close(true)"
              />
              <nav :aria-label="t('theme.docsSidebar')">
                <YunDocsSidebarNav :items="sidebarItems" @navigate="close()" />
              </nav>
            </aside>
          </DialogContent>
        </Transition>
      </DialogPortal>
    </DialogRoot>
  </template>
</template>

<style scoped>
.yun-docs-sidebar {
  width: min(20rem, calc(100vw - 4rem));
  padding: 1rem;
  overflow: hidden auto;
}

.yun-docs-sidebar-desktop {
  display: none;
}

.yun-docs-sidebar-mobile {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: var(--yun-z-aside);
  border-radius: 0 var(--yun-drawer-radius, 1rem) var(--yun-drawer-radius, 1rem) 0;
}

.yun-docs-sidebar-mobile-header {
  margin: -1rem -1rem 1rem;
}

.yun-docs-sidebar-trigger {
  position: fixed;
  bottom: 4.75rem;
  left: 1rem;
  z-index: var(--yun-z-toc-btn);
  color: var(--va-c-primary);
  background: var(--va-c-bg-soft);
  border: 1px solid var(--yun-surface-line);
  box-shadow: 0 4px 12px rgb(0 0 0 / 0.12);
}

@media (hover: hover) and (pointer: fine) {
  .yun-docs-sidebar-trigger:hover {
    color: var(--va-c-link);
    background: var(--va-c-bg-soft);
    border-color: color-mix(in srgb, var(--va-c-link) 28%, var(--yun-surface-line));
  }
}

.yun-docs-drawer-enter-active {
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.yun-docs-drawer-leave-active {
  transition: transform 180ms var(--yun-ease-in);
}

.yun-docs-drawer-enter-from,
.yun-docs-drawer-leave-to {
  transform: translateX(-100%);
}

@media (prefers-reduced-motion: reduce) {
  .yun-docs-drawer-enter-active,
  .yun-docs-drawer-leave-active {
    transition: none;
  }
}

@media (width >= 1024px) {
  .yun-docs-sidebar-desktop {
    display: block;
    position: sticky;
    top: var(--yun-margin-top);
    z-index: auto;
    flex: 0 0 20rem;
    max-height: calc(100vh - var(--yun-margin-top));
    border-radius: 0.5rem;
    transform: none;
  }
}
</style>
