// Reads that cover the whole design: every screen and the library, with how
// many screens each thing is used on, and a closing `covered N of N screens`
// so an agent never takes one screen for the design.
import { cmd, describe, handleOf, openScreen, otherScreens, short, type Workspace } from './doc'
import {
  allTokens, componentElements, matchesFilter, more, propsOf, styleElements, tokenRefCounts, variantSummary,
} from './read'

/** This screen first, then the design's others. */
export function screensOf(ws: Workspace): Workspace[] {
  return [ws, ...otherScreens(ws).map((name) => openScreen(ws, name))]
}

export function coverage(covered: number, total: number): string {
  return `covered ${covered} of ${total} screen${total === 1 ? '' : 's'}`
}

function onScreens(names: string[]): string {
  if (!names.length) return 'unused'
  return `on ${names.length} screen${names.length === 1 ? '' : 's'}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ', …' : ''}`
}

/** Every component, wherever it's declared, with its uses on every screen; most used first. */
export function componentsAcross(ws: Workspace, filter?: string, options: { limit?: number } = {}): string[] {
  const screens = screensOf(ws)
  const declared: Array<{ el: Element; where: string }> = []
  const seen = new Set<string>()
  const take = (doc: Document | undefined, where: string) => {
    if (!doc) return
    for (const el of componentElements(doc)) {
      const id = el.getAttribute('id') ?? ''
      if (seen.has(id)) continue
      seen.add(id)
      declared.push({ el, where })
    }
  }
  for (const screen of screens) take(screen.doc, screen.name)
  take(ws.library?.doc, 'library')
  const rows = declared.map(({ el, where }) => {
    const id = el.getAttribute('id') ?? ''
    const variants = Array.from(el.children).filter((child) => child.tagName === 'variant')
    const ids = new Set([id, ...variants.map((variant) => variant.getAttribute('id') ?? '')])
    let uses = 0
    const usedOn: string[] = []
    for (const screen of screens) {
      const count = Array.from(screen.doc.getElementsByTagName('instance')).filter((instance) => ids.has(instance.getAttribute('component') ?? '')).length
      if (count) usedOn.push(screen.name)
      uses += count
    }
    const props = propsOf(el).map((prop) => `${prop.getAttribute('name')}:${prop.getAttribute('type') ?? 'string'}`)
    const line = [
      `${id} "${el.getAttribute('name') ?? ''}"`,
      variantSummary(variants),
      props.length ? `props: ${props.join(', ')}` : '',
      `· ${uses} use${uses === 1 ? '' : 's'} ${onScreens(usedOn)}`,
      `· declared in ${where}`,
    ].filter(Boolean).join(' ')
    return { line, uses }
  }).filter(({ line }) => matchesFilter(line, filter)).sort((a, b) => b.uses - a.uses)
  const limit = options.limit ?? 30
  if (!rows.length) return [filter ? `no components match "${filter}"` : 'no components', coverage(screens.length, screens.length)]
  return [
    ...rows.slice(0, limit).map(({ line }) => line),
    ...more(rows.length, limit, `narrow with ${cmd()} components <text>`),
    coverage(screens.length, screens.length),
  ]
}

