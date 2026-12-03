// `gui componentize`: one layer becomes a component, and copies of it become
// instances, in one step. The component comes out the way a designer would
// build it, not one prop per difference:
//
// - Drift is evened out. Copies that are the same thing built slightly
//   differently (a gap of 4 here and 2 there, "HOME" and "Home") take the
//   value most copies use; the log says what was evened.
// - One item highlighted becomes a choice. A row of items where each copy
//   highlights a different one (a tab bar, a stepper, a segmented control)
//   becomes a variant set with an `active` option, not a colour prop per item.
// - Only what really differs is a prop: copy that changes from copy to copy,
//   images, and the rest that has no clear majority.
import { createComponent } from '../edit/components'
import { elementAt, pathOf } from '../edit/layers'
import type { VariantLooks } from './components'
import { fail, handleOf } from './doc'
import { propName, slug as labelSlug } from './naming'

/** Attributes that place a copy rather than describe it: they stay on its instance. */
const PLACEMENT = new Set(['x', 'y', 'abs', 'constraint-h', 'constraint-v', 'rotation', 'w', 'h', 'opacity'])
/** Never props: identity and export bookkeeping. */
const SKIP = new Set(['id', 'name', 'source-id', 'slot'])
const STYLE_ATTRS = new Set(['text-style', 'fill-style', 'effect-style'])
/** Size and spacing: a value most copies (more than half) use is the design, the rest drift. */
const LAYOUT = new Set([
  'w', 'h', 'min-width', 'max-width', 'min-height', 'max-height', 'gap', 'p', 'pt', 'pr', 'pb', 'pl', 'px', 'py',
  'radius', 'align', 'size', 'font-size', 'line-height', 'letter-spacing', 'text-style', 'border', 'wrap',
])
/** Content (copy, images): never part of what marks an item highlighted. */
const CONTENT = new Set(['value', 'src'])

export interface Highlight {
  /** The option's name: `active`. */
  axis: string
  /** One value per item seen highlighted (its label), and `none` when a copy highlights nothing. */
  values: string[]
  looks: VariantLooks
  /** The value each copy shows, in order: the model, `copies`, then `compareOnly`. */
  chosen: string[]
}

export interface ComponentizeDetails {
  /** Set when the copies highlight different items: the caller makes the variants. */
  highlight?: Highlight
  /** `${node index}:${attr}` evened out or made a variant look: not lost when a copy elsewhere is swapped on. */
  settled: Set<string>
  /** The instances made on this screen: the model's, then each copy's. */
  instances: Element[]
}

function nodes(el: Element): Element[] {
  return [el, ...Array.from(el.getElementsByTagName('*'))]
}

