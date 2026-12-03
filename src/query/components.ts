// Editing components: their props (add, rename, remove; every instance on
// every screen follows), variant sets from options (state × size), and an
// instance's variant by its options. Bodies are edited as ordinary layers
// through `$.component(id)`; these are the parts that need bookkeeping.
//
// Variant sets follow the format as it stands (0.4.5): a <component-set>
// with the shared <props>, and one <variant> per combination, each with its
// own body. Ids repeat across variants by design, so a prop's target is the
// same layer in each.
import { fail, handleOf, type Workspace } from './doc'
import type { EditContext } from './system'
import { SHARED_ATTRIBUTES, TAG_ATTRIBUTES } from '../schema/attributes'

const NON_LAYER = new Set(['appearance', 'segment', 'props'])
const PROP_TYPES = ['string', 'boolean', 'number', 'color', 'image', 'component', 'style'] as const
export type PropType = (typeof PROP_TYPES)[number]

export interface PropInfo {
  name: string
  type: string
  target: string | null
  bind: string | null
}

function bodies(owner: Element): Element[] {
  if (owner.tagName === 'component-set') {
    return Array.from(owner.children).filter((child) => child.tagName === 'variant').map((variant) => firstLayer(variant)).filter((body): body is Element => body !== null)
  }
  const body = firstLayer(owner)
  return body ? [body] : []
}

function firstLayer(el: Element): Element | null {
  return Array.from(el.children).find((child) => !NON_LAYER.has(child.tagName) && child.tagName !== 'variant' && child.tagName !== 'links') ?? null
}

function nodes(el: Element): Element[] {
  return [el, ...Array.from(el.children).filter((child) => !NON_LAYER.has(child.tagName)).flatMap(nodes)]
}

/** The element that holds props: a component, or the set a variant belongs to. */
export function propOwner(el: Element): Element {
  if (el.tagName === 'variant' && el.parentElement?.tagName === 'component-set') return el.parentElement
  if (el.tagName === 'component' || el.tagName === 'component-set') return el
  const up = el.closest('component, component-set')
  return up ?? fail(`${handleOf(el)} isn't a component`)
}

/** Every id a component answers to: its own, and its variants'. */
export function componentIds(owner: Element): string[] {
  return [owner.getAttribute('id') ?? '', ...Array.from(owner.children).filter((child) => child.tagName === 'variant').map((variant) => variant.getAttribute('id') ?? '')].filter(Boolean)
}

function propsBlock(owner: Element, create: boolean): Element | null {
  const existing = Array.from(owner.children).find((child) => child.tagName === 'props')
  if (existing || !create) return existing ?? null
  const block = owner.ownerDocument.createElementNS(owner.ownerDocument.documentElement.namespaceURI, 'props')
  owner.insertBefore(block, owner.firstChild)
  return block
}

/**
 * Where a component's props are declared: the component itself, or every
 * variant of a set. Each variant is a component in its own right (the
 * renderer reads a variant's own <props>), so a set's props are repeated in
 * each, and edited in each.
 */
function propHolders(owner: Element): Element[] {
  if (owner.tagName !== 'component-set') return [owner]
  const variants = Array.from(owner.children).filter((child) => child.tagName === 'variant')
  return variants.length ? variants : [owner]
}

export function propsOf(el: Element): PropInfo[] {
  const block = propsBlock(propHolders(propOwner(el))[0], false)
  return block ? Array.from(block.children).filter((child) => child.tagName === 'prop').map((prop) => ({
    name: prop.getAttribute('name') ?? '',
    type: prop.getAttribute('type') ?? 'string',
    target: prop.getAttribute('target'),
    bind: prop.getAttribute('bind'),
  })) : []
}

/** The variant options a set uses: `{ state: ['default', 'disabled'] }`. */
export function axesOf(owner: Element): Record<string, string[]> {
  const props = new Set(propsOf(owner).map((prop) => prop.name))
  const axes: Record<string, string[]> = {}
  for (const variant of Array.from(owner.children).filter((child) => child.tagName === 'variant')) {
    for (const attr of Array.from(variant.attributes)) {
      if (['id', 'name', 'description', 'source-id'].includes(attr.name) || props.has(attr.name)) continue
      axes[attr.name] ??= []
      if (!axes[attr.name].includes(attr.value)) axes[attr.name].push(attr.value)
    }
  }
  return axes
}

