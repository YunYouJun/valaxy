<script setup lang="ts">
import { useFrontmatter, useSiteConfig } from 'valaxy'

// layout
const siteConfig = useSiteConfig()
const fm = useFrontmatter()
</script>

<template>
  <YunLayoutWrapper>
    <main id="valaxy-main-content" tabindex="-1" flex="~ col" class="w-full">
      <YunProjects />
      <!-- <YunLayoutLeft /> -->
      <!-- <RouterView /> -->
      <!-- <YunLayoutRight /> -->
      <YunSponsor class="mt-4" />
      <YunComment
        v-if="siteConfig.comment.enable && fm.comment !== false"
        class="max-w-4xl m-auto"
      />
    </main>
  </YunLayoutWrapper>
</template>
