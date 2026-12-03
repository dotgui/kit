// `similar`: layers built the same way, grouped, with the component each group
// would become. A fingerprint keeps the shape (tags, child order, roles,
// instances' components) and leaves out content (text, images, colours,
// numbers), so copies match even when what they show differs. What differs
// between the copies, place by place, is the component's API:
//   text or image only               → a prop, named from the layer or its content
//   style values that change together → a variant axis
//   numbers a small step apart        → drift, not a variant
// A group that matches an existing component's body is a swap onto it.
import { handleOf, isDeclaration, layoutRoot, type Workspace } from '../query/doc'
import { componentElements } from '../query/read'
import { screensOf } from '../query/design'

export interface SimilarUse {
  screen: string
  handle: string
}

export interface SimilarProp {
  name: string
  type: 'text' | 'image'
  /** A few of the values the copies have. */
  values: string[]
}

export interface SimilarAxis {
  name: string
  values: Array<{ value: string; count: number; attrs: Record<string, string> }>
}

export interface SimilarDrift {
  attr: string
  values: Array<{ value: string; count: number }>
  suggest: string
}

/** A look that differs between copies with no pattern to make an axis from: overrides, or a sign they aren't one thing. */
export interface SimilarDiffer {
  attr: string
  distinct: number
}

export interface SimilarGroup {
  /** Stable while the shape is the same: `repeat:1f3a`. */
  id: string
  name: string
  count: number
  screens: string[]
  uses: SimilarUse[]
  props: SimilarProp[]
  variants: SimilarAxis[]
  drift: SimilarDrift[]
  differs: SimilarDiffer[]
  /** An existing component with the same body: swap onto it rather than make a new one. */
  sameAs?: string
  /** How many layers each copy has: a bigger group is a bigger saving. */
  size: number
}

export interface SimilarResult {
  covered: number
  total: number
  groups: SimilarGroup[]
}

export interface SimilarOptions {
  /** Only groups with at least this many copies. Default 2. */
  minUses?: number
  /** Only groups whose copies have at least this many layers. Default 3. */
  minSize?: number
  /** Only the group of this layer: `{ screen, handle }`. */
  like?: SimilarUse
}

const CONTAINERS = new Set(['col', 'row', 'stack', 'frame', 'grid', 'group'])
const NON_LAYER = new Set(['appearance', 'segment', 'props'])
/** Attributes that carry content, not look: props, never variants. */
const CONTENT = new Set(['value', 'src', 'href', 'alt'])
/** Attributes that identify or place a copy: neither props nor variants. */
const IGNORED = new Set(['id', 'name', 'source-id', 'x', 'y', 'slot', 'description'])

function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 4)
}

function layerChildren(el: Element): Element[] {
  return Array.from(el.children).filter((child) => !NON_LAYER.has(child.tagName))
}

/** The shape: tag, role, an instance's component, and the children's shapes in order. */
function fingerprint(el: Element, memo: Map<Element, string>): string {
  const known = memo.get(el)
  if (known !== undefined) return known
  const own = [el.tagName, el.getAttribute('role') ?? '', el.tagName === 'instance' ? el.getAttribute('component') ?? '' : ''].join(':')
  const value = `${own}(${layerChildren(el).map((child) => fingerprint(child, memo)).join(',')})`
  memo.set(el, value)
  return value
}

/** The layers of a subtree in a fixed order, so copies line up place by place. */
function nodes(el: Element): Element[] {
  return [el, ...layerChildren(el).flatMap(nodes)]
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'value'
}

const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i

/** A prop's name: the layer's own name or role, else what its text looks like, else its place. */
function propName(el: Element, values: string[], used: Set<string>, textIndex: number): string {
  const own = el.getAttribute('name') ?? el.getAttribute('role')
  let name = own && !/^(text|img|image|frame|rectangle|group|vector)\s*\d*$/i.test(own) ? slug(own) : ''
  if (!name && el.tagName === 'img') name = 'image'
  if (!name) {
    const all = (test: (value: string) => boolean) => values.length > 0 && values.every(test)
    if (all((value) => /^[$€£¥₹]\s?[\d.,]+|[\d.,]+\s?[$€£¥₹]$/.test(value.trim()))) name = 'price'
    else if (all((value) => /^\d{1,2}:\d{2}(\s?[ap]m)?$/i.test(value.trim()))) name = 'time'
    else if (all((value) => MONTH.test(value) || /^\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?$/.test(value.trim()))) name = 'date'
    else if (all((value) => /^[A-Z]{3}$/.test(value.trim()))) name = 'code'
    else if (all((value) => /^[\d.,%+-]+$/.test(value.trim()))) name = 'number'
    else name = ['title', 'subtitle', 'detail'][textIndex] ?? `text-${textIndex + 1}`
  }
  let unique = name
  for (let n = 2; used.has(unique); n += 1) unique = `${name}-${n}`
  used.add(unique)
  return unique
}

