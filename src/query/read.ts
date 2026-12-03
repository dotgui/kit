// Commands that look at the design without changing it. Each answers in a few
// short lines, capped, with a hint for narrowing when there's more.
import {
  cmd,
  compactMarkup,
  declarationBlocks,
  describe,
  fail,
  handleOf,
  isDeclaration,
  layoutRoot,
  otherScreens,
  parse,
  resolve,
  short,
  type Workspace,
} from './doc'

const SHAPE_TAGS = new Set(['rect', 'ellipse', 'line', 'shape'])
const TOKEN_TAGS = new Set(['color', 'number', 'string'])
const STYLE_TAGS = new Set(['text-style', 'fill-style', 'effect-style'])
const STYLE_ATTR: Record<string, string> = { 'text-style': 'text-style', 'fill-style': 'fill-style', 'effect-style': 'effect-style' }
const REF = /\$([A-Za-z_][A-Za-z0-9_-]*)/g
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})(?![0-9a-fA-F])/g

export function more(count: number, shown: number, hint: string): string[] {
  return count > shown ? [`… +${count - shown} more; ${hint}`] : []
}

/** The nearest named ancestors, for telling matches apart: `in "Cart" › "Footer"`. */
function where(el: Element): string {
  const names: string[] = []
  for (let node = el.parentElement; node && node.tagName !== 'gui' && names.length < 2; node = node.parentElement) {
    const name = node.getAttribute('name')
    if (name) names.unshift(`"${short(name, 24)}"`)
  }
  return names.length ? ` · in ${names.join(' › ')}` : ''
}

// ── Declarations ──

interface Token {
  name: string
  type: string
  values: string
  /** The single value, or each mode's value, for matching raw colours. */
  raw: string[]
  library: boolean
}

function tokenValues(el: Element): { text: string; raw: string[] } {
  const value = el.getAttribute('value')
  if (value !== null) return { text: value, raw: [value] }
  const modes = Array.from(el.attributes).filter((attr) => !['name', 'description', 'value'].includes(attr.name))
  return { text: modes.map((attr) => `${attr.name}=${attr.value}`).join(' '), raw: modes.map((attr) => attr.value) }
}

export function allTokens(ws: Workspace): Token[] {
  const tokens: Token[] = []
  const seen = new Set<string>()
  const collect = (doc: Document, library: boolean) => {
    for (const block of declarationBlocks(doc, 'tokens')) {
      for (const el of Array.from(block.children)) {
        // A screen may carry a copy of library names: list each once.
        if (!TOKEN_TAGS.has(el.tagName) || seen.has(el.getAttribute('name') ?? '')) continue
        seen.add(el.getAttribute('name') ?? '')
        const { text, raw } = tokenValues(el)
        tokens.push({ name: el.getAttribute('name') ?? '', type: el.tagName, values: text, raw, library })
      }
    }
  }
  collect(ws.doc, false)
  if (ws.library) collect(ws.library.doc, true)
  return tokens
}

export function styleElements(doc: Document): Element[] {
  return declarationBlocks(doc, 'styles').flatMap((block) => Array.from(block.children).filter((el) => STYLE_TAGS.has(el.tagName)))
}

export function componentElements(doc: Document): Element[] {
  return declarationBlocks(doc, 'components').flatMap((block) =>
    Array.from(block.children).filter((el) => el.tagName === 'component' || el.tagName === 'component-set'))
}

function findComponent(ws: Workspace, id: string): { el: Element; library: boolean } | null {
  for (const [doc, library] of [[ws.doc, false], [ws.library?.doc, true]] as const) {
    if (!doc) continue
    for (const el of componentElements(doc)) {
      if (el.getAttribute('id') === id) return { el, library }
      const variant = Array.from(el.children).find((child) => child.tagName === 'variant' && child.getAttribute('id') === id)
      if (variant) return { el, library }
    }
  }
  return null
}

