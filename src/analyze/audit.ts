// `audit`: the tool counts, the model judges. Every screen and the library,
// every finding with a stable id, the screens and handles it's on, and a fix
// when there is an obvious one. Deterministic, no rendering: what needs layout
// (clipping, overlap) and what needs structure analysis (repeats, navigation)
// come as their own categories.
import { parseColor, contrastRatio, type RGB } from '../score/util/contrast'
import { handleOf, layoutRoot, type Workspace } from '../query/doc'
import { allTokens, componentElements, styleElements } from '../query/read'
import { screensOf } from '../query/design'
import { flows } from './flows'
import { fingerprint, layerChildren, likeness, nodes, signatures, similar } from './similar'
import { isDeclaration } from '../query/doc'

export type AuditCategory = 'values' | 'drift' | 'a11y' | 'nav' | 'repeats' | 'tokens' | 'components'
export const AUDIT_CATEGORIES: readonly AuditCategory[] = ['values', 'drift', 'a11y', 'nav', 'repeats', 'tokens', 'components']

export interface AuditUse {
  screen: string
  handle: string
}

export interface Finding {
  /** Stable across runs while the problem is the same: `values:3f2a`. */
  id: string
  category: AuditCategory
  level: 'error' | 'warn' | 'info'
  /** One line: what is wrong. */
  title: string
  /** Where: every layer it's on (or the declaration), screen by screen. */
  uses: AuditUse[]
  screens: string[]
  /** The obvious fix, when there is one. */
  fix?: string
  /** How much fixing it is worth, when that isn't uses × screens (a repeat's size matters too). */
  rank?: number
}

export interface AuditResult {
  covered: number
  total: number
  findings: Finding[]
  counts: Partial<Record<AuditCategory, number>>
}

export interface AuditOptions {
  only?: AuditCategory[]
  /** A raw value is reported once it's used this often. Default 1. */
  minUses?: number
  /** Only findings on these screens (a one-screen adherence check); the rest of the design still informs them. */
  screens?: string[]
}

// ── Helpers ──

/** FNV-1a, 4 hex digits: short, stable ids. */
export function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 4)
}

function finding(category: AuditCategory, key: string, rest: Omit<Finding, 'id' | 'category' | 'screens'>): Finding {
  return { id: `${category}:${hash(key)}`, category, screens: [...new Set(rest.uses.map((use) => use.screen))], ...rest }
}

const NON_LAYER = new Set(['appearance', 'segment', 'props'])

/** The layer an element belongs to: itself, or the layer holding its appearance/segment. */
export function owner(el: Element): Element {
  let node: Element = el
  while (node.parentElement && NON_LAYER.has(node.tagName)) node = node.parentElement
  for (let up: Element | null = node; up; up = up.parentElement) if (up.parentElement && NON_LAYER.has(up.tagName)) node = up.parentElement
  return node
}

/** Every element of a screen's layout (layers and their appearance children). */
export function layoutElements(ws: Workspace): Element[] {
  const root = layoutRoot(ws.doc)
  return root ? [root, ...Array.from(root.getElementsByTagName('*'))] : []
}

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g
const COLOUR_ATTRS = ['fill', 'stroke', 'border', 'border-color', 'shadow', 'decoration-color', 'outline']

function normalHex(hex: string): string {
  const h = hex.slice(1).toLowerCase()
  return `#${h.length === 3 ? h.split('').map((c) => c + c).join('') : h}`
}

function distance(a: RGB, b: RGB): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2)
}

/** A token's single value, or its first mode's: what it looks like by default. */
function tokenColours(ws: Workspace): Array<{ name: string; rgb: RGB }> {
  return allTokens(ws).filter((token) => token.type === 'color').flatMap((token) => {
    const rgb = parseColor(token.raw[0])
    return rgb ? [{ name: token.name, rgb }] : []
  })
}

/** A value with its $tokens resolved (default mode). */
export function resolveValue(ws: Workspace, value: string | null): string | null {
  if (value === null) return null
  const tokens = allTokens(ws)
  return value.replace(/\$([A-Za-z_][\w-]*)/g, (whole, name: string) => tokens.find((token) => token.name === name)?.raw[0] ?? whole)
}

