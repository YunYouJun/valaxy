<script lang="ts" setup>
import { useValaxyI18n } from 'valaxy'
import { yunSpringVariants } from '../composables/animation'

const props = defineProps<{
  i?: number
  title: string
  count: number
}>()

const { $tTag } = useValaxyI18n()

const motionVariants = yunSpringVariants({ i: props.i || 0, delay: 25 })
</script>

<template>
  <button
    v-motion="motionVariants"
    type="button"
    inline-flex my="2" p="1"
    class="post-tag cursor-pointer items-baseline leading-4"
  >
    <span inline-flex>#{{ $tTag(title) }}</span>
    <span inline-flex text="xs">[{{ count }}]</span>
  </button>
</template>

<style lang="scss" scoped>
button.post-tag {
  border: 0;
  border-radius: 0.25rem;
  background: transparent;
  font: inherit;

  &:focus-visible {
    outline: 2px solid var(--yun-focus-color);
    outline-offset: 2px;
  }
}
</style>
