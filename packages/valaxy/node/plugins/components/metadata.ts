import type { ComponentMeta } from 'vue-component-meta'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'pathe'

/** Inspect one registered SFC without importing it or scanning the whole TS project. */
export async function readComponentMetadata(root: string, file: string) {
  if (!file.endsWith('.vue'))
    throw new Error('Component metadata requires a .vue file. Use inspect --components to check the source path.')

  const checker = await createComponentChecker(root, [file])
  return summarizeComponent(checker.getComponentMeta(file))
}

/** Share one TypeScript program across the Vue files referenced by an article. */
export async function createComponentChecker(root: string, files: string[]) {
  const { createCheckerByJson } = await import('vue-component-meta')
  const config = existsSync(resolve(root, 'tsconfig.json'))
    ? { extends: './tsconfig.json' }
    : { compilerOptions: { strict: true, target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', types: [] } }
  const checker = createCheckerByJson(root, {
    ...config,
    files,
    include: [],
  }, { schema: false })

  // Vue language tools can concatenate generated declarations with the final
  // setup expression when </script> immediately follows it. Patch only the snapshot.
  const { parse } = await import('vue/compiler-sfc')
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    if (!/[^\s;][ \t]*<\/script>/.test(source))
      continue
    const setup = parse(source, { filename: file, sourceMap: false }).descriptor.scriptSetup
    if (setup && !setup.content.endsWith('\n')) {
      const end = setup.loc.end.offset
      checker.updateFile(file, `${source.slice(0, end)}\n${source.slice(end)}`)
    }
  }
  return checker
}

function summarizeComponent(meta: ComponentMeta) {
  if (!meta.type)
    throw new Error('Unable to resolve the component type. Check the Vue file, its imports and the site tsconfig.json.')

  // Select plain fields only. The checker also exposes compiler objects and lazy schemas.
  return {
    description: meta.description,
    props: meta.props.filter(prop => !prop.global).map(({ name, type, required, default: value, description }) =>
      ({ name, type, required, default: value, description })),
    events: meta.events.map(({ name, type, signature, description }) => ({ name, type, signature, description })),
    slots: meta.slots.map(({ name, type, description }) => ({ name, type, description })),
  }
}