export function textStyle(ws: Workspace, el: Element): Element | null {
  const name = el.getAttribute('text-style')
  if (!name) return null
  const styles = [...styleElements(ws.doc), ...(ws.library ? styleElements(ws.library.doc) : [])]
  return styles.find((style) => style.tagName === 'text-style' && style.getAttribute('name') === name) ?? null
}

/** A text layer's font size and weight, from itself or its text style. */
export function textMetrics(ws: Workspace, el: Element): { size: number | null; weight: number } {
  const style = textStyle(ws, el)
  const read = (attr: string) => resolveValue(ws, el.getAttribute(attr) ?? style?.getAttribute(attr) ?? null)
  const size = Number.parseFloat(read('font-size') ?? '')
  const weight = Number.parseFloat(read('font-weight') ?? '400')
  return { size: Number.isFinite(size) ? size : null, weight: Number.isFinite(weight) ? weight : 400 }
}

/** The solid colour behind a layer: the nearest ancestor with a plain fill. Null over gradients and images. */
export function backgroundOf(ws: Workspace, el: Element): RGB | null {
  for (let node = el.parentElement; node && node.tagName !== 'gui'; node = node.parentElement) {
    const fill = resolveValue(ws, node.getAttribute('fill'))
    if (!fill || fill === 'none' || fill === 'transparent') continue
    const rgb = parseColor(fill)
    if (!rgb) return null
    if (rgb.a < 1) continue
    return rgb
  }
  return null
}

export function hexOf(rgb: RGB): string {
  return `#${[rgb.r, rgb.g, rgb.b].map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`
}

function list<T>(items: T[], max: number, show: (item: T) => string): string {
  return items.length > max ? `${items.slice(0, max).map(show).join(', ')}, …` : items.map(show).join(', ')
}

// ── Checks ──

/** Raw colours in layouts, grouped by value, with the token that has it (or the nearest). */
function rawColours(screens: Workspace[], minUses: number): Finding[] {
  const groups = new Map<string, AuditUse[]>()
  for (const ws of screens) {
    for (const el of layoutElements(ws)) {
      for (const attr of COLOUR_ATTRS) {
        const value = el.getAttribute(attr)
        if (!value) continue
        for (const match of value.match(HEX) ?? []) {
          const hex = normalHex(match)
          const use = { screen: ws.name, handle: handleOf(owner(el)) }
          const uses = groups.get(hex) ?? []
          if (!uses.some((one) => one.screen === use.screen && one.handle === use.handle)) uses.push(use)
          groups.set(hex, uses)
        }
      }
    }
  }
  const byScreen = new Map(screens.map((ws) => [ws.name, tokenColours(ws)]))
  const out: Finding[] = []
  for (const [hex, uses] of groups) {
    if (uses.length < minUses) continue
    // Only tokens every screen it's on can use.
    const on = [...new Set(uses.map((use) => use.screen))]
    const tokens = (byScreen.get(on[0]) ?? []).filter((token) => on.every((screen) => (byScreen.get(screen) ?? []).some((other) => other.name === token.name)))
    const rgb = parseColor(hex)
    const nearest = rgb ? tokens.map((token) => ({ ...token, d: distance(token.rgb, rgb) })).sort((a, b) => a.d - b.d)[0] : undefined
    const exact = nearest && nearest.d < 1
    const close = nearest && !exact && nearest.d < 24
    const screensOn = new Set(uses.map((use) => use.screen)).size
    out.push(finding('values', `colour:${hex}`, {
      level: exact ? 'warn' : 'info',
      title: `raw ${hex} ×${uses.length} on ${screensOn} screen${screensOn === 1 ? '' : 's'}${exact ? ` = $${nearest.name}` : close ? ` ≈ $${nearest.name} (${hexOf(nearest.rgb)})` : ', no token near it'}`,
      uses,
      fix: exact ? `use $${nearest.name}: tokenize '${hex}' ${nearest.name}` : close ? `use $${nearest.name}, or add a token` : 'add a colour token for it',
    }))
  }
  return out
}

const DRIFT_ATTRS = ['radius', 'gap', 'font-size', 'p', 'h']

/**
 * What a value is compared with. Spacing, radius and type form one scale
 * each; a height only means something among layers of the same kind (the
 * same tag and role, or name): a 52 nav bar isn't a 58 button's drift.
 */