/** A group's name: the copies' shared layer name (digits dropped), its role, or its first text prop. */
function groupName(copies: Element[], props: SimilarProp[]): string {
  const names = copies.map((el) => (el.getAttribute('name') ?? '').replace(/\s*\d+$/, '').trim()).filter(Boolean)
  const common = names.length === copies.length && new Set(names).size === 1 ? names[0] : ''
  if (common && !/^(frame|group|col|row|stack)$/i.test(common)) return common
  const role = copies[0].getAttribute('role')
  if (role) return role.replace(/-/g, ' ')
  if (props[0]) return `${props[0].name} ${copies[0].tagName}`
  return `${copies[0].tagName} group`
}

/** The API of a group of copies with the same shape. */
function api(copies: Element[]): Pick<SimilarGroup, 'props' | 'variants' | 'drift' | 'differs'> {
  const lists = copies.map(nodes)
  const props: SimilarProp[] = []
  const used = new Set<string>()
  let textIndex = 0
  // Style differences, place by place, gathered per copy to find what changes together.
  const styleDiffs: Array<{ key: string; values: string[] }> = []
  lists[0].forEach((model, index) => {
    const column = lists.map((list) => list[index])
    const attrs = new Set(column.flatMap((el) => el.getAttributeNames()))
    for (const attr of attrs) {
      if (IGNORED.has(attr)) continue
      const values = column.map((el) => el.getAttribute(attr) ?? '')
      if (new Set(values).size === 1) continue
      if (CONTENT.has(attr)) {
        const type = attr === 'src' ? 'image' : 'text'
        props.push({ name: propName(model, values, used, type === 'text' ? textIndex++ : 0), type, values: [...new Set(values)].slice(0, 4) })
        continue
      }
      // Same rows in the same place: index the place so two `fill`s stay apart.
      styleDiffs.push({ key: `${index === 0 ? '' : `${model.tagName}${index}.`}${attr}`, values })
    }
  })
  const drift: SimilarDrift[] = []
  const varying = styleDiffs.filter((diff) => {
    const numbers = diff.values.map((value) => Number.parseFloat(value))
    const allNumbers = numbers.every((n, i) => Number.isFinite(n) && String(n) === diff.values[i].trim())
    if (!allNumbers) return true
    // Numbers close together are drift: report the common value.
    const max = Math.max(...numbers)
    const min = Math.min(...numbers)
    if (max - min > max * 0.15) return true
    const counts = new Map<string, number>()
    for (const value of diff.values) counts.set(value, (counts.get(value) ?? 0) + 1)
    const ranked = [...counts].sort((a, b) => b[1] - a[1])
    drift.push({ attr: diff.key, values: ranked.map(([value, count]) => ({ value, count })), suggest: ranked[0][0] })
    return false
  })
  const variants: SimilarAxis[] = []
  if (varying.length) {
    // Each copy's combination of the varying values; few combinations make an axis.
    const signature = (copy: number) => varying.map((diff) => diff.values[copy]).join('|')
    const combos = new Map<string, { count: number; attrs: Record<string, string> }>()
    copies.forEach((_, copy) => {
      const key = signature(copy)
      const entry = combos.get(key) ?? { count: 0, attrs: Object.fromEntries(varying.map((diff) => [diff.key, diff.values[copy]])) }
      entry.count += 1
      combos.set(key, entry)
    })
    if (combos.size <= Math.max(2, Math.min(5, Math.floor(copies.length / 2)))) {
      const fills = varying.find((diff) => /(^|\.)fill$/.test(diff.key))
      const axisName = varying.every((diff) => /fill|color|stroke|border/.test(diff.key)) ? 'tone' : 'variant'
      variants.push({
        name: axisName,
        values: [...combos].map(([, entry]) => {
          // Name each value from its fill token ($amber → amber), else number them.
          const fill = fills ? entry.attrs[fills.key] : undefined
          const label = fill?.startsWith('$') ? fill.slice(1) : fill ?? `v${[...combos.values()].indexOf(entry) + 1}`
          return { value: label, count: entry.count, attrs: entry.attrs }
        }),
      })
    }
  }
  // Too many combinations for an axis: say what differs, and leave the decision to the reader.
  const differs = variants.length ? [] : varying.map((diff) => ({ attr: diff.key, distinct: new Set(diff.values).size }))
  // The same drift in several places (every icon's w and h) is one line.
  const merged = new Map<string, SimilarDrift>()
  for (const item of drift) {
    const key = `${item.attr.split('.').pop()}|${item.values.map((value) => `${value.value}:${value.count}`).join(',')}`
    const known = merged.get(key)
    if (known) known.attr = `${known.attr}, ${item.attr}`
    else merged.set(key, { ...item })
  }
  return { props, variants, drift: [...merged.values()], differs }
}

/**
 * Groups of layers built the same way, on every screen: biggest saving first
 * (copies × layers per copy). Instances are already components and are left
 * out; a group inside every copy of a bigger group is part of it.
 */