function usedIds(doc: Document): Set<string> {
  return new Set(Array.from(doc.getElementsByTagName('*')).map((el) => el.getAttribute('id')).filter((id): id is string => Boolean(id)))
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'layer'
}

/** Every document an instance of the component may sit in. */
function documents(ctx: EditContext): Array<{ doc: Document; touch(): void }> {
  const library = ctx.library(false)
  return [
    ...ctx.screens().map((ws) => ({ doc: ws.doc, touch: () => ctx.touch(ws) })),
    ...(library ? [{ doc: library.doc, touch: () => ctx.touchLibrary() }] : []),
  ]
}

function instancesOf(ctx: EditContext, owner: Element): Array<{ el: Element; touch(): void }> {
  const ids = new Set(componentIds(owner))
  return documents(ctx).flatMap(({ doc, touch }) => Array.from(doc.getElementsByTagName('instance')).filter((el) => ids.has(el.getAttribute('component') ?? '')).map((el) => ({ el, touch })))
}

const DEFAULT_BIND: Record<string, string> = { string: 'value', boolean: 'visible', color: 'fill', image: 'src', component: 'component' }

function inferType(target: Element, bind: string | undefined): PropType {
  if (bind === 'visible') return 'boolean'
  if (bind === 'fill' || bind === 'border-color' || bind === 'stroke') return 'color'
  if (bind === 'text-style' || bind === 'fill-style' || bind === 'effect-style') return 'style'
  if (bind === 'src' || (!bind && target.tagName === 'img')) return 'image'
  if (bind === 'component' || (!bind && target.tagName === 'instance')) return 'component'
  if (!bind && target.tagName === 'text') return 'string'
  if (bind) return Number.isFinite(Number.parseFloat(target.getAttribute(bind) ?? '')) ? 'number' : 'string'
  fail(`say what the prop changes on <${target.tagName}>: { bind: 'fill' | 'visible' | 'radius' | … } (or { type: ${PROP_TYPES.join(' | ')} })`)
}

/**
 * Adds a prop that changes `bind` (default: a text's words, an image's
 * source) on the target layers. In a set, the same layer in every variant
 * gets the same id, so the prop reaches each.
 */
