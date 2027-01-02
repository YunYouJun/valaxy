<script lang="ts" setup>
import { isClient, useEventListener, useMediaQuery } from '@vueuse/core'
import { FocusScope } from 'reka-ui'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useYunAppStore } from '../../../stores'

const props = defineProps<{
  showHamburger?: boolean
}>()

const { t } = useI18n()
const route = useRoute()
const yun = useYunAppStore()
const showOverview = ref(false)
const sidebarRef = useTemplateRef<HTMLElement>('sidebarRef')

const isCompact = useMediaQuery('(max-width: 767px)', { ssrWidth: 1280 })
const isDrawerMode = computed(() => Boolean(props.showHamburger) || isCompact.value)
const isModalOpen = computed(() => yun.leftSidebar.isOpen)

let returnFocusEl: HTMLElement | null = null
let skipRestoreFocus = false

function captureReturnFocusTarget(): HTMLElement | null {
  if (!isClient)
    return null
  const active = document.activeElement
  return active instanceof HTMLElement
    && active !== document.body
    && active !== document.documentElement
    ? active
    : document.querySelector<HTMLElement>('.yun-strato-nav-left .sidebar-toggle')
}

function closeSidebar(restoreFocus = true) {
  if (!yun.leftSidebar.isOpen)
    return
  skipRestoreFocus = !restoreFocus
  yun.leftSidebar.isOpen = false
}

watch(() => yun.leftSidebar.isOpen, (open, prevOpen) => {
  if (open) {
    skipRestoreFocus = false
    returnFocusEl = captureReturnFocusTarget()
    nextTick(() => {
      const sidebar = sidebarRef.value
      const target = sidebar?.querySelector<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') || sidebar
      target?.focus({ preventScroll: true })
    })
  }
  else if (prevOpen) {
    const saved = returnFocusEl
    returnFocusEl = null
    if (skipRestoreFocus) {
      skipRestoreFocus = false
      return
    }
    nextTick(() => {
      const target = saved?.isConnected
        ? saved
        : document.querySelector<HTMLElement>('.yun-strato-nav-left .sidebar-toggle')
      target?.focus({ preventScroll: true })
    })
  }
})

watch(() => route.fullPath, () => {
  if (yun.leftSidebar.isOpen)
    closeSidebar(false)
})

useEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape' && isModalOpen.value) {
    event.preventDefault()
    closeSidebar(true)
  }
})
</script>

<template>
  <!-- class="md:hidden"  -->
  <YunOverlay :show="yun.leftSidebar.isOpen" @click="closeSidebar(true)" />

  <!-- <ValaxyHamburger
    :active="yunStore.leftSidebar.isOpen"
    class="menu-btn sidebar-toggle yun-icon-btn leading-4 fixed left-0.8rem top-0.6rem"
    inline-flex cursor="pointer" z="$yun-z-menu-btn"
    :class="showHamburger ? '' : 'md:hidden'"
    @click="yunStore.leftSidebar.toggle()"
  /> -->

  <FocusScope
    as-child
    :present="isModalOpen"
    :trapped="isModalOpen"
    :loop="isModalOpen"
    @mount-auto-focus.prevent
    @unmount-auto-focus.prevent
  >
    <aside
      id="yun-left-sidebar"
      ref="sidebarRef"
      class="va-card transition yun-sidebar fixed inset-y-0 left-0 overflow-y-auto"
      :class="{
        'open': yun.leftSidebar.isOpen,
        'md:translate-x-0': !showHamburger,
      }"
      :role="isDrawerMode || isModalOpen ? 'dialog' : undefined"
      :aria-modal="isModalOpen ? true : undefined"
      :aria-label="t('sidebar.overview')"
      :inert="(isDrawerMode && !yun.leftSidebar.isOpen) || undefined"
      :tabindex="isDrawerMode || isModalOpen ? -1 : undefined"
      text="center" bg="$yun-sidebar-bg-color contain no-repeat"
      z="$yun-z-left-sidebar"
    >
      <div v-if="$slots.default" class="sidebar-nav" m="t-6">
        <button
          type="button"
          m="x-4" class="sidebar-nav-item yun-icon-btn"
          :class="showOverview && 'active'"
          :aria-label="t('sidebar.overview')"
          :aria-pressed="showOverview"
          @click="showOverview = true"
        >
          <div i-ri-passport-line aria-hidden="true" />
        </button>
        <button
          type="button"
          m="x-4" class="sidebar-nav-item yun-icon-btn"
          :class="!showOverview && 'active'"
          :aria-label="t('sidebar.toc')"
          :aria-pressed="!showOverview"
          @click="showOverview = false"
        >
          <div i-ri-list-ordered aria-hidden="true" />
        </button>
      </div>

      <div v-if="showOverview || !$slots.default" :class="$slots.default && '-mt-4'">
        <YunOverview />
      </div>

      <div v-else>
        <slot />
      </div>
    </aside>
  </FocusScope>
</template>

<style lang="scss">
#yun-left-sidebar {
  width: calc(100vw - 64px);
  max-width: var(--va-sidebar-width);
  background-image: var(--yun-sidebar-bg-img);
  background-position: bottom 1rem center;
  transform: translateX(-100%);
  transition: box-shadow var(--va-transition-duration),
    background-color var(--va-transition-duration), opacity var(--va-transition-duration),
    transform var(--va-transition-duration) var(--yun-ease-in-out) !important;

  &.open {
    transform: translateX(0);
  }

  .sidebar-nav {
    .sidebar-nav-item {
      color: var(--va-c-primary);
      border: 1px solid var(--va-c-primary);

      &.active {
        border: 1px solid var(--va-c-primary);
        color: white;
        background-color: var(--va-c-primary);
      }
    }
  }
}
</style>
