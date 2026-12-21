<script lang="ts" setup>
import { isEmptyAddon } from 'valaxy'
import * as addonTwikoo from 'valaxy-addon-twikoo'

if (isEmptyAddon(addonTwikoo))
  throw new Error('Please install valaxy-addon-twikoo')
</script>

<template>
  <TwikooClient w="full" />
</template>
