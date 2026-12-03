// Design-system edits that reach past one screen: promote a declaration to
// the library (with what it depends on), swap a hand-built copy onto an
// existing component, and turn raw colours into the tokens that have them.
// They work through an EditContext, so `query()` decides what a screen is and
// when something counts as changed.
import { parseColor } from '../score/util/contrast'
import { declarationBlocks, fail, handleOf, layoutRoot, parse, serialize, type Workspace } from './doc'
import { allTokens } from './read'

export interface EditContext {
  /** Every screen, opened. */
  screens(): Workspace[]
  /** The library; with `create`, an empty one when the design has none. */
  library(create: boolean): { markup: string; doc: Document } | null
  /** Marks a screen changed. */
  touch(ws: Workspace): void
  /** Marks the library changed. */
  touchLibrary(): void
}

type Kind = 'token' | 'component' | 'style'

const TOKEN_TAGS = new Set(['color', 'number', 'string'])
const STYLE_TAGS = new Set(['text-style', 'fill-style', 'effect-style'])
const BLOCK_ORDER = ['modes', 'tokens', 'styles', 'fonts', 'components']

/** A declaration by name: a token ('$x' or 'x'), a component (id or name), a style (name). */
export function declarationOf(doc: Document, rawName: string): { kind: Kind; el: Element } | null {
  const name = rawName.replace(/^\$/, '')
  for (const block of declarationBlocks(doc, 'tokens')) {
    const el = Array.from(block.children).find((child) => TOKEN_TAGS.has(child.tagName) && child.getAttribute('name') === name)
    if (el) return { kind: 'token', el }
  }
  for (const block of declarationBlocks(doc, 'components')) {
    const el = Array.from(block.children).find((child) => child.getAttribute('id') === name || child.getAttribute('name') === rawName)
    if (el) return { kind: 'component', el }
  }
  for (const block of declarationBlocks(doc, 'styles')) {
    const el = Array.from(block.children).find((child) => STYLE_TAGS.has(child.tagName) && child.getAttribute('name') === rawName)
    if (el) return { kind: 'style', el }
  }
  return null
}

/** The library's block for a tag, made (in the format's order, before the layout) when missing. */
function blockOf(doc: Document, tag: string): Element {
  const root = doc.documentElement
  const existing = Array.from(root.children).find((child) => child.tagName === tag)
  if (existing) return existing
  const block = doc.createElementNS(root.namespaceURI, tag)
  const later = Array.from(root.children).find((child) => BLOCK_ORDER.indexOf(child.tagName) > BLOCK_ORDER.indexOf(tag) || !BLOCK_ORDER.includes(child.tagName))
  root.insertBefore(block, later ?? null)
  return block
}

const BLOCK_FOR: Record<Kind, string> = { token: 'tokens', component: 'components', style: 'styles' }

/** What a declaration needs: the tokens, styles and components its markup names. */
function dependencies(el: Element): string[] {
  const names = new Set<string>()
  for (const node of [el, ...Array.from(el.getElementsByTagName('*'))]) {
    for (const attr of Array.from(node.attributes)) {
      for (const match of attr.value.matchAll(/\$([A-Za-z_][\w-]*)/g)) names.add(`$${match[1]}`)
      if (STYLE_TAGS.has(attr.name)) names.add(attr.value)
    }
    if (node.tagName === 'instance' && node.getAttribute('component')) names.add(node.getAttribute('component')!)
  }
  return [...names]
}

function removeEmptyBlock(block: Element | null): void {
  if (block && !Array.from(block.children).length) block.remove()
}

/**
 * Moves a declaration from the screens into the library, with the tokens,
 * styles and components it uses that the library doesn't have; every screen's
 * copy goes (a screen may not redeclare a library name). Copies that differ
 * between screens fail: there is no single one to move.
 */
export function promote(ctx: EditContext, rawName: string): string {
  const screens = ctx.screens()
  const existing = ctx.library(false)
  if (existing && declarationOf(existing.doc, rawName)) fail(`${rawName} is already in the library`)
  if (!screens.some((ws) => declarationOf(ws.doc, rawName))) fail(`nothing named ${rawName} is declared on any screen`)
  const library = ctx.library(true)!
  const moved: string[] = []
  const removedFrom = new Set<string>()
  const move = (name: string) => {
    if (declarationOf(library.doc, name)) return
    const holders = screens.flatMap((ws) => {
      const found = declarationOf(ws.doc, name)
      return found ? [{ ws, ...found }] : []
    })
    // A name no screen declares (a library one, or a typo lint will name) is left alone.
    if (!holders.length) return
    const markup = holders.map((holder) => serialize(holder.el))
    if (new Set(markup).size > 1) fail(`${name} is declared differently on ${holders.map((holder) => holder.ws.name).join(' and ')}; make them the same first`)
    const { kind, el } = holders[0]
    blockOf(library.doc, BLOCK_FOR[kind]).appendChild(library.doc.importNode(el, true))
    moved.push(kind === 'token' ? `$${name.replace(/^\$/, '')}` : name)
    for (const holder of holders) {
      const block = holder.el.parentElement
      holder.el.remove()
      removeEmptyBlock(block)
      removedFrom.add(holder.ws.name)
      ctx.touch(holder.ws)
    }
    // What it uses goes with it.
    for (const dependency of dependencies(el)) move(dependency)
  }
  move(rawName)
  ctx.touchLibrary()
  const [first, ...rest] = moved
  return `promoted ${first} to the library${rest.length ? ` (with ${rest.join(', ')})` : ''}; removed from ${[...removedFrom].join(', ')}`
}

