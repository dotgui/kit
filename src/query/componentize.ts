// `gui componentize`: one layer becomes a component, and copies of it become
// instances, in one step. Whatever differs between the copies (copy, images,
// colours, sizes, styles) becomes a prop, and each instance passes its own
// value, so "make these the same" doesn't take an agent a dozen edits.
import { createComponent } from '../edit/components'
import { pathOf } from '../edit/layers'
import { fail, handleOf } from './doc'
import { propName } from './naming'

/** Attributes that place a copy rather than describe it: they stay on its instance. */
const PLACEMENT = new Set(['x', 'y', 'abs', 'constraint-h', 'constraint-v', 'rotation', 'w', 'h', 'opacity'])
/** Never props: identity and export bookkeeping. */
const SKIP = new Set(['id', 'name', 'source-id', 'slot'])
const STYLE_ATTRS = new Set(['text-style', 'fill-style', 'effect-style'])

function nodes(el: Element): Element[] {
  return [el, ...Array.from(el.getElementsByTagName('*'))]
}

function propType(el: Element, attr: string): { type: string; bind?: string } {
  if (el.tagName === 'text' && attr === 'value') return { type: 'string' }
  if (attr === 'src') return { type: 'image' }
  if (attr === 'fill' || attr === 'border-color') return { type: 'color', ...(attr === 'fill' ? {} : { bind: attr }) }
  if (attr === 'visible') return { type: 'boolean' }
  if (STYLE_ATTRS.has(attr)) return { type: 'style', bind: attr }
  return { type: 'number', bind: attr }
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'layer'
}

/**
 * `compareOnly`: more copies (on other screens) that shape the props but stay
 * where they are; the caller swaps them onto the component afterwards.
 */
export function componentize(doc: Document, model: Element, copies: Element[], name: string, compareOnly: Element[] = []): string {
  if (model.tagName === 'instance') fail(`${handleOf(model)} is already an instance`)
  const modelNodes = nodes(model)
  const shapes = modelNodes.map((el) => el.tagName).join(' ')
  for (const copy of [...copies, ...compareOnly]) {
    if (copy === model || copy.contains(model) || model.contains(copy)) fail(`${handleOf(copy)} overlaps the model ${handleOf(model)}`)
    if (nodes(copy).map((el) => el.tagName).join(' ') !== shapes) {
      fail(`${handleOf(copy)} isn't built like ${handleOf(model)} (different layers inside); leave it out, or make it match first`)
    }
  }
  // Every copy shapes the props; only `copies` (on this screen) are replaced below, and they come first.
  const copyNodes = [...copies, ...compareOnly].map(nodes)

  // What differs, position by position. Text copy is handled by createComponent's own props.
  const differences: Array<{ index: number; attr: string }> = []
  modelNodes.forEach((el, index) => {
    const attrs = new Set([el, ...copyNodes.map((list) => list[index])].flatMap((node) => node.getAttributeNames()))
    for (const attr of attrs) {
      if (SKIP.has(attr) || (index === 0 && PLACEMENT.has(attr)) || (el.tagName === 'text' && attr === 'value')) continue
      const value = el.getAttribute(attr)
      if (copyNodes.some((list) => list[index].getAttribute(attr) !== value)) differences.push({ index, attr })
    }
  })
  // Texts that differ get their copy's value passed; createComponent gives every text an id and a prop.
  const texts = modelNodes.map((el, index) => ({ el, index })).filter(({ el }) => el.tagName === 'text' && el.hasAttribute('value'))

  const instancePath = createComponent(doc, pathOf(model), name)
  if (!instancePath) fail(`can't make a component from ${handleOf(model)}`)
  const component = Array.from(doc.getElementsByTagName('component')).find((el) => el.contains(model))
  if (!component) fail('the new component went missing')
  const id = component.getAttribute('id') ?? ''
  // Text props by what they hold (title, price, time…), not by position: the
  // text keeps its id as the prop's target; instances pass the readable name.
  const textProp = new Map<string, string>()
  const usedNames = new Set<string>()
  let textIndex = 0
  for (const { el, index } of texts) {
    const textId = el.getAttribute('id') ?? ''
    const prop = Array.from(component.getElementsByTagName('prop')).find((one) => one.getAttribute('target') === textId)
    if (!prop) continue
    const values = [el.getAttribute('value') ?? '', ...copyNodes.map((list) => list[index].getAttribute('value') ?? '')]
    const name = propName(el, values, usedNames, textIndex++)
    prop.setAttribute('name', name)
    textProp.set(textId, name)
  }
  const taken = new Set(Array.from(doc.getElementsByTagName('*')).map((el) => el.getAttribute('id')).filter(Boolean))

  let props = Array.from(component.children).find((child) => child.tagName === 'props')
  const addProp = (attrs: Record<string, string>) => {
    if (!props) {
      props = doc.createElementNS(doc.documentElement.namespaceURI, 'props')
      component.insertBefore(props, component.firstChild)
    }
    const prop = doc.createElementNS(doc.documentElement.namespaceURI, 'prop')
    for (const [key, value] of Object.entries(attrs)) prop.setAttribute(key, value)
    props.appendChild(prop)
  }
  const extra = differences.map(({ index, attr }) => {
    const el = modelNodes[index]
    let target = el.getAttribute('id')
    if (!target) {
      target = `${id}-${slug(el.getAttribute('name') ?? el.tagName)}`
      for (let n = 2; taken.has(target); n += 1) target = `${id}-${slug(el.getAttribute('name') ?? el.tagName)}-${n}`
      taken.add(target)
      el.setAttribute('id', target)
    }
    let propName = `${target}-${attr}`
    for (let n = 2; taken.has(propName); n += 1) propName = `${target}-${attr}-${n}`
    taken.add(propName)
    const { type, bind } = propType(el, attr)
    addProp({ name: propName, type, target, ...(bind ? { bind } : {}) })
    return { index, attr, propName }
  })

  // Each copy becomes an instance passing what's different about it.
  const made: string[] = [instancePath.join('.')]
  copies.forEach((copy, n) => {
    const list = copyNodes[n]
    const next = doc.createElementNS(doc.documentElement.namespaceURI, 'instance')
    next.setAttribute('component', id)
    for (const attr of PLACEMENT) {
      const value = copy.getAttribute(attr)
      if (value !== null) next.setAttribute(attr, value)
    }
    for (const { el, index } of texts) {
      const value = list[index].getAttribute('value')
      if (value !== null && value !== el.getAttribute('value')) next.setAttribute(textProp.get(el.getAttribute('id') ?? '') ?? el.getAttribute('id') ?? '', value)
    }
    for (const { index, attr, propName } of extra) {
      const value = list[index].getAttribute(attr)
      if (value !== null) next.setAttribute(propName, value)
    }
    copy.replaceWith(next)
    made.push(pathOf(next).join('.'))
  })
  const propCount = texts.length + extra.length
  return `made component ${id} "${name}" (${propCount} prop${propCount === 1 ? '' : 's'}); instances at ${made.join(', ')}`
}