function driftGroup(el: Element, attr: string): string | null {
  if (attr !== 'h') return attr
  const kind = el.getAttribute('role') ?? el.getAttribute('component') ?? el.getAttribute('name')
  return kind ? `h|${el.tagName}|${kind.toLowerCase().replace(/\s*\d+$/, '')}` : null
}

/**
 * Numbers a small step off a much more common value of the same scale: within
 * 15%, and the common one used at least twice as often (and 3+ times). That's drift
 * (50/52/54 for one button), not a deliberate size.
 */
function drift(screens: Workspace[]): Finding[] {
  const groups = new Map<string, Map<number, AuditUse[]>>()
  for (const ws of screens) {
    for (const el of layoutElements(ws)) {
      if (NON_LAYER.has(el.tagName)) continue
      for (const attr of DRIFT_ATTRS) {
        const raw = el.getAttribute(attr)
        if (!raw || raw.includes('$')) continue
        const value = Number.parseFloat(raw.trim().split(/\s+/)[0])
        if (!Number.isFinite(value) || value <= 0) continue
        const group = driftGroup(el, attr)
        if (!group) continue
        const byValue = groups.get(group) ?? new Map<number, AuditUse[]>()
        byValue.set(value, [...(byValue.get(value) ?? []), { screen: ws.name, handle: handleOf(el) }])
        groups.set(group, byValue)
      }
    }
  }
  const out: Finding[] = []
  for (const [group, byValue] of groups) {
    const attr = group.split('|')[0]
    const kind = group.split('|').slice(1).join(' ')
    for (const [value, uses] of byValue) {
      const near = [...byValue]
        .filter(([other, otherUses]) => other !== value && Math.abs(other - value) <= other * 0.15 && otherUses.length >= Math.max(3, uses.length * 2))
        .sort((a, b) => b[1].length - a[1].length)[0]
      if (!near) continue
      out.push(finding('drift', `${group}:${value}`, {
        level: 'warn',
        title: `${attr} ${value} ×${uses.length} next to ${attr} ${near[0]} ×${near[1].length}${kind ? ` (${kind})` : ''}: likely drift`,
        uses,
        fix: `${attr}=${near[0]}, the common value`,
      }))
    }
  }
  return out
}

const TAP_ROLES = new Set(['button', 'floating-action-button', 'checkbox', 'switch', 'radio-button', 'hyperlink'])

/** Small text, low contrast on a solid background, small tap targets. */
function accessibility(screens: Workspace[]): Finding[] {
  const small = new Map<number, AuditUse[]>()
  const contrast = new Map<string, { ratio: number; large: boolean; uses: AuditUse[] }>()
  const taps = new Map<string, AuditUse[]>()
  for (const ws of screens) {
    const platform = ws.doc.documentElement.getAttribute('platform')
    for (const el of layoutElements(ws)) {
      if (el.tagName === 'text') {
        const { size, weight } = textMetrics(ws, el)
        if (size !== null && size < 12) small.set(size, [...(small.get(size) ?? []), { screen: ws.name, handle: handleOf(el) }])
        const fg = parseColor(resolveValue(ws, el.getAttribute('fill')))
        const bg = fg && fg.a === 1 ? backgroundOf(ws, el) : null
        if (fg && bg) {
          const ratio = contrastRatio(fg, bg)
          const large = size !== null && (size >= 24 || (size >= 18.66 && weight >= 700))
          if (ratio < (large ? 3 : 4.5)) {
            const key = `${hexOf(fg)}/${hexOf(bg)}`
            const entry = contrast.get(key) ?? { ratio, large, uses: [] }
            entry.uses.push({ screen: ws.name, handle: handleOf(el) })
            contrast.set(key, entry)
          }
        }
      }
      const role = el.getAttribute('role')
      if (role && TAP_ROLES.has(role) && platform !== 'desktop') {
        const w = Number.parseFloat(el.getAttribute('w') ?? '')
        const h = Number.parseFloat(el.getAttribute('h') ?? '')
        const min = platform === 'android' ? 48 : 44
        if ((Number.isFinite(w) && w < min) || (Number.isFinite(h) && h < min)) {
          const key = `${Number.isFinite(w) ? w : '·'}×${Number.isFinite(h) ? h : '·'}`
          taps.set(key, [...(taps.get(key) ?? []), { screen: ws.name, handle: handleOf(el) }])
        }
      }
    }
  }
  const out: Finding[] = []
  for (const [size, uses] of small) {
    out.push(finding('a11y', `small-text:${size}`, {
      level: size < 11 ? 'error' : 'warn',
      title: `text at ${size}px ×${uses.length}: below the ${size < 11 ? '11px floor' : '12px minimum'}`,
      uses,
      fix: 'raise it to 12 or more (a text style keeps them in step)',
    }))
  }
  for (const [key, { ratio, large, uses }] of contrast) {
    const [fg, bg] = key.split('/')
    out.push(finding('a11y', `contrast:${key}`, {
      level: 'error',
      title: `${large ? 'large ' : ''}text ${fg} on ${bg}: ${ratio.toFixed(1)}:1, below ${large ? '3' : '4.5'}:1 ×${uses.length}`,
      uses,
      fix: 'darken the text or lighten the surface (fix the token if both come from tokens)',
    }))
  }
  for (const [key, uses] of taps) {
    out.push(finding('a11y', `tap:${key}`, {
      level: 'warn',
      title: `tap target ${key} ×${uses.length}: under the minimum size`,
      uses,
      fix: 'make it at least 44×44 (48×48 on Android)',
    }))
  }
  return out
}

