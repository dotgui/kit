// `similar`: layers built the same way, grouped, with the component each group
// would become. A fingerprint keeps the shape (tags, child order, roles,
// instances' components) and leaves out content (text, images, colours,
// numbers), so copies match even when what they show differs. What differs
// between the copies, place by place, is the component's API:
//   text or image only               → a prop, named from the layer or its content
//   style values that change together → a variant axis
//   numbers a small step apart        → drift, not a variant
//   a layer only some copies have     → an on/off option (a boolean)
//   another component in the same spot → a slot
// Copies match when about 80% of their layers line up place by place, so a
// card with an optional badge joins the cards. A group that matches an
// existing component's body is a swap onto it.
import { handleOf, isDeclaration, layoutRoot, type Workspace } from '../query/doc'
import { componentElements } from '../query/read'
import { screensOf } from '../query/design'
import { propName, slug } from '../query/naming'

export interface SimilarUse {
  screen: string
  handle: string
  /** Built exactly like the group's model; a near copy differs in an optional layer or two. */
  exact?: boolean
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

/** A layer only some copies have: an on/off option. */
export interface SimilarBoolean {
  name: string
  /** How many copies have it. */
  on: number
}

/** One place where copies put different components: an instance swap. */
export interface SimilarSlot {
  name: string
  components: string[]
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
  booleans: SimilarBoolean[]
  slots: SimilarSlot[]
  /** How many copies are built exactly like the model (the rest are near copies). */
  exact: number
  /** The lowest match among the copies, 0–1: 1 when all are built the same. */
  match: number
  /** The role the copies declare, if they do: they're meant as one thing. */
  role?: string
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
  /** How much of two copies must line up to be one group, 0–1. Default 0.8. */
  threshold?: number
}

/** How much copies that declare the same control role must line up. */
const ROLE_THRESHOLD = 0.5
/**
 * Roles that name one control or bar an app has a single design for (a nav
 * bar with or without a back arrow is still the nav bar). Containers like
 * card, table or dialog hold anything, so they match on shape alone.
 */
const CONTROL_ROLES = new Set([
  'top-navigation-bar', 'tab-bar', 'toolbar', 'navigation-menu', 'button', 'floating-action-button', 'search-bar', 'text-field',
  'text-area', 'segmented-control', 'chip', 'badge', 'avatar', 'switch', 'checkbox', 'radio-button', 'slider', 'stepper',
  'pagination', 'breadcrumb', 'select', 'combobox', 'hyperlink', 'item-indicator', 'progress-indicator', 'loading-indicator',
  'toast', 'banner', 'alert', 'date-picker', 'time-picker',
])

function controlRole(root: string): boolean {
  return CONTROL_ROLES.has(root.split(':')[1] ?? '')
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

export function layerChildren(el: Element): Element[] {
  return Array.from(el.children).filter((child) => !NON_LAYER.has(child.tagName))
}

/** The shape: tag, role, an instance's component, and the children's shapes in order. */
export function fingerprint(el: Element, memo: Map<Element, string>): string {
  const known = memo.get(el)
  if (known !== undefined) return known
  const own = [el.tagName, el.getAttribute('role') ?? '', el.tagName === 'instance' ? el.getAttribute('component') ?? '' : ''].join(':')
  const value = `${own}(${layerChildren(el).map((child) => fingerprint(child, memo)).join(',')})`
  memo.set(el, value)
  return value
}

/** The layers of a subtree in a fixed order, so copies line up place by place. */
export function nodes(el: Element): Element[] {
  return [el, ...layerChildren(el).flatMap(nodes)]
}

/** Each layer of a subtree as depth, tag and role: what alignment compares (instances align whatever their component). */
export function signatures(el: Element): string[] {
  const out: string[] = []
  const walk = (node: Element, depth: number) => {
    out.push(`${depth}:${node.tagName}:${node.getAttribute('role') ?? ''}`)
    for (const child of layerChildren(node)) walk(child, depth + 1)
  }
  walk(el, 0)
  return out
}

/** The longest common subsequence of two signature lists, as index pairs. */
function lcs(a: string[], b: string[]): Array<[number, number]> {
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  }
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pairs.push([i, j])
      i += 1
      j += 1
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1
    else j += 1
  }
  return pairs
}

