<script setup lang="ts">
import type YunDrawerHeader from '../ui/YunDrawerHeader.vue'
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
import { nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useYunCollection } from '../../composables/collection'

const isOpen = defineModel<boolean>('open', { default: false })

const { collection } = useYunCollection()
const { t } = useI18n()
const route = useRoute()
const isDesktop = useMediaQuery('(min-width: 1024px)', { ssrWidth: 1280 })
const drawerHeader = useTemplateRef<InstanceType<typeof YunDrawerHeader>>('drawerHeader')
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

watch(() => route.fullPath, () => close())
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

function isInsideSelectContent(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('.yun-select-content'))
}

function onEscapeKeyDown(event: KeyboardEvent) {
  if (isInsideSelectContent(event.target) || document.querySelector('.yun-select-content[data-state="open"]')) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  close(true)
}

function onPointerDownOutside(event: Event) {
  const originalTarget = (event as CustomEvent<{ originalEvent?: Event }>).detail?.originalEvent?.target ?? event.target
  if (isInsideSelectContent(originalTarget)) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  close(true)
}

function onInteractOutside(event: Event) {
  const originalTarget = (event as CustomEvent<{ originalEvent?: Event }>).detail?.originalEvent?.target ?? event.target
  if (isInsideSelectContent(originalTarget))
    event.preventDefault()
}

function onCloseAutoFocus(event: Event) {
  event.preventDefault()
  const restore = shouldRestoreFocus
  shouldRestoreFocus = false
  if (restore)
    nextTick(() => document.querySelector<HTMLElement>('[aria-controls="yun-collection-menu"][aria-expanded="false"]')?.focus({ preventScroll: true }))
}

function onNavClick(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('a'))
    close()
}
</script>

<template>
  <DialogRoot v-if="collection" :open="isOpen" @update:open="value => !value && close(true)">
    <DialogPortal to="#valaxy-teleports">
      <Transition name="fade">
        <DialogOverlay
          v-if="isOpen"
          force-mount
          class="yun-overlay z-$yun-z-overlay"
          @click="close(true)"
        />
      </Transition>

      <DialogContent
        v-if="isOpen"
        force-mount
        as-child
        @open-auto-focus.prevent="focusCloseButton"
        @close-auto-focus="onCloseAutoFocus"
        @escape-key-down="onEscapeKeyDown"
        @pointer-down-outside="onPointerDownOutside"
        @interact-outside="onInteractOutside"
      >
        <aside
          id="yun-collection-menu"
          aria-modal="true"
          class="yun-collection-mobile"
        >
          <VisuallyHidden as-child>
            <DialogTitle>{{ t('theme.collectionContents') }}</DialogTitle>
          </VisuallyHidden>
          <VisuallyHidden as-child>
            <DialogDescription>{{ t('theme.collectionContents') }}</DialogDescription>
          </VisuallyHidden>
          <YunDrawerHeader
            ref="drawerHeader"
            class="yun-collection-mobile-header"
            :title="t('theme.collectionContents')"
            :close-label="t('theme.closeMenu')"
            @close="close(true)"
          />
          <!-- eslint-disable-next-line vue-a11y/click-events-have-key-events -- delegates clicks from focusable child links -->
          <div class="yun-collection-mobile-content" @click="onNavClick">
            <YunCollectionSidebar />
          </div>
        </aside>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.yun-collection-mobile {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: var(--yun-z-aside);
  display: flex;
  flex-direction: column;
  width: min(20rem, calc(100vw - 2.5rem));
  border-radius: 0 var(--yun-drawer-radius, 1rem) var(--yun-drawer-radius, 1rem) 0;
  background: var(--va-c-bg);
  box-shadow: 12px 0 40px rgb(0 0 0 / 0.12);
}

.yun-collection-mobile-content {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.yun-collection-mobile-content :deep(.yun-collection-sidebar) {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

@media (width >= 1024px) {
  .yun-collection-mobile {
    display: none;
  }
}
</style>