export function addProp(ctx: EditContext, el: Element, name: string, targets: Element[], options: { type?: PropType; bind?: string } = {}): string {
  const owner = propOwner(el)
  if (!/^[a-z][a-z0-9-]*$/.test(name)) fail(`prop names are kebab-case: ${name}`)
  if (propsOf(owner).some((prop) => prop.name === name)) fail(`${owner.getAttribute('id')} already has a prop ${name}`)
  if (axesOf(owner)[name]) fail(`${name} is one of ${owner.getAttribute('id')}'s variant options, not a prop`)
  if (!targets.length) fail('addProp needs a target layer inside the component')
  if (options.type && !PROP_TYPES.includes(options.type)) fail(`prop types: ${PROP_TYPES.join(', ')}`)
  const type = options.type ?? inferType(targets[0], options.bind)
  const bind = options.bind ?? DEFAULT_BIND[type]
  if (!bind) fail(`a ${type} prop needs { bind: '<attribute>' }`)
  const taken = usedIds(owner.ownerDocument)
  const ids = targets.map((target) => {
    let id = target.getAttribute('id')
    if (!id) {
      const base = `${owner.getAttribute('id')}-${slug(target.getAttribute('name') ?? (target.tagName === 'text' ? name : target.tagName))}`
      id = base
      for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`
      taken.add(id)
      target.setAttribute('id', id)
    }
    // The same layer in every other variant answers to the same id.
    if (owner.tagName === 'component-set') {
      const own = bodies(owner).find((body) => body.contains(target))
      const index = own ? nodes(own).indexOf(target) : -1
      for (const body of bodies(owner)) if (body !== own && index >= 0) nodes(body)[index]?.setAttribute('id', id)
    }
    return id
  })
  const prop = owner.ownerDocument.createElementNS(owner.ownerDocument.documentElement.namespaceURI, 'prop')
  prop.setAttribute('name', name)
  prop.setAttribute('type', type)
  prop.setAttribute('target', ids.join(' '))
  if (bind !== DEFAULT_BIND[type]) prop.setAttribute('bind', bind)
  for (const holder of propHolders(owner)) propsBlock(holder, true)!.appendChild(prop.cloneNode(true))
  return `added prop ${name} (${type}${bind !== DEFAULT_BIND[type] ? `, ${bind}` : ''}) to ${owner.getAttribute('id')}, on ${ids.join(', ')}`
}

/** Renames a prop, and the attribute on every instance of the component, on every screen. */
export function renameProp(ctx: EditContext, el: Element, from: string, to: string): string {
  const owner = propOwner(el)
  const props = propHolders(owner).flatMap((holder) => Array.from(propsBlock(holder, false)?.children ?? []).filter((child) => child.getAttribute('name') === from))
  if (!props.length) fail(`${owner.getAttribute('id')} has no prop ${from}; it has: ${propsOf(owner).map((item) => item.name).join(', ') || 'none'}`)
  if (!/^[a-z][a-z0-9-]*$/.test(to)) fail(`prop names are kebab-case: ${to}`)
  if (propsOf(owner).some((item) => item.name === to)) fail(`${owner.getAttribute('id')} already has a prop ${to}`)
  for (const prop of props) {
    // A string prop named after its text's id had no target: keep pointing at it.
    if (!prop.getAttribute('target') && owner.ownerDocument.querySelector(`[id="${from}"]`)) prop.setAttribute('target', from)
    prop.setAttribute('name', to)
  }
  let count = 0
  for (const { el: instance, touch } of instancesOf(ctx, owner)) {
    const value = instance.getAttribute(from)
    if (value === null) continue
    instance.removeAttribute(from)
    instance.setAttribute(to, value)
    touch()
    count += 1
  }
  return `renamed prop ${from} → ${to} on ${owner.getAttribute('id')} and ${count} instance${count === 1 ? '' : 's'}`
}

/** Removes a prop, and its value from every instance. */
export function removeProp(ctx: EditContext, el: Element, name: string): string {
  const owner = propOwner(el)
  const props = propHolders(owner).flatMap((holder) => Array.from(propsBlock(holder, false)?.children ?? []).filter((child) => child.getAttribute('name') === name))
  if (!props.length) fail(`${owner.getAttribute('id')} has no prop ${name}; it has: ${propsOf(owner).map((item) => item.name).join(', ') || 'none'}`)
  for (const prop of props) {
    const block = prop.parentElement
    prop.remove()
    if (block && !block.children.length) block.remove()
  }
  let count = 0
  for (const { el: instance, touch } of instancesOf(ctx, owner)) {
    if (!instance.hasAttribute(name)) continue
    instance.removeAttribute(name)
    touch()
    count += 1
  }
  return `removed prop ${name} from ${owner.getAttribute('id')}${count ? ` and ${count} instance${count === 1 ? '' : 's'}` : ''}`
}

/** A look for some variants: attributes on the body's root, or `{ '<selector>': { attrs } }` inside it. */
export type VariantLooks = Record<string, Record<string, string | number | null | Record<string, string | number | null>>>

/**
 * Turns a component into a set with a variant for every combination of the
 * options (the first value of each is the default), each a copy of the body
 * with its looks applied: `{ 'state=disabled': { fill: '$grey' } }`. Every
 * instance moves to the default variant. More than 30 combinations fails:
 * split the component.
 */
export function makeVariants(ctx: EditContext, el: Element, axes: Record<string, string[]>, looks: VariantLooks = {}): string {
  const component = el.tagName === 'variant' ? fail('that is already a variant') : el
  if (component.tagName !== 'component') fail(`${component.getAttribute('id')} is already a set: edit its variants with $.component('<variant id>')`)
  const id = component.getAttribute('id') ?? fail('the component has no id')
  const names = Object.keys(axes)
  if (!names.length) fail(".variants() needs options: { state: ['default', 'disabled'] }")
  for (const axis of names) {
    if (!/^[a-z][a-z0-9-]*$/.test(axis)) fail(`option names are kebab-case: ${axis}`)
    if (!axes[axis]?.length) fail(`${axis} needs at least one value`)
    if (propsOf(component).some((prop) => prop.name === axis)) fail(`${axis} is a prop of ${id}; an option needs its own name`)
  }
  let combos: Array<Record<string, string>> = [{}]
  for (const axis of names) combos = combos.flatMap((combo) => axes[axis].map((value) => ({ ...combo, [axis]: String(value) })))
  if (combos.length > 30) fail(`${combos.length} combinations: more than 30 is hard to keep up; split it (a size component, a state component)`)
  for (const key of Object.keys(looks)) {
    const [axis, value] = key.split('=')
    if (!axes[axis]?.map(String).includes(value)) fail(`look "${key}": ${axis} has no value ${value} (${names.map((name) => `${name}: ${axes[name].join(' | ')}`).join('; ')})`)
  }
  const body = firstLayer(component) ?? fail(`${id} has no body`)
  const doc = component.ownerDocument
  const ns = doc.documentElement.namespaceURI
  const set = doc.createElementNS(ns, 'component-set')
  for (const attr of Array.from(component.attributes)) set.setAttribute(attr.name, attr.value)
  // Each variant carries the props itself: the renderer reads a variant's own.
  const props = propsBlock(component, false)
  const taken = usedIds(doc)
  const variantIds: string[] = []
  for (const combo of combos) {
    let variantId = `${id}-${names.map((axis) => slug(combo[axis])).join('-')}`
    for (let n = 2; taken.has(variantId); n += 1) variantId = `${id}-${names.map((axis) => slug(combo[axis])).join('-')}-${n}`
    taken.add(variantId)
    variantIds.push(variantId)
    const variant = doc.createElementNS(ns, 'variant')
    variant.setAttribute('id', variantId)
    for (const axis of names) variant.setAttribute(axis, combo[axis])
    if (props) variant.appendChild(props.cloneNode(true))
    const copy = body.cloneNode(true) as Element
    for (const [key, look] of Object.entries(looks)) {
      const [axis, value] = key.split('=')
      if (combo[axis] !== value) continue
      for (const [attr, setting] of Object.entries(look)) {
        if (setting !== null && typeof setting === 'object') {
          // A selector inside the body: { '#label': { fill: '$grey' } }.
          const found = [copy, ...Array.from(copy.getElementsByTagName('*'))].filter((node) => { try { return node.matches(attr) } catch { fail(`look "${key}": ${attr} isn't a valid selector`) } })
          if (!found.length) fail(`look "${key}": nothing inside ${id} matches ${attr}`)
          for (const node of found) for (const [name, inner] of Object.entries(setting)) (inner === null ? node.removeAttribute(name) : node.setAttribute(name, String(inner)))
        } else if (setting === null) {
          copy.removeAttribute(attr)
        } else {
          copy.setAttribute(attr, String(setting))
        }
      }
    }
    variant.appendChild(copy)
    set.appendChild(variant)
  }
  component.replaceWith(set)
  let moved = 0
  for (const { el: instance, touch } of instancesOf(ctx, set)) {
    if (instance.getAttribute('component') !== id) continue
    instance.setAttribute('component', variantIds[0])
    touch()
    moved += 1
  }
  return `made ${id} a set of ${variantIds.length} variant${variantIds.length === 1 ? '' : 's'} (${names.map((name) => `${name}: ${axes[name].join(' | ')}`).join('; ')})${moved ? `; ${moved} instance${moved === 1 ? '' : 's'} now ${variantIds[0]}` : ''}`
}

