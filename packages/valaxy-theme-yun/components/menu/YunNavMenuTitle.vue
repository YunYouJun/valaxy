<script setup lang="ts">
import { useFrontmatter, useSiteConfig, useValaxyI18n } from 'valaxy'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useYunAppStore } from '../../stores'

const { $t, $tO } = useValaxyI18n()

const yunApp = useYunAppStore()
const fm = useFrontmatter()
const siteConfig = useSiteConfig()

const route = useRoute()
const showPostTitle = ref(false)
const showSiteTitle = computed(() => {
  if (route.path === '/')
    return false
  if (yunApp.isStrato)
    return yunApp.scrollY < 10
  else
    return !showPostTitle.value
})
watch(() => yunApp.scrollY, () => {
  if (yunApp.isNimbo)
    showPostTitle.value = yunApp.scrollY > 200
})
</script>

<template>
  <div
    flex="~ center col h-full"
    class="nav-menu-title-container"
  >
    <div
      v-if="fm.title && showPostTitle"
      flex="~ col"
      class="nav-menu-post-title text-xs font-bold flex items-center gap-1 lt-sm:max-w-40"
    >
      <div class="gap-1" flex="~">
        <div
          v-if="fm.icon"
          class="size-4"
          :class="fm.icon"
        />
        <span class="truncate"> {{ $tO(fm.title || '') }}</span>
      </div>
      <span v-if="fm.subtitle" class="font-light op-80">
        {{ $tO(fm.subtitle || '') }}
      </span>
    </div>
    <RouterLink
      v-if="showSiteTitle"
      to="/"
      class="nav-menu-site-title font-light truncate"
    >
      {{ $t(siteConfig.title) }}
    </RouterLink>
  </div>
</template>

<style lang="scss">
/* Use pure CSS animation instead of useMotion to avoid hydration mismatch */
.nav-menu-title-container {
  opacity: 0;
  animation: nav-menu-title-enter 0.4s ease 1.2s forwards;
}

.nav-menu-site-title {
  color: inherit;
  text-decoration: none;
  border-radius: 0.25rem;

  &:focus-visible {
    outline: 2px solid var(--yun-focus-color);
    outline-offset: 2px;
  }
}

.nav-menu-post-title {
  // safari not support
  animation: nav-menu-title-appear 0.3s linear forwards;

  // animation-timeline: scroll();
  // animation-range: 0 calc(30vh);
}

@keyframes nav-menu-title-enter {
  from {
    opacity: 0;
    transform: translateY(10px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes nav-menu-title-appear {
  from {
    opacity: 0;
    transform: translateY(10px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