/** A component visible to a screen: declared on it, or in the library. */
export function visibleComponent(ws: Workspace, id: string): Element | null {
  for (const doc of [ws.doc, ws.library?.doc]) {
    if (!doc) continue
    const found = declarationOf(doc, id)
    if (found?.kind === 'component') return found.el
  }
  return null
}

const NON_LAYER = new Set(['appearance', 'segment', 'props'])
const PLACEMENT = ['x', 'y', 'abs', 'constraint-h', 'constraint-v', 'rotation', 'w', 'h', 'opacity']

function nodes(el: Element): Element[] {
  return [el, ...Array.from(el.children).filter((child) => !NON_LAYER.has(child.tagName)).flatMap(nodes)]
}

/**
 * Replaces a hand-built copy with an instance of a component built the same
 * way, passing what the copy shows (its texts, images and other propped
 * values) as props. Returns the instance, and what the copy had that no prop
 * carries (those differences are lost: said, not hidden).
 */
export function swapOnto(ws: Workspace, el: Element, component: Element, settled: Set<string> = new Set()): { instance: Element; lost: string[] } {
  const id = component.getAttribute('id') ?? ''
  const body = Array.from(component.children).find((child) => !NON_LAYER.has(child.tagName) && child.tagName !== 'variant')
  if (!body) fail(`component ${id} has no body to compare with`)
  const mine = nodes(el)
  const theirs = nodes(body)
  if (mine.map((node) => node.tagName).join(' ') !== theirs.map((node) => node.tagName).join(' ')) {
    fail(`${handleOf(el)} isn't built like ${id} (different layers inside); swap only copies of it`)
  }
  const instance = ws.doc.createElementNS(ws.doc.documentElement.namespaceURI, 'instance')
  instance.setAttribute('component', id)
  for (const attr of PLACEMENT) {
    const value = el.getAttribute(attr)
    if (value !== null) instance.setAttribute(attr, value)
  }
  // Each prop: what the copy has at the prop's target, when it isn't the component's own.
  const propped = new Set<string>()
  for (const prop of Array.from(component.getElementsByTagName('prop'))) {
    const target = prop.getAttribute('target')
    const index = theirs.findIndex((node) => node.getAttribute('id') === target)
    if (index < 0) continue
    // The attribute a prop sets: its bind, else what its type means (as componentize writes them).
    const attr = prop.getAttribute('bind') ?? ({ image: 'src', color: 'fill', boolean: 'visible' } as Record<string, string>)[prop.getAttribute('type') ?? ''] ?? 'value'
    propped.add(`${index}:${attr}`)
    const value = mine[index].getAttribute(attr)
    if (value !== null && value !== theirs[index].getAttribute(attr)) instance.setAttribute(prop.getAttribute('name') ?? '', value)
  }
  // What differs where there's no prop for it.
  const lost: string[] = []
  mine.forEach((node, index) => {
    for (const attr of node.getAttributeNames()) {
      if (['id', 'name', 'source-id', ...(index === 0 ? PLACEMENT : [])].includes(attr) || propped.has(`${index}:${attr}`) || settled.has(`${index}:${attr}`)) continue
      if (node.getAttribute(attr) !== theirs[index].getAttribute(attr)) lost.push(`${attr} on ${handleOf(node)}`)
    }
  })
  el.replaceWith(instance)
  return { instance, lost }
}

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g
const COLOUR_ATTRS = ['fill', 'stroke', 'border', 'border-color', 'shadow', 'decoration-color', 'outline']

/**
 * Every raw colour on every screen that a token visible there already has
 * becomes that token; with `near`, also colours within that distance (0–441,
 * RGB). What has no token is listed.
 */
