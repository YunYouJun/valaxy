<script lang="ts" setup>
import { runContentUpdated, useDecrypt, useFrontmatter } from 'valaxy'
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(defineProps<{
  encryptedContent: string
  hint?: string
}>(), {
  hint: '',
})

const { t } = useI18n()

const password = ref('')
const decryptedContent = ref('')

const hasError = ref(false)

const { decrypt } = useDecrypt()
const frontmatter = useFrontmatter()
async function decryptContent() {
  const ciphertext = props.encryptedContent
  if (!ciphertext)
    return
  try {
    const result = await decrypt(password.value, ciphertext)
    decryptedContent.value = result || ''
  }
  catch (e) {
    hasError.value = true
    console.error(e)
  }
}

function encryptAgain() {
  decryptedContent.value = ''
  password.value = ''

  setTimeout(() => {
    runContentUpdated()
  }, 16)
}

const hasWarning = ref(false)
onMounted(() => {
  hasWarning.value = window.location.protocol !== 'https:'
})
</script>

<template>
  <div>
    <div v-if="!decryptedContent" w-full pt-14 pb-10>
      <form
        class="decrypt-password-container w-full sm:w-1/2"
        flex-center m-auto relative
        @submit.prevent="decryptContent"
      >
        <input
          v-model="password"
          w-full
          border="~ solid dark:dark-100"
          pl-5 pr-11 py-3 rounded-full hover:shadow transition
          type="password" placeholder="Enter password"
          aria-label="Enter password"
          :class="hasError && 'border-red'"
          @input="hasError = false"
        >
        <button
          type="submit"
          class="inline-flex items-center justify-center bg-transparent border-0 p-0 text-gray/70 hover:text-gray transition cursor-pointer absolute text-2xl right-3 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
          :aria-label="t('post.decrypt')"
        >
          <span i-ri-arrow-right-circle-line aria-hidden="true" />
        </button>

        <div v-if="hint" class="-top-6" absolute text-xs op="50">
          <div v-html="hint" />
        </div>

        <div v-if="hasWarning" class="-bottom-6" absolute text-xs op="50">
          <a href="https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API" target="_blank">
            <span>Web Crypto API</span>
          </a> Only works in HTTPS
        </div>
      </form>
    </div>
    <div v-else>
      <ValaxyDynamicComponent
        :template-str="decryptedContent" :data="{ frontmatter }"
        @rendered="runContentUpdated"
      />
      <div class="decrypt-action mb-8 sm:mb-0" w-full text-center mt-8>
        <button m-auto class="btn" font-bold @click="encryptAgain">
          Encrypt Again
        </button>
      </div>
    </div>
  </div>
</template>
