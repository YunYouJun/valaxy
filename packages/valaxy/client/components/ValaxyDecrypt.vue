<script lang="ts" setup>
import { runContentUpdated, useDecrypt, useFrontmatter } from 'valaxy'
import { onMounted, ref } from 'vue'
import ValaxyDecryptForm from './ValaxyDecryptForm.vue'

const props = withDefaults(defineProps<{
  encryptedContent: string
  hint?: string
}>(), {
  hint: '',
})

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
  hasError.value = false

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
      <ValaxyDecryptForm
        v-model="password"
        :has-error="hasError"
        :hint="hint"
        :show-https-warning="hasWarning"
        @submit="decryptContent"
        @clear-error="hasError = false"
      />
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