/** The component an id names, among what a screen can see: its own declarations, then the library. */
export function declaredComponent(ws: Workspace, id: string): Element | null {
  for (const doc of [ws.doc, ws.library?.doc]) {
    if (!doc) continue
    const found = Array.from(doc.querySelectorAll('component, component-set, variant')).find((el) => el.getAttribute('id') === id && (el.tagName !== 'variant' || el.parentElement?.tagName === 'component-set'))
    if (found) return found
  }
  return null
}

/** Switches an instance to the variant with these options (the rest as they are). */
export function switchVariant(ws: Workspace, instance: Element, values: Record<string, string>): string {
  const current = declaredComponent(ws, instance.getAttribute('component') ?? '')
  const set = current?.tagName === 'variant' ? current.parentElement! : current
  if (!set || set.tagName !== 'component-set') fail(`${instance.getAttribute('component')} has no variants`)
  const axes = axesOf(set)
  for (const [axis, value] of Object.entries(values)) {
    if (!axes[axis]) fail(`${set.getAttribute('id')} has no option ${axis}; options: ${Object.entries(axes).map(([name, list]) => `${name}: ${list.join(' | ')}`).join('; ')}`)
    if (!axes[axis].includes(String(value))) fail(`${set.getAttribute('id')} has no ${axis}=${value}; ${axis}: ${axes[axis].join(' | ')}`)
  }
  const now = current?.tagName === 'variant' ? Object.fromEntries(Object.keys(axes).map((axis) => [axis, current.getAttribute(axis) ?? ''])) : {}
  const wanted = { ...now, ...Object.fromEntries(Object.entries(values).map(([axis, value]) => [axis, String(value)])) }
  const match = Array.from(set.children).find((variant) => variant.tagName === 'variant' && Object.entries(wanted).every(([axis, value]) => variant.getAttribute(axis) === value))
  if (!match) fail(`${set.getAttribute('id')} has no variant with ${Object.entries(wanted).map(([axis, value]) => `${axis}=${value}`).join(', ')}`)
  instance.setAttribute('component', match.getAttribute('id') ?? '')
  return match.getAttribute('id') ?? ''
}