export function similar(ws: Workspace, options: SimilarOptions = {}): SimilarResult {
  const screens = screensOf(ws)
  const minUses = options.minUses ?? 2
  const minSize = options.minSize ?? 3
  const memo = new Map<Element, string>()
  const byShape = new Map<string, Array<{ el: Element; ws: Workspace }>>()
  for (const screen of screens) {
    const root = layoutRoot(screen.doc)
    if (!root) continue
    for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
      if (!CONTAINERS.has(el.tagName) || el === root || isDeclaration(el)) continue
      if (nodes(el).length < minSize) continue
      const shape = fingerprint(el, memo)
      byShape.set(shape, [...(byShape.get(shape) ?? []), { el, ws: screen }])
    }
  }
  // Component bodies, to recognise a hand-built copy of one.
  const bodies = new Map<string, string>()
  for (const doc of [...screens.map((screen) => screen.doc), ...(ws.library ? [ws.library.doc] : [])]) {
    for (const component of componentElements(doc)) {
      const body = layerChildren(component)[0]
      if (body) bodies.set(fingerprint(body, memo), component.getAttribute('id') ?? '')
    }
  }
  let candidates = [...byShape].filter(([, copies]) => copies.length >= minUses)
  // Drop a group when every copy sits inside a copy of another reported group.
  const inside = (el: Element, others: Array<{ el: Element }>) => others.some((other) => other.el !== el && other.el.contains(el))
  candidates = candidates.filter(([shape, copies]) => !candidates.some(([otherShape, others]) => otherShape !== shape && others.length >= copies.length && copies.every(({ el }) => inside(el, others))))
  let groups: SimilarGroup[] = candidates.map(([shape, copies]) => {
    const elements = copies.map(({ el }) => el)
    const { props, variants, drift, differs } = api(elements)
    const uses = copies.map(({ el, ws: screen }) => ({ screen: screen.name, handle: handleOf(el) }))
    return {
      id: `repeat:${hash(shape)}`,
      name: groupName(elements, props),
      count: copies.length,
      screens: [...new Set(uses.map((use) => use.screen))],
      uses,
      props,
      variants,
      drift,
      differs,
      ...(bodies.has(shape) ? { sameAs: bodies.get(shape) } : {}),
      size: nodes(elements[0]).length,
    }
  })
  if (options.like) {
    const { screen, handle } = options.like
    groups = groups.filter((group) => group.uses.some((use) => use.screen === screen && use.handle === handle))
  }
  // Biggest saving first: bigger copies count more than more copies, and a declared role (a tab bar, a button) more again.
  const weight = (group: SimilarGroup) => group.count * group.screens.length * (group.size - 1) ** 2 * (roleOf(group) ? 3 : 1)
  groups.sort((a, b) => weight(b) - weight(a))
  return { covered: screens.length, total: screens.length, groups }
}

function roleOf(group: SimilarGroup): boolean {
  return group.name.includes(' ') && !/ (col|row|stack|frame|grid|group)$/.test(group.name)
}

function list<T>(items: T[], max: number, show: (item: T) => string): string {
  return items.length > max ? `${items.slice(0, max).map(show).join(', ')}, …` : items.map(show).join(', ')
}

/** The groups as lines for an agent: each group, its uses, its API, and how to make it. */
export function similarText(result: SimilarResult, options: { limit?: number } = {}): string[] {
  const limit = options.limit ?? 15
  const multi = result.total > 1
  const lines: string[] = []
  for (const group of result.groups.slice(0, limit)) {
    lines.push(`${group.id}  "${group.name}"  ×${group.count}${multi ? ` on ${group.screens.length} screen${group.screens.length === 1 ? '' : 's'}` : ''}  (${group.size} layers each)`)
    const where = multi
      ? group.screens.map((screen) => `${screen} ${list(group.uses.filter((use) => use.screen === screen), 3, (use) => use.handle)}`)
      : [list(group.uses, 6, (use) => use.handle)]
    lines.push(`  uses      ${list(where, 4, (text) => text)}`)
    if (group.props.length) lines.push(`  props     ${group.props.map((prop) => `${prop.name} (${prop.type})`).join(', ')}`)
    for (const axis of group.variants) lines.push(`  variants  ${axis.name}: ${axis.values.map((value) => `${value.value} ×${value.count}`).join(' | ')}`)
    for (const item of group.drift) lines.push(`  drift     ${item.attr} ${item.values.map((value) => `${value.value} ×${value.count}`).join(' | ')} → ${item.suggest}`)
    if (group.differs.length) lines.push(`  differs   ${list(group.differs, 6, (item) => `${item.attr} (${item.distinct} values)`)}: overrides, or not one thing`)
    const first = group.uses[0]
    const others = group.uses.slice(1).map((use) => use.handle)
    if (group.sameAs) lines.push(`  same as   component ${group.sameAs}: swap these onto it rather than make a new one`)
    else if (group.screens.length === 1) lines.push(`  make it   gui componentize${multi ? ` --screen ${first.screen}` : ''} ${first.handle} --name "${group.name}" --also ${list(others, 8, (text) => text)}`)
    else lines.push(`  make it   one component for all ${group.screens.length} screens, in the library (componentize works on one screen for now)`)
  }
  if (result.groups.length > limit) lines.push(`… +${result.groups.length - limit} more groups; pass --limit`)
  lines.push(`covered ${result.covered} of ${result.total} screens · ${result.groups.length} group${result.groups.length === 1 ? '' : 's'}`)
  return lines
}
