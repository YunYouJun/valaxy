import type { ElementNode } from '@vue/compiler-dom'
import type { TypeChecker } from 'typescript'
import type { PropertyMeta } from 'vue-component-meta'
import type { ContentDiagnostic } from './types'
import { NodeTypes } from '@vue/compiler-dom'
import { hyphenate } from '@vue/shared'
import { TypeFlags } from 'typescript'

type Attribute = ElementNode['props'][number]

// Only recognize complete literals. Never evaluate an article's JavaScript.
function literal(source: string) {
  if (source === 'null')
    return null
  if (source === 'true' || source === 'false')
    return source === 'true'
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(source) && Number.isFinite(Number(source)))
    return Number(source)
  if (/^(?:'[^'\\\r\n]*'|"[^"\\\r\n]*")$/.test(source))
    return source.slice(1, -1)
}

function literalType(checker: TypeChecker, value: string | number | boolean | null) {
  if (value === null)
    return checker.getNullType()
  if (typeof value === 'string')
    return checker.getStringLiteralType(value)
  if (typeof value === 'number')
    return checker.getNumberLiteralType(value)
  return value ? checker.getTrueType() : checker.getFalseType()
}

export function checkPropValue(checker: TypeChecker, component: string, prop: PropertyMeta, attr: Attribute, line: number, position?: { column: number, start: number }): ContentDiagnostic | undefined {
  const target = prop.getTypeObject()
  const members = target.isUnion() ? target.types : [target]
  const supported = TypeFlags.String | TypeFlags.Number | TypeFlags.Boolean | TypeFlags.StringLiteral | TypeFlags.NumberLiteral | TypeFlags.BooleanLiteral | TypeFlags.Undefined | TypeFlags.Null
  if (members.some(type => !(type.flags & supported)))
    return

  let value
  if (attr.type === NodeTypes.ATTRIBUTE) {
    value = attr.value?.content ?? ''
    // Vue casts a bare Boolean prop (and its hyphenated name) to true.
    if ((value === '' || value === hyphenate(prop.name)) && members.some(type => type.flags & TypeFlags.BooleanLike))
      return
  }
  else {
    if (attr.name !== 'bind' || attr.modifiers.length || attr.exp?.type !== NodeTypes.SIMPLE_EXPRESSION)
      return
    value = literal(attr.exp.content.trim())
  }
  if (value === undefined || checker.isTypeAssignableTo(literalType(checker, value), target))
    return

  const diagnostic: ContentDiagnostic = {
    code: 'vue-prop-type',
    severity: 'error',
    line,
    ...(position && { column: position.column }),
    component,
    prop: prop.name,
    expected: prop.type,
    actual: value,
    message: `<${component}> expects "${prop.name}" to be ${prop.type}, received ${JSON.stringify(value)}.`,
    hint: `Supply a value assignable to ${prop.type}. Check valaxy inspect --component ${component} --json.`,
  }
  if (position && attr.type === NodeTypes.ATTRIBUTE && typeof value === 'string') {
    const bound = literal(value)
    const original = attr.loc.source
    if ((typeof bound === 'boolean' || (typeof bound === 'number' && String(bound) === value && Math.abs(bound) <= Number.MAX_SAFE_INTEGER))
      && checker.isTypeAssignableTo(literalType(checker, bound), target)
      && attr.value && [`"${value}"`, `'${value}'`].includes(attr.value.loc.source) && !original.includes('\n')) {
      const replacement = `:${original}`
      diagnostic.fix = { start: position.start, end: position.start + original.length, original, replacement }
      diagnostic.hint = `Use ${replacement} to bind the ${typeof bound} value.`
    }
  }
  return diagnostic
}