/** Tokens declared and never used anywhere. */
function deadTokens(screens: Workspace[]): Finding[] {
  const used = new Set<string>()
  const docs = [...screens.map((ws) => ws.doc), ...(screens[0]?.library ? [screens[0].library.doc] : [])]
  for (const doc of docs) {
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      for (const attr of Array.from(el.attributes)) for (const match of attr.value.matchAll(/\$([A-Za-z_][\w-]*)/g)) used.add(match[1])
    }
  }
  const out: Finding[] = []
  const seen = new Set<string>()
  for (const ws of screens) {
    for (const token of allTokens(ws)) {
      if (seen.has(token.name) || used.has(token.name)) continue
      seen.add(token.name)
      out.push(finding('tokens', `dead:${token.name}`, {
        level: 'info',
        title: `$${token.name} is declared${token.library ? ' in the library' : ''} and never used`,
        uses: [{ screen: token.library ? 'library' : ws.name, handle: `$${token.name}` }],
        fix: `use it, or remove it`,
      }))
    }
  }
  return out
}

/** Instances of a component their screen can't see: declared on another screen, not in the library. */
function undeclaredComponents(screens: Workspace[]): Finding[] {
  const declaredOn = new Map<string, string>()
  const ids = (doc: Document) => componentElements(doc).flatMap((el) => [el.getAttribute('id') ?? '', ...Array.from(el.children).filter((child) => child.tagName === 'variant').map((variant) => variant.getAttribute('id') ?? '')])
  const library = new Set(screens[0]?.library ? ids(screens[0].library.doc) : [])
  for (const ws of screens) for (const id of ids(ws.doc)) if (!declaredOn.has(id)) declaredOn.set(id, ws.name)
  const missing = new Map<string, AuditUse[]>()
  for (const ws of screens) {
    const here = new Set(ids(ws.doc))
    for (const el of layoutElements(ws)) {
      if (el.tagName !== 'instance') continue
      const id = el.getAttribute('component') ?? ''
      if (here.has(id) || library.has(id)) continue
      missing.set(id, [...(missing.get(id) ?? []), { screen: ws.name, handle: handleOf(el) }])
    }
  }
  return [...missing].map(([id, uses]) => {
    const where = declaredOn.get(id)
    return finding('components', `undeclared:${id}`, {
      level: 'error',
      title: `${id} is used on ${list([...new Set(uses.map((use) => use.screen))], 3, (name) => name)} but ${where ? `declared only on ${where}` : 'declared nowhere'}`,
      uses,
      fix: where ? `move it to the library so every screen can use it` : `declare it, or replace the instances`,
    })
  })
}

/** Navigation that doesn't fit: a deeper step with a tab bar, a wrong active tab, no way back. */
/**
 * Layouts repeated by hand that could be one component (from `similar`). The
 * id is the group's (repeat:1f3a → repeats:1f3a), so `audit --check
 * repeats:1f3a` passes once its copies are instances.
 */