/** Every token, wherever it's declared, with its uses on every screen; most used first. */
export function tokensAcross(ws: Workspace, filter?: string, options: { type?: string; limit?: number } = {}): string[] {
  const screens = screensOf(ws)
  const declared = new Map<string, { type: string; values: string; where: string }>()
  for (const screen of screens) {
    for (const token of allTokens(screen)) {
      if (declared.has(token.name)) continue
      declared.set(token.name, { type: token.type, values: token.values, where: token.library ? 'library' : screen.name })
    }
  }
  const counts = screens.map((screen) => ({ name: screen.name, refs: tokenRefCounts(screen.doc) }))
  const rows = [...declared]
    .filter(([name, token]) => (!options.type || token.type === options.type) && matchesFilter(`${name} ${token.values}`, filter))
    .map(([name, token]) => {
      const usedOn = counts.filter((screen) => (screen.refs.get(name) ?? 0) > 0)
      const uses = usedOn.reduce((sum, screen) => sum + (screen.refs.get(name) ?? 0), 0)
      return {
        uses,
        line: `$${name} ${token.type} ${short(token.values, 60)} · ${uses} use${uses === 1 ? '' : 's'} ${onScreens(usedOn.map((screen) => screen.name))} · declared in ${token.where}`,
      }
    })
    .sort((a, b) => b.uses - a.uses)
  const limit = options.limit ?? 40
  if (!rows.length) return [filter ? `no tokens match "${filter}"` : 'no tokens', coverage(screens.length, screens.length)]
  return [
    ...rows.slice(0, limit).map(({ line }) => line),
    ...more(rows.length, limit, `narrow with ${cmd()} tokens <text> or --type color`),
    coverage(screens.length, screens.length),
  ]
}

function tokenPattern(name: string): RegExp {
  return new RegExp(`\\$${name.replace(/[-]/g, '\\-')}(?![A-Za-z0-9_-])`)
}

/** Where a token, component or style is used, on every screen (and in the library), grouped by screen. */
export function refsAcross(ws: Workspace, rawName: string, options: { limit?: number } = {}): string[] {
  const name = rawName.replace(/^\$/, '')
  const screens = screensOf(ws)
  const docs: Array<{ label: string; doc: Document; library: boolean }> = [
    ...screens.map((screen) => ({ label: screen.name, doc: screen.doc, library: false })),
    ...(ws.library ? [{ label: 'library', doc: ws.library.doc, library: true }] : []),
  ]
  const perScreen = options.limit ?? 6
  const sections: string[] = []
  const report = (title: string, match: (el: Element) => string | null) => {
    const groups: string[] = []
    let total = 0
    let on = 0
    for (const { label, doc, library } of docs) {
      const hits: string[] = []
      for (const el of Array.from(doc.getElementsByTagName('*'))) {
        const attr = match(el)
        if (attr) hits.push(`${handleOf(el, library)} ${describe(el)} · ${attr}`)
      }
      if (!hits.length) continue
      total += hits.length
      if (!library) on += 1
      groups.push(`  ${label}: ${hits.length}`, ...hits.slice(0, perScreen).map((hit) => `    ${hit}`), ...more(hits.length, perScreen, 'pass --limit').map((line) => `    ${line}`))
    }
    sections.push(`${title}: ${total} use${total === 1 ? '' : 's'} on ${on} of ${screens.length} screens`, ...groups)
  }
  if (screens.some((screen) => allTokens(screen).some((token) => token.name === name))) {
    const pattern = tokenPattern(name)
    report(`token $${name}`, (el) => Array.from(el.attributes).find((attr) => pattern.test(attr.value))?.name ?? null)
  }
  const componentIds = new Set<string>()
  for (const { doc } of docs) {
    for (const el of componentElements(doc)) {
      if (el.getAttribute('id') !== name && el.getAttribute('name') !== rawName) continue
      componentIds.add(el.getAttribute('id') ?? '')
      for (const variant of Array.from(el.children)) if (variant.tagName === 'variant') componentIds.add(variant.getAttribute('id') ?? '')
    }
  }
  if (componentIds.size) report(`component ${name}`, (el) => (el.tagName === 'instance' && componentIds.has(el.getAttribute('component') ?? '') ? 'component' : null))
  for (const attr of ['text-style', 'fill-style', 'effect-style']) {
    if (!docs.some(({ doc }) => styleElements(doc).some((el) => el.tagName === attr && el.getAttribute('name') === rawName))) continue
    report(`${attr} "${rawName}"`, (el) => (el.getAttribute(attr) === rawName ? attr : null))
  }
  if (!sections.length) {
    return [`nothing named ${rawName}: no token, component or style on any screen (see ${cmd()} tokens, ${cmd()} components, ${cmd()} styles)`, coverage(screens.length, screens.length)]
  }
  return [...sections, coverage(screens.length, screens.length)]
}
