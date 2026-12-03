// `values`: every colour, type setting and spacing value, by how it's used.
// Not "which attribute" but "what for": a white that's a card surface and a
// white that's text are different decisions, and a token used for both is a
// sign it should be two. Text and icons are paired with what they actually
// sit on, with the contrast.
import { contrastRatio, parseColor } from '../score/util/contrast'
import { handleOf, layoutRoot, type Workspace } from '../query/doc'
import { screensOf } from '../query/design'
import { backgroundOf, hexOf, layoutElements, owner, resolveValue, textMetrics, textStyle } from './audit'

export type ColourRole =
  | 'screen-bg' | 'surface' | 'action' | 'on-action' | 'heading' | 'body' | 'caption' | 'icon' | 'graphic' | 'border' | 'divider' | 'shadow'

export interface ColourUse {
  /** `$surface`, or the raw value. */
  colour: string
  /** The colour itself (a token's default value). */
  hex: string | null
  raw: boolean
  uses: number
  screens: string[]
  roles: Partial<Record<ColourRole, number>>
  /** For text and icons: what they sit on, with the contrast; the weakest first. */
  on: Array<{ background: string; ratio: number; uses: number; handles: Array<{ screen: string; handle: string }> }>
  /** What's worth acting on. */
  notes: string[]
}

export interface TypeUse {
  /** `16/400 Inter` — size, weight, family. */
  setting: string
  role: 'heading' | 'body' | 'caption'
  uses: number
  screens: string[]
  /** The text styles it comes from; empty when set by hand. */
  styles: string[]
  raw: number
  notes: string[]
}

export interface SpacingUse {
  attr: 'gap' | 'p'
  value: number
  uses: number
  screens: string[]
  onScale: boolean
}

export interface ValuesResult {
  covered: number
  total: number
  colours: ColourUse[]
  type: TypeUse[]
  spacing: SpacingUse[]
}

export type ValuesPart = 'colours' | 'type' | 'spacing'

const ACTION = /\b(button|btn|cta|action)\b/i
const SHAPES = new Set(['rect', 'ellipse', 'line', 'shape', 'path', 'vector'])

/** The action an element sits inside: a layer with role=button (or named like one). */
function actionAncestor(el: Element): Element | null {
  for (let node = el.parentElement; node && node.tagName !== 'gui'; node = node.parentElement) {
    const role = node.getAttribute('role') ?? ''
    if (role === 'button' || role === 'floating-action-button' || ACTION.test(node.getAttribute('name') ?? '')) return node
  }
  return null
}

function isAction(el: Element): boolean {
  const role = el.getAttribute('role') ?? ''
  return role === 'button' || role === 'floating-action-button' || (!SHAPES.has(el.tagName) && el.tagName !== 'text' && ACTION.test(el.getAttribute('name') ?? ''))
}

function size(el: Element, attr: 'w' | 'h'): number | null {
  const value = Number.parseFloat(el.getAttribute(attr) ?? '')
  return Number.isFinite(value) ? value : null
}

function textRole(px: number | null): 'heading' | 'body' | 'caption' {
  if (px === null) return 'body'
  return px >= 20 ? 'heading' : px <= 12 ? 'caption' : 'body'
}