function repeats(ws: Workspace): Finding[] {
  return similar(ws).groups.map((group) => {
    const hash = group.id.slice('repeat:'.length)
    const near = group.count - group.exact
    const where = `${group.count === 1 ? '' : `×${group.count}`} on ${group.screens.length} screen${group.screens.length === 1 ? '' : 's'}`
    return {
      id: `repeats:${hash}`,
      category: 'repeats' as const,
      level: group.count >= 3 || group.screens.length >= 2 ? 'warn' as const : 'info' as const,
      title: group.sameAs
        ? `"${group.name}" ${where} is a hand-built copy of component ${group.sameAs}`
        : `"${group.name}" ${where} could be one component${near ? ` (${group.exact} built the same, ${near} near)` : ''}`,
      uses: group.uses.map(({ screen, handle }) => ({ screen, handle })),
      screens: group.screens,
      // A bigger copy is a bigger saving, and a declared role (a tab bar, a button) more again.
      rank: group.count * group.screens.length * Math.max(1, (group.size - 1) / 2) * (group.role ? 3 : 1),
      fix: group.sameAs ? `gui swap ${group.id} --component ${group.sameAs}` : `gui componentize ${group.id} --name "${group.name}" (gui similar ${group.uses[0].handle} for its props and variants)`,
    }
  })
}

function navigation(ws: Workspace): Finding[] {
  return flows(ws).issues.map((issue) => finding('nav', `${issue.screen}:${issue.what}`, {
    level: 'warn',
    title: issue.screen ? `${issue.screen}: ${issue.what}` : issue.what,
    uses: [{ screen: issue.screen || 'design', handle: issue.handle ?? '' }],
  }))
}

const CONTAINER_TAGS = new Set(['col', 'row', 'stack', 'frame', 'grid', 'group'])

/**
 * Layers built like an existing component instead of using it: exactly, or
 * with 85%+ of their layers lining up. One finding per component, with the
 * copies; an exact copy can be swapped onto it as it is.
 */
function lookAlikes(screens: Workspace[]): Finding[] {
  const memo = new Map<Element, string>()
  const library = screens[0]?.library?.doc
  const bodies: Array<{ id: string; shape: string; sigs: string[]; root: string }> = []
  for (const doc of [...screens.map((ws) => ws.doc), ...(library ? [library] : [])]) {
    for (const component of componentElements(doc)) {
      // A set's bodies are its variants'.
      const holders = component.tagName === 'component-set' ? Array.from(component.children).filter((child) => child.tagName === 'variant') : [component]
      for (const holder of holders) {
        const body = layerChildren(holder).find((child) => child.tagName !== 'variant')
        if (!body) continue
        bodies.push({ id: holder.getAttribute('id') ?? '', shape: fingerprint(body, memo), sigs: signatures(body), root: `${body.tagName}:${body.getAttribute('role') ?? ''}` })
      }
    }
  }
  if (!bodies.length) return []
  const byComponent = new Map<string, Array<AuditUse & { match: number }>>()
  for (const ws of screens) {
    const root = layoutRoot(ws.doc)
    if (!root) continue
    const matched: Element[] = []
    for (const el of Array.from(root.getElementsByTagName('*'))) {
      if (!CONTAINER_TAGS.has(el.tagName) || isDeclaration(el) || el.closest('instance') || nodes(el).length < 3) continue
      if (matched.some((outer) => outer.contains(el))) continue
      const shape = fingerprint(el, memo)
      const sigs = signatures(el)
      const rootKey = `${el.tagName}:${el.getAttribute('role') ?? ''}`
      let best: { id: string; match: number } | null = null
      for (const body of bodies) {
        if (body.shape === shape) {
          best = { id: body.id, match: 1 }
          break
        }
        if (body.root !== rootKey || sigs.length < body.sigs.length * 0.85 || sigs.length > body.sigs.length / 0.85) continue
        const match = likeness(sigs, body.sigs)
        if (match >= 0.85 && (!best || match > best.match)) best = { id: body.id, match }
      }
      if (!best) continue
      matched.push(el)
      byComponent.set(best.id, [...(byComponent.get(best.id) ?? []), { screen: ws.name, handle: handleOf(el), match: best.match }])
    }
  }
  return [...byComponent].map(([id, uses]) => {
    const exact = uses.filter((use) => use.match === 1)
    const lowest = Math.round(Math.min(...uses.map((use) => use.match)) * 100)
    return finding('components', `lookalike:${id}`, {
      level: 'warn',
      title: `${uses.length} hand-built cop${uses.length === 1 ? 'y' : 'ies'} of component ${id}${exact.length === uses.length ? '' : ` (${exact.length} exact, the rest ${lowest}%+ alike)`}`,
      uses: uses.map(({ screen, handle }) => ({ screen, handle })),
      fix: exact.length
        ? `gui swap ${exact.length === 1 && screens.length > 1 ? `--screen ${exact[0].screen} ` : ''}${exact.map((use) => use.handle).join(',')} --component ${id}${exact.length < uses.length ? '; the near ones need their extra or missing layers matched first' : ''}`
        : `place <instance component="${id}" …> instead (gui prop ${id} lists its props)`,
    })
  })
}