/** `$name` references by name, counted over every attribute of the document. */
export function tokenRefCounts(doc: Document | undefined): Map<string, number> {
  const counts = new Map<string, number>()
  if (!doc) return counts
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    for (const attr of Array.from(el.attributes)) {
      for (const match of attr.value.matchAll(REF)) counts.set(match[1], (counts.get(match[1]) ?? 0) + 1)
    }
  }
  return counts
}

function attrCounts(doc: Document | undefined, attr: string): Map<string, number> {
  const counts = new Map<string, number>()
  if (!doc) return counts
  for (const el of Array.from(doc.querySelectorAll(`[${attr}]`))) {
    const value = el.getAttribute(attr) ?? ''
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return counts
}

function usesText(here: number, library: number): string {
  return library ? `${here} here, ${library} in library` : `${here} use${here === 1 ? '' : 's'}`
}

export function matchesFilter(text: string, filter?: string): boolean {
  return !filter || text.toLowerCase().includes(filter.toLowerCase())
}

export function tokensCommand(ws: Workspace, filter?: string, options: { type?: string; limit?: number } = {}): string[] {
  const here = tokenRefCounts(ws.doc)
  const library = tokenRefCounts(ws.library?.doc)
  const rows = allTokens(ws).filter((token) => (!options.type || token.type === options.type) && matchesFilter(`${token.name} ${token.values}`, filter))
  const limit = options.limit ?? 40
  if (!rows.length) return [filter ? `no tokens match "${filter}"` : 'no tokens']
  return [
    ...rows.slice(0, limit).map((token) =>
      `$${token.name} ${token.type} ${short(token.values, 60)}${token.library ? ' (library)' : ''} · ${usesText(here.get(token.name) ?? 0, library.get(token.name) ?? 0)}`),
    ...more(rows.length, limit, `narrow with ${cmd()} tokens <text> or --type color`),
  ]
}

export function stylesCommand(ws: Workspace, filter?: string, options: { limit?: number } = {}): string[] {
  const rows: string[] = []
  const seen = new Set<string>()
  for (const [doc, library] of [[ws.doc, false], [ws.library?.doc, true]] as const) {
    if (!doc) continue
    for (const el of styleElements(doc)) {
      const name = el.getAttribute('name') ?? ''
      if (seen.has(`${el.tagName}|${name}`)) continue
      seen.add(`${el.tagName}|${name}`)
      const attr = STYLE_ATTR[el.tagName]
      const uses = (attrCounts(ws.doc, attr).get(name) ?? 0)
      const spec = el.tagName === 'text-style'
        ? [el.getAttribute('font-family'), [el.getAttribute('font-size'), el.getAttribute('line-height')].filter(Boolean).join('/'), el.getAttribute('font-weight')].filter(Boolean).join(' ')
        : el.getAttribute('value') ?? `${el.children.length} effect${el.children.length === 1 ? '' : 's'}`
      const line = `${el.tagName} "${name}" ${short(spec, 50)}${library ? ' (library)' : ''} · ${uses} use${uses === 1 ? '' : 's'}`
      if (matchesFilter(line, filter)) rows.push(line)
    }
  }
  const limit = options.limit ?? 40
  if (!rows.length) return [filter ? `no styles match "${filter}"` : 'no styles']
  return [...rows.slice(0, limit), ...more(rows.length, limit, `narrow with ${cmd()} styles <text>`)]
}

/** A set's variants by their axes (`size: m|l, state: default|hover`), not by every id. */
export function variantSummary(variants: Element[]): string {
  if (!variants.length) return ''
  const axes = new Map<string, Set<string>>()
  for (const variant of variants) {
    for (const attr of Array.from(variant.attributes)) {
      if (['id', 'name', 'source-id', 'description'].includes(attr.name)) continue
      if (!axes.has(attr.name)) axes.set(attr.name, new Set())
      axes.get(attr.name)!.add(attr.value)
    }
  }
  const text = axes.size
    ? [...axes].map(([axis, values]) => `${axis}: ${[...values].slice(0, 6).join('|')}${values.size > 6 ? '|…' : ''}`).join(', ')
    : variants.slice(0, 3).map((variant) => variant.getAttribute('id')).join(', ') + (variants.length > 3 ? ', …' : '')
  return `${variants.length} variant${variants.length === 1 ? '' : 's'} (${short(text, 160)})`
}

export function propsOf(component: Element): Element[] {
  return Array.from(component.querySelectorAll(':scope > props > prop, :scope > prop'))
}

export function componentsCommand(ws: Workspace, filter?: string, options: { limit?: number } = {}): string[] {
  const instances = attrCounts(ws.doc, 'component')
  const rows: string[] = []
  const seen = new Set<string>()
  for (const [doc, library] of [[ws.doc, false], [ws.library?.doc, true]] as const) {
    if (!doc) continue
    for (const el of componentElements(doc)) {
      const id = el.getAttribute('id') ?? ''
      if (seen.has(id)) continue
      seen.add(id)
      const variants = Array.from(el.children).filter((child) => child.tagName === 'variant')
      const uses = (instances.get(id) ?? 0) + variants.reduce((sum, variant) => sum + (instances.get(variant.getAttribute('id') ?? '') ?? 0), 0)
      const props = propsOf(el).map((prop) => `${prop.getAttribute('name')}:${prop.getAttribute('type') ?? 'string'}`)
      const slots = Array.from(el.querySelectorAll('[slot]')).map((slot) => slot.getAttribute('slot'))
      const line = [
        `${id} "${el.getAttribute('name') ?? ''}"`,
        variantSummary(variants),
        props.length ? `props: ${props.join(', ')}` : '',
        slots.length ? `slots: ${slots.join(', ')}` : '',
        library ? '(library)' : '',
        `· ${uses} instance${uses === 1 ? '' : 's'}`,
      ].filter(Boolean).join(' ')
      if (matchesFilter(line, filter)) rows.push(line)
    }
  }
  const limit = options.limit ?? 30
  if (!rows.length) return [filter ? `no components match "${filter}"` : 'no components']
  return [...rows.slice(0, limit), ...more(rows.length, limit, `narrow with ${cmd()} components <text>`)]
}

// ── Structure ──

export function outlineCommand(ws: Workspace, handle?: string, options: { depth?: number; all?: boolean; limit?: number } = {}): string[] {
  const start = handle ? resolve(ws, handle) : layoutRoot(ws.doc)
  if (!start) return ['the screen has no layout yet']
  const maxDepth = options.depth ?? 3
  const limit = options.limit ?? 120
  const lines: string[] = []
  let skipped = 0
  const walk = (el: Element, depth: number) => {
    if (lines.length >= limit) {
      skipped += 1 + el.getElementsByTagName('*').length
      return
    }
    const children = Array.from(el.children).filter((child) => child.tagName !== 'appearance' && child.tagName !== 'props')
    const shapes = options.all ? [] : children.filter((child) => SHAPE_TAGS.has(child.tagName))
    const listed = children.filter((child) => !shapes.includes(child))
    const notes: string[] = []
    if (depth >= maxDepth && listed.length) notes.push(`+${el.getElementsByTagName('*').length} inside`)
    if (shapes.length) notes.push(`${shapes.length} shape${shapes.length === 1 ? '' : 's'}`)
    lines.push(`${'  '.repeat(depth)}${handleOf(el)} ${describe(el)}${notes.length ? ` (${notes.join(', ')})` : ''}`)
    if (depth < maxDepth) for (const child of listed) walk(child, depth + 1)
  }
  walk(start, 0)
  if (skipped) lines.push(`… +${skipped} more nodes; outline a part with ${cmd()} outline <handle>`)
  return lines
}

export function findCommand(
  ws: Workspace,
  query: string,
  options: { text?: boolean; value?: boolean; library?: boolean; limit?: number } = {},
): string[] {
  const results: Array<{ el: Element; library: boolean; note?: string }> = []
  const search = (doc: Document, library: boolean) => {
    let candidates: Element[]
    if (options.text || options.value) {
      const needle = query.toLowerCase()
      candidates = []
      for (const el of Array.from(doc.documentElement.getElementsByTagName('*'))) {
        const attrs = Array.from(el.attributes).filter((attr) => options.value || attr.name === 'value' || attr.name === 'name')
        const hit = attrs.find((attr) => attr.value.toLowerCase().includes(needle))
        if (hit) {
          candidates.push(el)
          if (options.value) results.push({ el, library, note: `${hit.name}="${short(hit.value, 60)}"` })
        }
      }
      if (options.value) return
    } else {
      try {
        candidates = Array.from(doc.documentElement.querySelectorAll(query))
      } catch {
        fail(`not a valid selector: ${query} (quote values with $ or spaces: [fill="$primary"])`)
      }
    }
    for (const el of candidates) results.push({ el, library })
  }
  search(ws.doc, false)
  if (options.library && ws.library) search(ws.library.doc, true)
  if (!results.length) return [`no matches for ${query}${!options.library && ws.library ? ' (add --lib to search library.guix too)' : ''}`]
  const limit = options.limit ?? 20
  return [
    ...results.slice(0, limit).map(({ el, library, note }) =>
      `${handleOf(el, library)} ${describe(el)}${note ? ` · ${note}` : ''}${where(el)}${!library && isDeclaration(el) ? ' (declaration)' : ''}`),
    ...more(results.length, limit, 'narrow the query, or pass --limit'),
  ]
}

export function showCommand(ws: Workspace, handle: string, options: { depth?: number; full?: boolean } = {}): string[] {
  const el = resolve(ws, handle)
  return [compactMarkup(el, { depth: options.depth ?? 3, full: options.full })]
}

// ── Inspecting a node ──

function tokenSummary(ws: Workspace, name: string): string {
  const token = allTokens(ws).find((item) => item.name === name)
  return token ? short(token.values, 60) : 'undeclared!'
}

export function inspectCommand(ws: Workspace, handle: string): string[] {
  const el = resolve(ws, handle)
  const lines = [`${handleOf(el)} ${describe(el)}`]
  const ancestors: string[] = []
  for (let node = el.parentElement; node && node.tagName !== 'gui'; node = node.parentElement) ancestors.unshift(`${node.tagName}${node.getAttribute('name') ? ` "${short(node.getAttribute('name')!, 20)}"` : ''}`)
  if (ancestors.length) lines.push(`in: ${ancestors.join(' › ')}`)
  const styles = [...styleElements(ws.doc), ...(ws.library ? styleElements(ws.library.doc) : [])]
  for (const attr of Array.from(el.attributes)) {
    let line = `  ${attr.name} = ${short(attr.value, 80)}`
    const refs = [...attr.value.matchAll(REF)].map((match) => match[1])
    if (refs.length) line += ` → ${refs.map((name) => (refs.length > 1 ? `$${name} ` : '') + tokenSummary(ws, name)).join('; ')}`
    if (STYLE_TAGS.has(attr.name)) {
      const style = styles.find((item) => item.tagName === attr.name && item.getAttribute('name') === attr.value)
      line += style
        ? ` → ${Array.from(style.attributes).filter((item) => item.name !== 'name' && item.name !== 'description').map((item) => `${item.name}=${item.value}`).join(' ')}`
        : ' → undeclared!'
    }
    lines.push(line)
  }
  if (el.tagName === 'instance') {
    const id = el.getAttribute('component') ?? ''
    const found = findComponent(ws, id)
    if (!found) {
      lines.push(`component ${id}: undeclared!`)
    } else {
      const props = propsOf(found.el)
      lines.push(`component ${found.el.getAttribute('id')} "${found.el.getAttribute('name') ?? ''}"${found.library ? ' (library)' : ''}`)
      for (const prop of props) {
        const name = prop.getAttribute('name') ?? ''
        const value = el.getAttribute(name)
        lines.push(`  prop ${name}:${prop.getAttribute('type') ?? 'string'} = ${value === null ? '(default)' : `"${short(value, 40)}"`}`)
      }
      const slots = Array.from(found.el.querySelectorAll('[slot]')).map((slot) => slot.getAttribute('slot') ?? '')
      const filled = new Set(Array.from(el.children).filter((child) => child.tagName === 'slot').map((slot) => slot.getAttribute('name')))
      for (const slot of slots) lines.push(`  slot ${slot}: ${filled.has(slot) ? 'filled' : 'empty'}`)
    }
  }
  const children = Array.from(el.children)
  if (children.length) lines.push(`children: ${children.length} (${cmd()} outline ${handleOf(el)})`)
  return lines
}

// ── Where things are used ──

export function refsCommand(ws: Workspace, rawName: string, options: { limit?: number } = {}): string[] {
  const name = rawName.replace(/^\$/, '')
  const limit = options.limit ?? 25
  const sections: string[] = []
  const list = (title: string, hits: Array<{ el: Element; library: boolean; attr: string }>) => {
    const here = hits.filter((hit) => !hit.library).length
    sections.push(`${title}: ${usesText(here, hits.length - here)}`)
    sections.push(...hits.slice(0, limit).map(({ el, library, attr }) => `  ${handleOf(el, library)} ${describe(el)} · ${attr}${where(el)}`))
    sections.push(...more(hits.length, limit, 'pass --limit to list more').map((line) => `  ${line}`))
  }
  const docs = [[ws.doc, false], [ws.library?.doc, true]] as const

  if (allTokens(ws).some((token) => token.name === name)) {
    const hits: Array<{ el: Element; library: boolean; attr: string }> = []
    const pattern = new RegExp(`\\$${name.replace(/[-]/g, '\\-')}(?![A-Za-z0-9_-])`)
    for (const [doc, library] of docs) {
      if (!doc) continue
      for (const el of Array.from(doc.getElementsByTagName('*'))) {
        for (const attr of Array.from(el.attributes)) if (pattern.test(attr.value)) hits.push({ el, library, attr: attr.name })
      }
    }
    list(`token $${name}`, hits)
  }
  const component = findComponent(ws, name)
  if (component) {
    const ids = new Set([name, component.el.getAttribute('id') ?? '', ...Array.from(component.el.children).filter((child) => child.tagName === 'variant').map((variant) => variant.getAttribute('id') ?? '')])
    const hits: Array<{ el: Element; library: boolean; attr: string }> = []
    for (const [doc, library] of docs) {
      if (!doc) continue
      for (const el of Array.from(doc.getElementsByTagName('instance'))) if (ids.has(el.getAttribute('component') ?? '')) hits.push({ el, library, attr: 'component' })
    }
    list(`component ${name}`, hits)
  }
  for (const attr of Object.keys(STYLE_ATTR)) {
    const declared = docs.some(([doc]) => doc && styleElements(doc).some((el) => el.tagName === attr && el.getAttribute('name') === rawName))
    if (!declared) continue
    const hits: Array<{ el: Element; library: boolean; attr: string }> = []
    for (const [doc, library] of docs) {
      if (!doc) continue
      for (const el of Array.from(doc.querySelectorAll(`[${attr}]`))) if (el.getAttribute(attr) === rawName) hits.push({ el, library, attr })
    }
    list(`${attr} "${rawName}"`, hits)
  }
  return sections.length ? sections : [`nothing named ${rawName}: no token, component or style (see ${cmd()} tokens, ${cmd()} components, ${cmd()} styles)`]
}

/** Raw colours in the layout, most used first, with a token that has the same value. */
export function hardcodedCommand(ws: Workspace, options: { limit?: number } = {}): string[] {
  const root = layoutRoot(ws.doc)
  if (!root) return ['the screen has no layout yet']
  const byValue = new Map<string, { count: number; attrs: Set<string>; first: Element }>()
  for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name === 'src' || attr.name === 'd') continue
      for (const match of attr.value.matchAll(HEX)) {
        const value = match[0].toLowerCase()
        const entry = byValue.get(value) ?? { count: 0, attrs: new Set<string>(), first: el }
        entry.count += 1
        entry.attrs.add(attr.name)
        byValue.set(value, entry)
      }
    }
  }
  if (!byValue.size) return ['no raw colours in the layout: every colour is a token or style']
  const tokens = allTokens(ws).filter((token) => token.type === 'color')
  const rows = [...byValue.entries()].sort((a, b) => b[1].count - a[1].count)
  const limit = options.limit ?? 25
  return [
    ...rows.slice(0, limit).map(([value, entry]) => {
      const match = tokens.find((token) => token.raw.some((raw) => raw.toLowerCase() === value))
      return `${value} ×${entry.count} (${[...entry.attrs].join(', ')}) first at ${handleOf(entry.first)}${match ? ` → $${match.name}` : ''}`
    }),
    ...more(rows.length, limit, 'pass --limit to list more'),
    `turn one into a token reference with ${cmd()} tokenize <#hex> <token>`,
  ]
}

