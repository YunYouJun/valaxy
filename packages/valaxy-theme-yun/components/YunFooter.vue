<script lang="ts" setup>
import { normalizeRepositoryUrl } from '@valaxyjs/utils'
import { useSiteConfig, useValaxyConfig, useValaxyI18n } from 'valaxy'
import { name as packageName, repository, version } from 'valaxy/package.json'
import { capitalize, computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useThemeConfig } from '../composables'

const { t } = useI18n()
const { $t } = useValaxyI18n()
const config = useValaxyConfig()
const siteConfig = useSiteConfig()
const themeConfig = useThemeConfig()

// Use current year for both SSR and client to avoid hydration mismatch.
// SSG build year matches client year in the vast majority of cases.
// On the rare cross-year boundary, onMounted will correct it.
const since = computed(() => themeConfig.value.footer?.since)
const year = ref(new Date().getFullYear())

onMounted(() => {
  // Correct year on the client in case SSG was built in a different year
  const currentYear = new Date().getFullYear()
  if (year.value !== currentYear)
    year.value = currentYear
})

const isThisYear = computed(() => {
  return !since.value || year.value === since.value
})

const repositoryUrl = normalizeRepositoryUrl(repository.url)
const poweredHtml = computed(() => t('footer.powered', [`<a href="${repositoryUrl}" target="_blank" rel="noopener">Valaxy</a> <span class="op-60">v${version}</span>`]))
const footerIcon = computed(() => themeConfig.value.footer?.icon || {
  url: repositoryUrl,
  name: 'i-ri-cloud-line',
  title: packageName,
})

const policeCode = computed(() => {
  const police = themeConfig.value.footer?.beian?.police
  if (!police)
    return ''
  const match = police.match(/(\d+)/)
  return match ? match[1] : ''
})
</script>

<template>
  <footer
    flex="~ col"
    class="relative yun-footer va-footer px-4 py-4 pt-0 text-$va-c-text-light w-full mt-14"
    bg="white dark:$va-c-bg-soft"
    text="center sm"
  >
    <YunCloud v-if="themeConfig.footer?.cloud?.enable" class="absolute top--10 left-0 right-0" />

    <div v-if="themeConfig.footer?.beian?.enable && themeConfig.footer?.beian?.icp" class="beian" m="y-2">
      <a :href="themeConfig.footer?.beian?.icpLink || 'https://beian.miit.gov.cn/'" target="_blank" rel="noopener">
        {{ themeConfig.footer?.beian?.icp }}
      </a>

      <template v-if="themeConfig.footer?.beian?.police && policeCode">
        <span mx-2>|</span>
        <a
          :href="`https://beian.mps.gov.cn/#/query/webSearch?code=${policeCode}`"
          target="_blank"
          rel="noreferrer"
          class="inline-flex items-center justify-center gap-1"
        >
          <img
            src="https://beian.mps.gov.cn/web/assets/logo01.6189a29f.png"
            alt="备案图标"
            class="w-4 h-4 inline-block"
          >
          {{ themeConfig.footer?.beian?.police }}
        </a>
      </template>
    </div>

    <div class="copyright flex justify-center items-center gap-2" p="1">
      <span>
        &copy;
        <template v-if="!isThisYear">
          {{ themeConfig.footer?.since }} -
        </template>
        {{ year }}
      </span>

      <a
        v-if="themeConfig.footer?.icon?.enable"
        class="inline-flex"
        :class="themeConfig.footer?.icon?.animated ? 'animate-pulse' : ''"
        :href="footerIcon.url"
        target="_blank"
        :title="footerIcon.title"
      >
        <div :class="footerIcon.name" />
      </a>
      <span>{{ $t(siteConfig.author.name) }}</span>
    </div>

    <div v-if="themeConfig.footer?.powered" class="powered" m="2">
      <span v-html="poweredHtml" />
      <span mx-1>|</span>
      <span>
        <span>{{ t('footer.theme') }}</span>
        <span mx-1>-</span>
        <a :href="normalizeRepositoryUrl(themeConfig.pkg.repository.url)" :title="themeConfig.pkg.name" target="_blank">{{ capitalize(config.theme) }}</a>
        <span class="ml-1 op-60">v{{ themeConfig.pkg.version }}</span>
      </span>
    </div>

    <slot />

    <div class="yun-footer-gradient" />
  </footer>
</template>

<style lang="scss">
.yun-footer {
  letter-spacing: 0.05rem;
  line-height: 1.8;
}

.yun-footer-gradient {
  --gradient-from: 161 196 253;
  --gradient-to: 194 233 251;
  --yun-footer-gradient-opacity: 0.2;

  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  width: 100%;
  height: 300px;
  z-index: 999;
  pointer-events: none;
  background: linear-gradient(
    to right,
    rgb(var(--gradient-from) / var(--yun-footer-gradient-opacity)) 0,
    rgb(var(--gradient-to) / var(--yun-footer-gradient-opacity)) 100%
  );
  mask-image: linear-gradient(#fff0,#000 70%);
  animation: fade-in 2s;

  html.dark & {
    --gradient-from: 96 156 245;
    --gradient-to: 120 140 230;
    --yun-footer-gradient-opacity: 0.07;
  }
}
</style>