// ── The audit ──

const RANK = { error: 0, warn: 1, info: 2 }

function reach(item: Finding): number {
  return item.rank ?? item.uses.length * item.screens.length
}

/** Every screen of the design `ws` belongs to, every category (or `only`), findings ranked by level, then reach. */
export function audit(ws: Workspace, options: AuditOptions = {}): AuditResult {
  const screens = screensOf(ws)
  const want = (category: AuditCategory) => !options.only || options.only.includes(category)
  const findings = [
    ...(want('components') ? [...undeclaredComponents(screens), ...lookAlikes(screens)] : []),
    ...(want('a11y') ? accessibility(screens) : []),
    ...(want('nav') ? navigation(ws) : []),
    ...(want('repeats') ? repeats(ws) : []),
    ...(want('drift') ? drift(screens) : []),
    ...(want('values') ? rawColours(screens, options.minUses ?? 1) : []),
    ...(want('tokens') ? deadTokens(screens) : []),
  ].sort((a, b) => RANK[a.level] - RANK[b.level] || reach(b) - reach(a))
  // One screen's adherence: only what's on it (each finding narrowed to its uses there).
  const only = options.screens
  const scoped = only
    ? findings.flatMap((item) => {
      const uses = item.uses.filter((use) => only.includes(use.screen))
      return uses.length ? [{ ...item, uses, screens: [...new Set(uses.map((use) => use.screen))] }] : []
    })
    : findings
  const counts: AuditResult['counts'] = {}
  for (const item of scoped) counts[item.category] = (counts[item.category] ?? 0) + 1
  return { covered: only ? only.length : screens.length, total: screens.length, findings: scoped, counts }
}

/** The audit as lines for an agent: one finding per line, where and the fix under it, then the coverage line. */
export function auditText(result: AuditResult, options: { limit?: number; perFinding?: number } = {}): string[] {
  const limit = options.limit ?? 30
  const per = options.perFinding ?? 4
  const multi = result.total > 1
  const lines: string[] = []
  for (const item of result.findings.slice(0, limit)) {
    lines.push(`${item.level.padEnd(5)} ${item.id}  ${item.title}`)
    const where = multi
      ? [...new Set(item.uses.map((use) => use.screen))].map((screen) => `${screen} ${list(item.uses.filter((use) => use.screen === screen), per, (use) => use.handle)}`)
      : [list(item.uses, per * 2, (use) => use.handle)]
    lines.push(`      at ${list(where, 3, (text) => text)}`)
    if (item.fix) lines.push(`      fix ${item.fix}`)
  }
  if (result.findings.length > limit) lines.push(`… +${result.findings.length - limit} more findings; pass --limit, or --only <category>`)
  const counts = Object.entries(result.counts).map(([category, count]) => `${category} ${count}`).join(', ')
  lines.push(`covered ${result.covered} of ${result.total} screens · ${result.findings.length} finding${result.findings.length === 1 ? '' : 's'}${counts ? ` (${counts})` : ''}`)
  return lines
}

/** Which of these finding ids a fresh audit still has; with no ids, the remaining error-level findings. */
export function auditCheck(result: AuditResult, ids: string[] = []): { remaining: Finding[]; resolved: string[] } {
  if (!ids.length) return { remaining: result.findings.filter((item) => item.level === 'error'), resolved: [] }
  const byId = new Map(result.findings.map((item) => [item.id, item]))
  return { remaining: ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), resolved: ids.filter((id) => !byId.has(id)) }
}