export function mapCommand(ws: Workspace): string[] {
  const root = layoutRoot(ws.doc)
  const count = (doc: Document | undefined, kind: 'tokens' | 'styles' | 'components') => {
    if (!doc) return 0
    if (kind === 'tokens') return declarationBlocks(doc, 'tokens').reduce((sum, block) => sum + block.children.length, 0)
    if (kind === 'styles') return styleElements(doc).length
    return componentElements(doc).length
  }
  const declared = (doc: Document | undefined) => `${count(doc, 'tokens')} tokens, ${count(doc, 'styles')} styles, ${count(doc, 'components')} components`
  const lines = [
    `${ws.name} "${ws.doc.documentElement.getAttribute('name') ?? ''}"${root ? ` · root ${handleOf(root)} ${describe(root)} · ${root.getElementsByTagName('*').length + 1} nodes` : ' · no layout yet'}`,
    `declared here: ${declared(ws.doc)}`,
    ws.library ? `library.guix (read-only): ${declared(ws.library.doc)}` : 'no library.guix',
  ]
  const others = otherScreens(ws)
  if (others.length && !ws.otherScreen) lines.push(`other screens (look or edit with --screen <name>): ${others.join(', ')}`)
  if (root) lines.push('', ...outlineCommand(ws, handleOf(root), { depth: 2, limit: 60 }))
  return lines
}

/** The package's screens: the open one, then the others to look at with --screen. */
export function screensCommand(ws: Workspace): string[] {
  const line = (name: string, doc: Document | null, note: string) => {
    const root = doc ? layoutRoot(doc) : null
    const lines = [`${name} "${doc?.documentElement.getAttribute('name') ?? ''}"${root ? ` · ${describe(root)} · fill ${root.getAttribute('fill') ?? 'none'}` : ''}${note}`]
    // A root without a fill that holds screen-sized frames (a board): those frames are the screens.
    if (root && !root.hasAttribute('fill')) {
      const frames = Array.from(root.children).filter((child) => Number(child.getAttribute('w')) >= 320)
      for (const frame of frames.slice(0, 6)) lines.push(`  ${handleOf(frame)} ${describe(frame)} · fill ${frame.getAttribute('fill') ?? 'none'}`)
    }
    return lines.join('\n')
  }
  const others = otherScreens(ws).map((file) => line(file, parse(ws.store.markupOf(file)), ''))
  return [line(ws.name, ws.doc, ' (open: the one you edit)'), ...others, ...(others.length ? [] : ['no other screens in this design'])]
}