/** How much of two subtrees lines up, 0–1. */
export function likeness(a: string[], b: string[]): number {
  return (2 * lcs(a, b).length) / (a.length + b.length)
}

/** A layer's label for an option: its own name or role, else what kind of layer it is (words differ per copy: that's a prop). */
function layerLabel(el: Element): string {
  const own = el.getAttribute('name') ?? el.getAttribute('role')
  if (own && !/^(frame|group|col|row|stack|text|img|image)\s*\d*$/i.test(own)) return slug(own)
  if (el.tagName === 'img') return 'icon'
  if (el.tagName === 'instance') return slug(el.getAttribute('component') ?? 'instance')
  return el.tagName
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

/**
 * The API of a group: the model's layers place by place, each copy's matching
 * layer (or none). Exact copies line up one to one; near copies by alignment.
 */
function api(model: Element, copies: Element[]): Pick<SimilarGroup, 'props' | 'variants' | 'drift' | 'differs' | 'booleans' | 'slots'> {
  const modelNodes = nodes(model)
  const modelSigs = signatures(model)
  const aligned = copies.map((copy) => {
    const copyNodes = nodes(copy)
    const map = new Map<number, number>(lcs(modelSigs, signatures(copy)))
    const matched = new Set(map.values())
    return { copyNodes, map, matched }
  })
  const props: SimilarProp[] = []
  const used = new Set<string>()
  let textIndex = 0
  const styleDiffs: Array<{ key: string; values: string[] }> = []
  const booleans: SimilarBoolean[] = []
  const slots: SimilarSlot[] = []
  const missingAt = new Set<number>()
  modelNodes.forEach((node, index) => {
    const column = aligned.map(({ copyNodes, map }) => (map.has(index) ? copyNodes[map.get(index)!] : null))
    const present = column.filter((el): el is Element => el !== null)
    // A layer some copies lack: an option (reported at its top, not for each layer inside).
    if (present.length < copies.length) {
      missingAt.add(index)
      const parent = node.parentElement ? modelNodes.indexOf(node.parentElement) : -1
      if (!missingAt.has(parent) || parent < 0) booleans.push({ name: layerLabel(node), on: present.length })
      return
    }
    const attrs = new Set(present.flatMap((el) => el.getAttributeNames()))
    for (const attr of attrs) {
      if (IGNORED.has(attr)) continue
      const values = present.map((el) => el.getAttribute(attr) ?? '')
      if (new Set(values).size === 1) continue
      if (attr === 'component') {
        slots.push({ name: layerLabel(node), components: [...new Set(values)] })
        continue
      }
      if (CONTENT.has(attr)) {
        const type = attr === 'src' ? 'image' : 'text'
        props.push({ name: propName(node, values, used, type === 'text' ? textIndex++ : 0), type, values: [...new Set(values)].slice(0, 4) })
        continue
      }
      // Same rows in the same place: index the place so two `fill`s stay apart.
      styleDiffs.push({ key: `${index === 0 ? '' : `${node.tagName}${index}.`}${attr}`, values })
    }
  })
  // Layers copies have that the model doesn't: options too, counted by kind.
  const reorders: string[] = []
  const extras = new Map<string, { label: string; on: number }>()
  aligned.forEach(({ copyNodes, matched }) => {
    const seen = new Set<string>()
    copyNodes.forEach((node, index) => {
      if (matched.has(index)) return
      const parent = node.parentElement ? copyNodes.indexOf(node.parentElement) : -1
      if (parent >= 0 && !matched.has(parent)) return
      const label = layerLabel(node)
      if (seen.has(label)) return
      seen.add(label)
      extras.set(label, { label, on: (extras.get(label)?.on ?? 0) + 1 })
    })
  })
  for (const { label, on } of extras.values()) {
    // The model lacks it in one place and the others have it in another: the same layer, reordered.
    const missing = booleans.findIndex((option) => option.name === label && option.on + on === copies.length)
    if (missing >= 0) {
      booleans.splice(missing, 1)
      reorders.push(label)
      continue
    }
    // A layer some copies add, where the model has none: named apart from the model's own.
    booleans.push({ name: booleans.some((option) => option.name === label) ? `extra ${label}` : label, on })
  }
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
          const label = fill === '' ? 'none' : fill?.startsWith('$') ? fill.slice(1) : fill ?? `v${[...combos.values()].indexOf(entry) + 1}`
          return { value: label, count: entry.count, attrs: entry.attrs }
        }),
      })
    }
  }
  // Too many combinations for an axis: say what differs, and leave the decision to the reader.
  const differs = [
    ...(variants.length ? [] : varying.map((diff) => ({ attr: diff.key, distinct: new Set(diff.values).size }))),
    ...reorders.map((label) => ({ attr: `order of ${label}`, distinct: 2 })),
  ]
  // The same drift in several places (every icon's w and h) is one line.
  const merged = new Map<string, SimilarDrift>()
  for (const item of drift) {
    const key = `${item.attr.split('.').pop()}|${item.values.map((value) => `${value.value}:${value.count}`).join(',')}`
    const known = merged.get(key)
    if (known) known.attr = `${known.attr}, ${item.attr}`
    else merged.set(key, { ...item })
  }
  return { props, variants, drift: [...merged.values()], differs, booleans, slots }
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
  const threshold = options.threshold ?? 0.8
  const memo = new Map<Element, string>()
  // Every container worth a component, by exact shape.
  const byShape = new Map<string, { copies: Array<{ el: Element; ws: Workspace }>; sigs: string[]; root: string }>()
  for (const screen of screens) {
    const root = layoutRoot(screen.doc)
    if (!root) continue
    for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
      if (!CONTAINERS.has(el.tagName) || el === root || isDeclaration(el)) continue
      if (nodes(el).length < minSize) continue
      const shape = fingerprint(el, memo)
      const entry = byShape.get(shape) ?? { copies: [], sigs: signatures(el), root: `${el.tagName}:${el.getAttribute('role') ?? ''}` }
      entry.copies.push({ el, ws: screen })
      byShape.set(shape, entry)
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
  // Clusters: the most used shape leads; shapes of the same kind that line up
  // with it (threshold) join it. Exact shapes are compared by size first.
  const shapes = [...byShape].sort((a, b) => b[1].copies.length - a[1].copies.length || b[1].sigs.length - a[1].sigs.length)
  const taken = new Set<string>()
  const clusters: Array<{ shape: string; members: Array<{ shape: string; match: number }> }> = []
  for (const [shape, entry] of shapes) {
    if (taken.has(shape)) continue
    taken.add(shape)
    const members = [{ shape, match: 1 }]
    for (const [other, otherEntry] of shapes) {
      if (taken.has(other) || otherEntry.root !== entry.root) continue
      // A declared role says the author meant one thing (a nav bar with or without a back arrow): a looser match will do.
      const bar = controlRole(entry.root) ? Math.min(threshold, ROLE_THRESHOLD) : threshold
      const ratio = otherEntry.sigs.length / entry.sigs.length
      // A match of `bar` allows sizes up to (2 - bar) / bar apart (1.5× at 0.8).
      if (ratio < bar / (2 - bar) || ratio > (2 - bar) / bar) continue
      const match = likeness(entry.sigs, otherEntry.sigs)
      if (match < bar) continue
      taken.add(other)
      members.push({ shape: other, match })
    }
    clusters.push({ shape, members })
  }
  type Copy = { el: Element; ws: Workspace; exact: boolean; match: number }
  let candidates = clusters.map((cluster) => {
    const copies: Copy[] = cluster.members.flatMap(({ shape, match }) => byShape.get(shape)!.copies.map((copy) => ({ ...copy, exact: shape === cluster.shape, match })))
    // A copy inside another copy of the same group isn't a separate use.
    const kept = copies.filter((copy) => !copies.some((other) => other.el !== copy.el && other.el.contains(copy.el)))
    return { shape: cluster.shape, copies: kept }
  }).filter(({ copies }) => copies.length >= minUses)
    // One built-the-same copy and loose near ones is two different things, unless a control role says otherwise.
    .filter(({ copies }) => copies.filter((copy) => copy.exact).length >= 2 || Math.min(...copies.map((copy) => copy.match)) >= 0.9 || CONTROL_ROLES.has(copies[0].el.getAttribute('role') ?? ''))
  // Drop a group when every copy sits inside a copy of another reported group.
  const inside = (el: Element, others: Array<{ el: Element }>) => others.some((other) => other.el !== el && other.el.contains(el))
  candidates = candidates.filter(({ shape, copies }) => !candidates.some((other) => other.shape !== shape && other.copies.length >= copies.length && copies.every(({ el }) => inside(el, other.copies))))
  let groups: SimilarGroup[] = candidates.map(({ shape, copies }) => {
    // The model is an exact copy; the API is worked out against it.
    const model = copies.find((copy) => copy.exact) ?? copies[0]
    const ordered = [model, ...copies.filter((copy) => copy !== model)]
    const elements = ordered.map(({ el }) => el)
    const { props, variants, drift, differs, booleans, slots } = api(model.el, elements)
    const uses = ordered.map(({ el, ws: screen, exact }) => ({ screen: screen.name, handle: handleOf(el), exact }))
    return {
      id: `repeat:${hash(shape)}`,
      name: groupName(elements, props),
      count: ordered.length,
      screens: [...new Set(uses.map((use) => use.screen))],
      uses,
      props,
      variants,
      drift,
      differs,
      booleans,
      slots,
      exact: ordered.filter((copy) => copy.exact).length,
      match: Math.round(Math.min(...ordered.map((copy) => copy.match)) * 100) / 100,
      ...(model.el.getAttribute('role') ? { role: model.el.getAttribute('role')! } : {}),
      ...(bodies.has(shape) ? { sameAs: bodies.get(shape) } : {}),
      size: nodes(model.el).length,
    }
  })
  if (options.like) {
    const { screen, handle } = options.like
    groups = groups.filter((group) => group.uses.some((use) => use.screen === screen && use.handle === handle))
  }
  // Biggest saving first: bigger copies count more than more copies, and a declared role (a tab bar, a button) more again.
  const weight = (group: SimilarGroup) => group.count * group.screens.length * (group.size - 1) ** 2 * (group.role ? 3 : 1)
  groups.sort((a, b) => weight(b) - weight(a))
  return { covered: screens.length, total: screens.length, groups }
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
    const near = group.count - group.exact
    const built = near ? `, ${group.exact} built the same, ${near} near (${Math.round(group.match * 100)}%+)` : ''
    lines.push(`${group.id}  "${group.name}"  ×${group.count}${multi ? ` on ${group.screens.length} screen${group.screens.length === 1 ? '' : 's'}` : ''}  (${group.size} layers each${built})`)
    const where = multi
      ? group.screens.map((screen) => `${screen} ${list(group.uses.filter((use) => use.screen === screen), 3, (use) => `${use.handle}${use.exact === false ? '~' : ''}`)}`)
      : [list(group.uses, 6, (use) => `${use.handle}${use.exact === false ? '~' : ''}`)]
    lines.push(`  uses      ${list(where, 4, (text) => text)}${near ? '   (~ near copy)' : ''}`)
    if (group.props.length) lines.push(`  props     ${group.props.map((prop) => `${prop.name} (${prop.type})`).join(', ')}`)
    for (const axis of group.variants) lines.push(`  variants  ${axis.name}: ${axis.values.map((value) => `${value.value} ×${value.count}`).join(' | ')}`)
    if (group.booleans.length) lines.push(`  options   ${group.booleans.map((option) => `${option.name} (on in ${option.on} of ${group.count})`).join(' · ')}`)
    for (const slot of group.slots) lines.push(`  slot      ${slot.name}: ${slot.components.join(' | ')}`)
    for (const item of group.drift) lines.push(`  drift     ${item.attr} ${item.values.map((value) => `${value.value} ×${value.count}`).join(' | ')} → ${item.suggest}`)
    if (group.differs.length) lines.push(`  differs   ${list(group.differs, 6, (item) => `${item.attr} (${item.distinct} values)`)}: overrides, or not one thing`)
    if (group.sameAs) lines.push(`  same as   component ${group.sameAs}: gui swap ${group.id} --component ${group.sameAs}`)
    else if (group.exact >= 2 || !near) {
      lines.push(`  make it   gui componentize ${group.id} --name "${group.name}"${near ? `   (the ${group.exact} built the same; the ${near} near ones keep their options until components can switch layers on and off)` : ''}`)
    } else {
      lines.push(`  make it   no two copies are built the same: match their optional layers first, then gui componentize ${group.id}`)
    }
  }
  if (result.groups.length > limit) lines.push(`… +${result.groups.length - limit} more groups; pass --limit`)
  lines.push(`covered ${result.covered} of ${result.total} screens · ${result.groups.length} group${result.groups.length === 1 ? '' : 's'}`)
  return lines
}
