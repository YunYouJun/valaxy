import type { PageData } from '../../../../types'
import type { ResolvedValaxyOptions } from '../../../types'

import { transformObject } from '../../../utils'
import { getValaxyMain } from '../../markdown/markdownToVue'
import { resolvePageImageImports } from './page-data'

function genProvideCode(name: string, data: any) {
  return [
    `const $${name} = ${transformObject(data)}`,
    `route.meta.$${name} = $${name}`,
    `provide('valaxy:${name}', $${name})`,
  ]
}

const encryptedKeys = ['encryptedContent', 'partiallyEncryptedContents', 'encryptedPhotos']

export function injectPageDataCode(pageData: PageData, id?: string) {
  const images = id ? resolvePageImageImports(pageData.frontmatter, id) : { imports: [], assignments: [] }
  // Generate static page data that will be embedded in the component
  const staticPageData = transformObject(pageData)

  const vueContextImports = [
    `import { inject, provide, shallowRef } from 'vue'`,
    `import { useRoute, useRouter } from 'vue-router'`,
    `import { dataSymbol, mergeFrontmatterDefaults, valaxyConfigSymbol } from 'valaxy'`,
    ...images.imports,

    // Use static page data instead of data loader
    `const pageData = shallowRef(${staticPageData})`,
    ...images.assignments,
    'const router = useRouter()',
    'const route = useRoute()',
    'const __valaxyData = inject(dataSymbol, null)',
    'const __valaxyConfig = inject(valaxyConfigSymbol, null)',
    // $frontmatter contain runtime added data, will be deleted (for example, $frontmatter.partiallyEncryptedContents)
    `const __routeFrontmatter = Object.assign(route.meta.frontmatter || {}, pageData.value?.frontmatter || {})
    const $frontmatter = mergeFrontmatterDefaults(__valaxyConfig?.value?.siteConfig?.frontmatter, __routeFrontmatter)
    router.currentRoute.value.data = pageData.value
    __valaxyData?._notifyPageData?.()

    provide('valaxy:frontmatter', $frontmatter)
    `,
  ]

  for (const key of encryptedKeys) {
    if (pageData.frontmatter[key]) {
      vueContextImports.push(...genProvideCode(key, pageData.frontmatter[key]))
    }
  }
  return vueContextImports
}

export function createTransformMarkdown(options: ResolvedValaxyOptions) {
  return (code: string, id: string, pageData: PageData) => {
    const isDev = options.mode === 'dev'
    if (!isDev) {
      // do not build path in production
      delete pageData.filePath
    }
    const dataCode = injectPageDataCode(pageData, id)
    const imports = [
      ...dataCode,
      isDev ? `globalThis.$pageData = pageData` : '',
      'globalThis.$frontmatter = $frontmatter',
    ]
    // remove useless frontmatter
    encryptedKeys.forEach((key) => {
      delete pageData.frontmatter[key]
    })

    // inject imports to <script setup>
    const scriptSetup = /^<script setup\b[^>]*>/m.exec(code)
    if (scriptSetup) {
      const scriptContentStart = scriptSetup.index + scriptSetup[0].length
      code = `${code.slice(0, scriptContentStart)}\n${imports.join('\n')}\n${code.slice(scriptContentStart)}`
    }
    else {
      code = `<script setup>\n${imports.join('\n')}\n</script>\n${code}`
    }

    const injectA = code.indexOf('<template>') + '<template>'.length
    const injectB = code.lastIndexOf('</template>')
    let body = code.slice(injectA, injectB).trim()
    if (body.startsWith('<div>') && body.endsWith('</div>'))
      body = body.slice(5, -6)

    // add <ValaxyMain />
    code = `${code.slice(0, injectA)}\n${getValaxyMain(body)}\n${code.slice(injectB)}`

    return code
  }
}