function shape(el: Element): string {
  return nodes(el).map((node) => node.tagName).join(' ')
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

/** The value most entries have (null = the attribute is absent), and how many have it. */
function majority(values: Array<string | null>): { value: string | null; count: number } {
  const counts = new Map<string | null, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  let best: { value: string | null; count: number } = { value: null, count: 0 }
  for (const [value, count] of counts) if (count > best.count) best = { value, count }
  return best
}

const sameWords = (values: Array<string | null>) => new Set(values.map((value) => (value ?? '').trim().toLowerCase().replace(/\s+/g, ' '))).size === 1

interface Found {
  /** Node index (in the model) where each item starts, and how many nodes an item has. */
  starts: number[]
  size: number
  /** Per copy, the item it highlights, or -1. */
  active: number[]
  /** Relative node, attribute: what a highlighted item changes. */
  look: Array<{ r: number; attr: string }>
  /** Per item: the value of each look attribute when not highlighted, and when highlighted. */
  off: Array<Map<string, string | null>>
  on: Array<Map<string, string | null>>
}

interface Row {
  starts: number[]
  size: number
}

/** The row of like items: the layer with the most children built alike (three or more). */
function findRow(model: Element[]): Row | null {
  let row: Row | null = null
  for (const el of model) {
    const kids = Array.from(el.children)
    if (kids.length < 3 || kids.length <= (row?.starts.length ?? 0)) continue
    const first = shape(kids[0])
    if (kids.some((kid) => shape(kid) !== first)) continue
    row = { starts: kids.map((kid) => model.indexOf(kid)), size: nodes(kids[0]).length }
  }
  return row
}

/**
 * Copies that each highlight a different item of a row of like items. In each
 * copy, the highlighted item is the one that differs from all the others
 * where the others agree (a fill, a weight); what it changes is what differs,
 * for the items seen highlighted, from the same item not highlighted.
 */
function findHighlight(lists: Element[][], row: Row | null): Found | null {
  if (!row) return null
  const { starts, size } = row
  const at = (copy: number, item: number, r: number) => lists[copy][starts[item] + r]
  const attrsAt = (r: number) => new Set(lists.flatMap((_, copy) => starts.flatMap((_, item) => at(copy, item, r).getAttributeNames())))

  const odd = new Set<string>()
  const active = lists.map((_, copy) => {
    const lit = new Set<number>()
    for (let r = 0; r < size; r += 1) {
      for (const attr of attrsAt(r)) {
        if (SKIP.has(attr) || CONTENT.has(attr)) continue
        const values = starts.map((_, item) => at(copy, item, r).getAttribute(attr))
        const { value, count } = majority(values)
        if (count === values.length - 1) {
          lit.add(values.findIndex((one) => one !== value))
          odd.add(`${r}:${attr}`)
        }
      }
    }
    return lit.size === 1 ? [...lit][0] : lit.size === 0 ? -1 : -2
  })
  if (active.includes(-2) || new Set(active).size < 2) return null
  const seen = [...new Set(active.filter((item) => item >= 0))]
  // Every item seen highlighted must also be seen plain, to know both looks.
  if (seen.some((item) => active.every((one) => one === item))) return null

  const look: Array<{ r: number; attr: string }> = []
  const off = starts.map(() => new Map<string, string | null>())
  const on = starts.map(() => new Map<string, string | null>())
  for (let r = 0; r < size; r += 1) {
    for (const attr of attrsAt(r)) {
      if (SKIP.has(attr) || attr === 'value') continue
      const plain = starts.map((_, item) => majority(lists.map((_, copy) => copy).filter((copy) => active[copy] !== item).map((copy) => at(copy, item, r).getAttribute(attr))).value)
      // The highlight is one look: what most highlighted items use (an image keeps its own file, taking the usual options).
      const litValues = lists.map((_, copy) => copy).filter((copy) => active[copy] >= 0).map((copy) => at(copy, active[copy], r).getAttribute(attr))
      const usual = attr === 'src' ? majority(litValues.map((value) => value?.split('?')[1] ?? null)).value : majority(litValues).value
      const lit = starts.map((_, item) => {
        const copy = active.indexOf(item)
        if (copy < 0) return null
        if (attr !== 'src') return usual
        const own = at(copy, item, r).getAttribute(attr)
        return usual === null || !plain[item] ? own : `${plain[item]!.split('?')[0]}?${usual}`
      })
      // Not content (an icon swaps per item anyway): the highlighted item must stand out within its own copy, or it's drift.
      if (!CONTENT.has(attr) && !odd.has(`${r}:${attr}`)) continue
      const changed = seen.filter((item) => lit[item] !== plain[item]).length
      // A change seen on several items (or the only one seen) is the highlight; on one of several it's drift.
      if (changed === 0 || changed < Math.min(2, seen.length)) continue
      look.push({ r, attr })
      starts.forEach((_, item) => {
        off[item].set(`${r}:${attr}`, plain[item])
        on[item].set(`${r}:${attr}`, lit[item])
      })
    }
  }
  if (!look.length) return null
  return { starts, size, active, look, off, on }
}

/**
 * `compareOnly`: more copies (on other screens) that shape the component but
 * stay where they are; the caller swaps them onto it afterwards. With
 * `details`, copies that highlight different items are reported there for the
 * caller to make variants of; without, the highlight is left as props.
 */
export function componentize(doc: Document, model: Element, copies: Element[], name: string, compareOnly: Element[] = [], details?: ComponentizeDetails): string {
  if (model.tagName === 'instance') fail(`${handleOf(model)} is already an instance`)
  const shapes = shape(model)
  for (const copy of [...copies, ...compareOnly]) {
    if (copy === model || copy.contains(model) || model.contains(copy)) fail(`${handleOf(copy)} overlaps the model ${handleOf(model)}`)
    if (shape(copy) !== shapes) {
      fail(`${handleOf(copy)} isn't built like ${handleOf(model)} (different layers inside); leave it out, or make it match first`)
    }
  }
  // Every copy shapes the component; only `copies` (on this screen) are replaced below, and they come first.
  const lists = [model, ...copies, ...compareOnly].map(nodes)
  const modelNodes = lists[0]
  const several = lists.length > 1

  // One item highlighted per copy: the model's body shows none, and those differences aren't props.
  const row = several ? findRow(modelNodes) : null
  const found = details ? findHighlight(lists, row) : null
  const masked = new Set<string>()
  if (found) {
    for (const { r, attr } of found.look) {
      found.starts.forEach((start, item) => {
        const plain = found.off[item].get(`${r}:${attr}`) ?? null
        const el = modelNodes[start + r]
        if (plain === null) el.removeAttribute(attr)
        else el.setAttribute(attr, plain)
      })
      found.active.forEach((item, copy) => { if (item >= 0) masked.add(`${copy}:${found.starts[item] + r}:${attr}`) })
    }
  }

  // What differs, position by position: evened out to what most copies use, or a prop.
  const differences: Array<{ index: number; attr: string }> = []
  const evened = new Map<string, number>()
  const settled = new Set<string>()
  const textDiffers = new Set<number>()
  modelNodes.forEach((el, index) => {
    const attrs = new Set(lists.flatMap((list) => list[index].getAttributeNames()))
    for (const attr of attrs) {
      if (SKIP.has(attr) || (index === 0 && PLACEMENT.has(attr))) continue
      const values = lists.map((list, copy) => (masked.has(`${copy}:${index}:${attr}`) ? undefined : list[index].getAttribute(attr))).filter((value): value is string | null => value !== undefined)
      // In a row of like items, an item's size and spacing are evened against every item's, not only its copies'.
      const item = row && LAYOUT.has(attr) ? row.starts.findIndex((start) => index >= start && index < start + row.size) : -1
      const pool = item < 0 ? values : lists.flatMap((list, copy) => row!.starts.map((start) => start + index - row!.starts[item]).filter((at) => !masked.has(`${copy}:${at}:${attr}`)).map((at) => list[at].getAttribute(attr)))
      if (!pool.length || pool.every((value) => value === pool[0])) {
        if (pool.length && el.getAttribute(attr) !== pool[0]) (pool[0] === null ? el.removeAttribute(attr) : el.setAttribute(attr, pool[0]))
        continue
      }
      const isText = el.tagName === 'text' && attr === 'value'
      const { value, count } = majority(pool)
      // Spacing and size: whatever most copies use (a prop for a gap is never the design). Colours and the rest: a clear majority (¾ of 4 or more).
      const even = isText
        ? sameWords(values)
        : LAYOUT.has(attr)
          ? true
          : values.length >= 4 && count * 4 >= values.length * 3
      if (even) {
        if (value === null) el.removeAttribute(attr)
        else el.setAttribute(attr, value)
        evened.set(attr === 'value' ? 'text' : attr, (evened.get(attr === 'value' ? 'text' : attr) ?? 0) + 1)
        settled.add(`${index}:${attr}`)
      } else if (isText) {
        textDiffers.add(index)
      } else {
        differences.push({ index, attr })
      }
    }
  })
  // Texts: a prop for each when there's one layer (the copy is what an instance sets), else only for those that differ.
  const texts = modelNodes.map((el, index) => ({ el, index })).filter(({ el }) => el.tagName === 'text' && el.hasAttribute('value'))
  const textProps = texts.filter(({ index }) => !several || textDiffers.has(index))
  const ownIds = new Set(texts.filter(({ el }) => el.hasAttribute('id')).map(({ el }) => el))

  const instancePath = createComponent(doc, pathOf(model), name)
  if (!instancePath) fail(`can't make a component from ${handleOf(model)}`)
  const component = Array.from(doc.getElementsByTagName('component')).find((el) => el.contains(model))
  if (!component) fail('the new component went missing')
  const id = component.getAttribute('id') ?? ''
  const propsBlock = () => Array.from(component.children).find((child) => child.tagName === 'props')
  // Texts that are the same on every copy are fixed: no prop, no id.
  for (const { el } of texts) {
    if (textProps.some((one) => one.el === el)) continue
    const textId = el.getAttribute('id')
    Array.from(component.getElementsByTagName('prop')).find((one) => one.getAttribute('target') === textId)?.remove()
    if (!ownIds.has(el)) el.removeAttribute('id')
  }
  const emptied = propsBlock()
  if (emptied && !emptied.children.length) emptied.remove()

  // Text props by what they hold (title, price, time…), not by position: the
  // text keeps its id as the prop's target; instances pass the readable name.
  const textProp = new Map<string, string>()
  const usedNames = new Set<string>()
  let textIndex = 0
  for (const { el, index } of textProps) {
    const textId = el.getAttribute('id') ?? ''
    const prop = Array.from(component.getElementsByTagName('prop')).find((one) => one.getAttribute('target') === textId)
    if (!prop) continue
    const values = lists.map((list) => list[index].getAttribute('value') ?? '')
    const name = propName(el, values, usedNames, textIndex++)
    prop.setAttribute('name', name)
    textProp.set(textId, name)
  }
  const taken = new Set(Array.from(doc.getElementsByTagName('*')).map((el) => el.getAttribute('id')).filter(Boolean))
  const idFor = (el: Element) => {
    let target = el.getAttribute('id')
    if (!target) {
      target = `${id}-${slug(el.getAttribute('name') ?? el.tagName)}`
      for (let n = 2; taken.has(target); n += 1) target = `${id}-${slug(el.getAttribute('name') ?? el.tagName)}-${n}`
      taken.add(target)
      el.setAttribute('id', target)
    }
    return target
  }

  const addProp = (attrs: Record<string, string>) => {
    let props = propsBlock()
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
    const target = idFor(el)
    let propName = `${target}-${attr}`
    for (let n = 2; taken.has(propName); n += 1) propName = `${target}-${attr}-${n}`
    taken.add(propName)
    const { type, bind } = propType(el, attr)
    addProp({ name: propName, type, target, ...(bind ? { bind } : {}) })
    return { index, attr, propName }
  })

  // The highlight: an `active` option, a value per item (its label), each variant lighting that item.
  if (found && details) {
    const labels = new Set<string>()
    const valueOf = found.starts.map((start, item) => {
      const words = modelNodes.slice(start, start + found.size).find((node) => node.tagName === 'text')?.getAttribute('value') ?? ''
      let value = labelSlug(words) === 'value' ? `item-${item + 1}` : labelSlug(words)
      for (let n = 2; labels.has(value); n += 1) value = `${labelSlug(words)}-${n}`
      labels.add(value)
      return value
    })
    const seen = found.starts.map((_, item) => item).filter((item) => found.active.includes(item))
    const looks: VariantLooks = {}
    for (const item of seen) {
      const look: Record<string, Record<string, string | null>> = {}
      for (const { r, attr } of found.look) {
        const value = found.on[item].get(`${r}:${attr}`) ?? null
        if (value === (found.off[item].get(`${r}:${attr}`) ?? null)) continue
        const selector = `#${idFor(modelNodes[found.starts[item] + r])}`
        look[selector] = { ...look[selector], [attr]: value }
      }
      looks[`active=${valueOf[item]}`] = look
    }
    for (const { r, attr } of found.look) found.starts.forEach((start) => settled.add(`${start + r}:${attr}`))
    details.highlight = {
      axis: 'active',
      values: [...seen.map((item) => valueOf[item]), ...(found.active.includes(-1) ? ['none'] : [])],
      looks,
      chosen: found.active.map((item) => (item >= 0 ? valueOf[item] : 'none')),
    }
  }

  // Each copy becomes an instance passing what's different about it.
  const instances: Element[] = [elementAt(doc, instancePath)!]
  copies.forEach((copy, n) => {
    const list = lists[n + 1]
    const next = doc.createElementNS(doc.documentElement.namespaceURI, 'instance')
    next.setAttribute('component', id)
    for (const attr of PLACEMENT) {
      const value = copy.getAttribute(attr)
      if (value !== null) next.setAttribute(attr, value)
    }
    for (const { el, index } of textProps) {
      const value = list[index].getAttribute('value')
      if (value !== null && value !== el.getAttribute('value')) next.setAttribute(textProp.get(el.getAttribute('id') ?? '') ?? el.getAttribute('id') ?? '', value)
    }
    for (const { index, attr, propName } of extra) {
      const value = list[index].getAttribute(attr)
      if (value !== null) next.setAttribute(propName, value)
    }
    copy.replaceWith(next)
    instances.push(next)
  })
  if (details) {
    details.instances = instances
    for (const key of settled) details.settled.add(key)
  }
  const propCount = textProps.length + extra.length
  const evenedNote = evened.size ? `; evened out ${[...evened].map(([attr, count]) => (count > 1 ? `${attr} ×${count}` : attr)).join(', ')} to what most copies use` : ''
  return `made component ${id} "${name}" (${propCount} prop${propCount === 1 ? '' : 's'})${evenedNote}; instances at ${instances.map((el) => pathOf(el).join('.')).join(', ')}`
}