/** Colours: every fill, stroke, border and shadow colour, by role. */
function colourUsage(screens: Workspace[]): ColourUse[] {
  const byColour = new Map<string, { hex: string | null; raw: boolean; screens: Set<string>; roles: Map<ColourRole, number>; on: Map<string, { ratio: number; handles: Array<{ screen: string; handle: string }> }> }>()
  const add = (ws: Workspace, value: string, role: ColourRole, el: Element) => {
    const token = value.match(/^\$([A-Za-z_][\w-]*)$/)
    const hexMatch = value.match(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/)
    if (!token && !hexMatch && !/^(rgba?|hsla?|oklch)\(/.test(value)) return
    const key = token ? value : (hexMatch ? hexMatch[0] : value).toLowerCase()
    const rgb = parseColor(resolveValue(ws, token ? value : key))
    const entry = byColour.get(key) ?? { hex: rgb ? hexOf(rgb) : null, raw: !token, screens: new Set(), roles: new Map(), on: new Map() }
    entry.screens.add(ws.name)
    entry.roles.set(role, (entry.roles.get(role) ?? 0) + 1)
    // What text and icons sit on.
    // What text sits on (shapes are often decoration: their contrast isn't a reading problem).
    if (rgb && rgb.a === 1 && el.tagName === 'text' && ['heading', 'body', 'caption', 'on-action'].includes(role)) {
      const bg = backgroundOf(ws, el)
      if (bg) {
        const ratio = contrastRatio(rgb, bg)
        const bgKey = hexOf(bg)
        const pair = entry.on.get(bgKey) ?? { ratio, handles: [] }
        pair.handles.push({ screen: ws.name, handle: handleOf(owner(el)) })
        entry.on.set(bgKey, pair)
      }
    }
    byColour.set(key, entry)
  }
  for (const ws of screens) {
    const root = layoutRoot(ws.doc)
    for (const el of layoutElements(ws)) {
      const layer = owner(el)
      const fill = el.getAttribute('fill')
      if (fill && fill !== 'none') {
        let role: ColourRole
        if (layer === root) role = 'screen-bg'
        else if (layer.tagName === 'text') role = actionAncestor(layer) ? 'on-action' : textRole(textMetrics(ws, layer).size)
        else if (isAction(layer)) role = 'action'
        else if (SHAPES.has(layer.tagName) && ((size(layer, 'h') ?? 9) <= 1 || (size(layer, 'w') ?? 9) <= 1)) role = 'divider'
        else if (SHAPES.has(layer.tagName) && (size(layer, 'w') ?? 99) <= 32 && (size(layer, 'h') ?? 99) <= 32) role = actionAncestor(layer) ? 'on-action' : 'icon'
        // A thin mark (a barcode bar, a progress tick) is drawing, not a surface.
        else if (SHAPES.has(layer.tagName) && Math.min(size(layer, 'w') ?? 99, size(layer, 'h') ?? 99) <= 6) role = 'graphic'
        else role = 'surface'
        add(ws, fill.trim(), role, layer)
      }
      for (const attr of ['stroke', 'border-color']) {
        const value = el.getAttribute(attr)
        if (value) add(ws, value.trim(), 'border', layer)
      }
      const border = el.getAttribute('border')
      const borderColour = border?.match(/(\$[A-Za-z_][\w-]*|#[0-9a-fA-F]{3,8})\s*$/)?.[1]
      if (borderColour) add(ws, borderColour, 'border', layer)
      const shadow = el.getAttribute('shadow')
      const shadowColour = shadow?.match(/(\$[A-Za-z_][\w-]*|#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/)?.[1]
      if (shadowColour) add(ws, shadowColour, 'shadow', layer)
    }
  }
  return [...byColour].map(([colour, entry]) => {
    const roles = Object.fromEntries([...entry.roles].sort((a, b) => b[1] - a[1])) as Partial<Record<ColourRole, number>>
    const uses = [...entry.roles.values()].reduce((sum, count) => sum + count, 0)
    const on = [...entry.on].map(([background, pair]) => ({ background, ratio: Math.round(pair.ratio * 10) / 10, uses: pair.handles.length, handles: pair.handles })).sort((a, b) => a.ratio - b.ratio)
    const notes: string[] = []
    const textRoles = ['heading', 'body', 'caption', 'on-action'].filter((role) => roles[role as ColourRole])
    const fillRoles = ['surface', 'screen-bg', 'action'].filter((role) => roles[role as ColourRole])
    // A token that's really both: at least 3 text uses and 3 fills.
    const count = (list: string[]) => list.reduce((sum, role) => sum + (roles[role as ColourRole] ?? 0), 0)
    if (count(textRoles) >= 3 && count(fillRoles) >= 3 && !entry.raw) notes.push(`one token as ${fillRoles.join('/')} ×${count(fillRoles)} and as text ×${count(textRoles)}: split it into a surface colour and a text colour?`)
    if (entry.raw && uses >= 2) notes.push('raw: make it a token')
    for (const pair of on) if (pair.ratio < 4.5) notes.push(`on ${pair.background} ${pair.ratio}:1 ✗ ${pair.ratio < 3 ? 'unreadable' : 'below 4.5:1'} (${pair.handles.slice(0, 3).map((use) => (screens.length > 1 ? `${use.screen} ${use.handle}` : use.handle)).join(', ')}${pair.handles.length > 3 ? ', …' : ''})`)
    return { colour, hex: entry.hex, raw: entry.raw, uses, screens: [...entry.screens], roles, on, notes }
  }).sort((a, b) => b.uses - a.uses)
}

/** Type: text settings (size, weight, family), by role, with the styles they come from. */
function typeUsage(screens: Workspace[]): TypeUse[] {
  const bySetting = new Map<string, { px: number | null; screens: Set<string>; styles: Set<string>; raw: number; uses: number }>()
  for (const ws of screens) {
    for (const el of layoutElements(ws)) {
      if (el.tagName !== 'text') continue
      const style = textStyle(ws, el)
      const read = (attr: string) => resolveValue(ws, el.getAttribute(attr) ?? style?.getAttribute(attr) ?? null)
      const { size: px, weight } = textMetrics(ws, el)
      const family = read('font-family') ?? ''
      const setting = `${px ?? '?'}/${weight}${family ? ` ${family}` : ''}`
      const entry = bySetting.get(setting) ?? { px, screens: new Set(), styles: new Set(), raw: 0, uses: 0 }
      entry.uses += 1
      entry.screens.add(ws.name)
      if (style) entry.styles.add(style.getAttribute('name') ?? '')
      else entry.raw += 1
      bySetting.set(setting, entry)
    }
  }
  const rows = [...bySetting].map(([setting, entry]) => ({ setting, ...entry }))
  return rows.map((row) => {
    const notes: string[] = []
    if (row.raw >= 3 && !row.styles.size) notes.push(`set by hand ×${row.raw}: make it a text style`)
    else if (row.raw && row.styles.size) notes.push(`${row.raw} by hand: use ${[...row.styles][0]}`)
    // A size one step off a more used one of the same weight and family.
    const near = rows.find((other) => other !== row && other.px !== null && row.px !== null && Math.abs(other.px - row.px) <= 1 && other.uses >= row.uses * 2 && other.setting.split('/')[1] === row.setting.split('/')[1])
    if (near) notes.push(`≈ ${near.setting} ×${near.uses}: drift?`)
    return { setting: row.setting, role: textRole(row.px), uses: row.uses, screens: [...row.screens], styles: [...row.styles], raw: row.raw, notes }
  }).sort((a, b) => ['heading', 'body', 'caption'].indexOf(a.role) - ['heading', 'body', 'caption'].indexOf(b.role) || b.uses - a.uses)
}

/** Spacing: gap and padding values, and whether they're on a 4px scale. */
function spacingUsage(screens: Workspace[]): SpacingUse[] {
  const byValue = new Map<string, { attr: 'gap' | 'p'; value: number; uses: number; screens: Set<string> }>()
  for (const ws of screens) {
    for (const el of layoutElements(ws)) {
      for (const attr of ['gap', 'p', 'pt', 'pr', 'pb', 'pl'] as const) {
        const raw = el.getAttribute(attr)
        if (!raw || raw.includes('$')) continue
        for (const part of raw.trim().split(/\s+/)) {
          const value = Number.parseFloat(part)
          if (!Number.isFinite(value) || value <= 0) continue
          const kind = attr === 'gap' ? 'gap' : 'p'
          const key = `${kind}:${value}`
          const entry = byValue.get(key) ?? { attr: kind, value, uses: 0, screens: new Set() }
          entry.uses += 1
          entry.screens.add(ws.name)
          byValue.set(key, entry)
        }
      }
    }
  }
  return [...byValue.values()].map((entry) => ({ attr: entry.attr, value: entry.value, uses: entry.uses, screens: [...entry.screens], onScale: entry.value % 4 === 0 || entry.value === 2 }))
    .sort((a, b) => (a.attr === b.attr ? a.value - b.value : a.attr === 'gap' ? -1 : 1))
}

/** Every colour, type setting and spacing value on every screen, by how it's used. */
export function values(ws: Workspace, options: { only?: ValuesPart[] } = {}): ValuesResult {
  const screens = screensOf(ws)
  const want = (part: ValuesPart) => !options.only || options.only.includes(part)
  return {
    covered: screens.length,
    total: screens.length,
    colours: want('colours') ? colourUsage(screens) : [],
    type: want('type') ? typeUsage(screens) : [],
    spacing: want('spacing') ? spacingUsage(screens) : [],
  }
}

/** The values as lines for an agent. */
export function valuesText(result: ValuesResult, options: { limit?: number } = {}): string[] {
  const limit = options.limit ?? 20
  const lines: string[] = []
  const pad = (text: string, width: number) => (text.length >= width ? `${text} ` : text.padEnd(width))
  if (result.colours.length) {
    lines.push('colours')
    for (const colour of result.colours.slice(0, limit)) {
      const roles = Object.entries(colour.roles).map(([role, count]) => `${role} ×${count}`).join(' · ')
      lines.push(`  ${pad(colour.colour, 14)}${pad(colour.raw ? '' : colour.hex ?? '', 9)}×${colour.uses} on ${colour.screens.length}   ${roles}`)
      for (const note of colour.notes) lines.push(`      ${note}`)
    }
    if (result.colours.length > limit) lines.push(`  … +${result.colours.length - limit} more; pass --limit`)
  }
  if (result.type.length) {
    lines.push('type')
    for (const row of result.type.slice(0, limit)) {
      lines.push(`  ${pad(row.role, 8)}${pad(row.setting, 18)}×${row.uses} on ${row.screens.length}   ${row.styles.length ? `style ${row.styles.join(', ')}` : 'no style'}`)
      for (const note of row.notes) lines.push(`      ${note}`)
    }
    if (result.type.length > limit) lines.push(`  … +${result.type.length - limit} more; pass --limit`)
  }
  if (result.spacing.length) {
    lines.push('spacing')
    for (const attr of ['gap', 'p'] as const) {
      const row = result.spacing.filter((item) => item.attr === attr)
      if (!row.length) continue
      const off = row.filter((item) => !item.onScale)
      lines.push(`  ${pad(attr, 8)}${row.map((item) => `${item.value}${item.onScale ? '' : '*'} ×${item.uses}`).join('  ')}`)
      if (off.length) lines.push(`      * off the 4px scale: ${off.map((item) => item.value).join(', ')}`)
    }
  }
  lines.push(`covered ${result.covered} of ${result.total} screens`)
  return lines
}