export function autoTokenize(ctx: EditContext, options: { near?: number } = {}): { lines: string[]; changed: number } {
  let changed = 0
  const byToken = new Map<string, number>()
  const unmatched = new Map<string, number>()
  const near = options.near ?? 0
  for (const ws of ctx.screens()) {
    const tokens = allTokens(ws).filter((token) => token.type === 'color').flatMap((token) => {
      const rgb = parseColor(token.raw[0])
      return rgb && token.raw.length === 1 ? [{ name: token.name, rgb }] : []
    })
    const root = layoutRoot(ws.doc)
    if (!root) continue
    let touched = false
    for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
      for (const attr of COLOUR_ATTRS) {
        const value = el.getAttribute(attr)
        if (!value || !HEX.test(value)) continue
        HEX.lastIndex = 0
        const next = value.replace(HEX, (hex) => {
          const rgb = parseColor(hex)
          if (!rgb) return hex
          const best = tokens.map((token) => ({ ...token, d: Math.hypot(token.rgb.r - rgb.r, token.rgb.g - rgb.g, token.rgb.b - rgb.b) + Math.abs(token.rgb.a - rgb.a) * 255 }))
            .sort((a, b) => a.d - b.d)[0]
          if (best && (best.d < 1 || best.d <= near)) {
            byToken.set(best.name, (byToken.get(best.name) ?? 0) + 1)
            changed += 1
            return `$${best.name}`
          }
          unmatched.set(hex.toLowerCase(), (unmatched.get(hex.toLowerCase()) ?? 0) + 1)
          return hex
        })
        if (next !== value) {
          el.setAttribute(attr, next)
          touched = true
        }
      }
    }
    if (touched) ctx.touch(ws)
  }
  const lines = [`tokenized ${changed} raw colour${changed === 1 ? '' : 's'}${byToken.size ? `: ${[...byToken].map(([name, count]) => `$${name} ×${count}`).join(', ')}` : ''}`]
  if (unmatched.size) lines.push(`no token for ${[...unmatched].map(([hex, count]) => `${hex} ×${count}`).join(', ')}${near ? '' : ' (--near 24 takes close ones)'}`)
  return { lines, changed }
}

/** An empty library, for a design that has none yet. */
export function emptyLibrary(): { markup: string; doc: Document } {
  const markup = '<gui version="0.4.5" name="Library">\n</gui>\n'
  return { markup: '', doc: parse(markup)! }
}

export interface IconSource {
  /** The component id: kebab-case, e.g. icon-search. */
  id: string
  /** The package path of the SVG, e.g. assets/icons/search.svg. */
  src: string
  /** A readable name: Icon/Search. */
  name?: string
}

/**
 * Icon components in the library: each a frame of the icon's size filled with
 * a colour and masked by its SVG, so the colour is a token and an instance can
 * change it (`color`). An icon that exists already is updated in place.
 */
export function addIcons(ctx: EditContext, icons: IconSource[], options: { color?: string; size?: number } = {}): string {
  if (!icons.length) fail('no icons to add')
  const library = ctx.library(true)!
  const doc = library.doc
  const ns = doc.documentElement.namespaceURI
  const size = String(options.size ?? 24)
  const colour = options.color ?? '#000000'
  // Library icons can only use the library's tokens.
  if (colour.startsWith('$') && !declarationOf(doc, colour)) {
    const elsewhere = ctx.screens().find((ws) => declarationOf(ws.doc, colour))
    fail(`${colour} isn't in the library, so library icons can't use it${elsewhere ? `: gui promote ${colour} first (it's on ${elsewhere.name})` : ''}; or give a colour the library has`)
  }
  const block = blockOf(doc, 'components')
  const added: string[] = []
  const updated: string[] = []
  for (const icon of icons) {
    if (!/^[a-z][a-z0-9-]*$/.test(icon.id)) fail(`icon ids are kebab-case: ${icon.id}`)
    const shapeId = `${icon.id}-shape`
    const existing = Array.from(block.children).find((child) => child.getAttribute('id') === icon.id)
    if (existing) {
      const shape = existing.querySelector(`[id="${shapeId}"]`) ?? fail(`${icon.id} exists but isn't an icon component (no ${shapeId}); pick another id`)
      shape.setAttribute('mask-src', icon.src)
      shape.setAttribute('w', size)
      shape.setAttribute('h', size)
      updated.push(icon.id)
      continue
    }
    const component = doc.createElementNS(ns, 'component')
    component.setAttribute('id', icon.id)
    component.setAttribute('name', icon.name ?? `Icon/${icon.id.replace(/^icon-/, '').replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}`)
    const props = doc.createElementNS(ns, 'props')
    const prop = doc.createElementNS(ns, 'prop')
    prop.setAttribute('name', 'color')
    prop.setAttribute('type', 'color')
    prop.setAttribute('target', shapeId)
    props.appendChild(prop)
    component.appendChild(props)
    const shape = doc.createElementNS(ns, 'frame')
    shape.setAttribute('id', shapeId)
    shape.setAttribute('w', size)
    shape.setAttribute('h', size)
    shape.setAttribute('fill', colour)
    shape.setAttribute('mask-src', icon.src)
    component.appendChild(shape)
    block.appendChild(component)
    added.push(icon.id)
  }
  ctx.touchLibrary()
  const first = added[0] ?? updated[0]
  return [
    added.length ? `added ${added.length} icon component${added.length === 1 ? '' : 's'} to the library (${added.join(', ')})` : '',
    updated.length ? `updated ${updated.join(', ')}` : '',
    `place one with <instance component="${first}" color="…" />`,
  ].filter(Boolean).join('; ')
}