const ANY_ATTRIBUTE = new Set([...Object.values(TAG_ATTRIBUTES).flat(), ...SHARED_ATTRIBUTES, 'name', 'role', 'slot', 'description', 'id'])

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const next = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = next
    }
  }
  return row[b.length]
}

/** Every component id a screen can place: its own and the library's, variants included. */
export function placeableComponents(ws: Workspace): string[] {
  const ids: string[] = []
  for (const doc of [ws.doc, ws.library?.doc]) {
    if (!doc) continue
    for (const el of Array.from(doc.querySelectorAll('component, component-set > variant'))) {
      const id = el.getAttribute('id')
      if (id && !ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

/**
 * Markup about to be placed: every <instance> in it must name a component the
 * screen can see, and pass only its props (or real attributes). Fails with the
 * real names, so nothing broken is saved; returns the elements.
 */
export function checkPlaced(ws: Workspace, elements: Element[]): Element[] {
  for (const root of elements) {
    for (const instance of [root, ...Array.from(root.getElementsByTagName('*'))].filter((el) => el.tagName === 'instance')) {
      const id = instance.getAttribute('component')
      if (!id) fail('an <instance> needs component="<id>"')
      const component = declaredComponent(ws, id)
      if (!component) {
        const known = placeableComponents(ws)
        const near = known.filter((name) => editDistance(name, id) <= 2)
        fail(`no component ${id} on ${ws.name} or in the library${near.length ? `; did you mean ${near.join(' or ')}?` : ''}; components: ${known.join(', ') || 'none'}`)
      }
      if (component.tagName === 'component-set') {
        const variants = Array.from(component.children).filter((child) => child.tagName === 'variant').map((variant) => variant.getAttribute('id'))
        fail(`${id} is a set: place one of its variants (${variants.join(', ')})`)
      }
      const props = propsOf(component).map((prop) => prop.name)
      for (const attr of instance.getAttributeNames()) {
        if (attr === 'component' || props.includes(attr) || ANY_ATTRIBUTE.has(attr) || attr.startsWith('data-')) continue
        const near = props.filter((name) => editDistance(name, attr) <= 2)
        fail(`${id} has no prop "${attr}"${near.length ? `; did you mean ${near.join(' or ')}?` : ''}; it has: ${props.join(', ') || 'none'}`)
      }
    }
  }
  return elements
}
