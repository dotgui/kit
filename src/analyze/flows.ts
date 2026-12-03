// Landmarks and flows: what each screen has (status bar, header, back, tab
// bar, main action, sheet) and how the screens hang together (top-level tab
// destinations vs deeper steps). Found from what the file declares first
// (role=), then names, then position; every answer says which, so a guess
// reads as one.
import { describe, handleOf, layoutRoot, type Workspace } from '../query/doc'
import { screensOf } from '../query/design'

export type LandmarkKind = 'status-bar' | 'header' | 'back' | 'tab-bar' | 'primary-action' | 'sheet'
export type Evidence = 'role' | 'name' | 'icon' | 'position'

export interface Landmark {
  kind: LandmarkKind
  handle: string
  how: Evidence
  /** For a tab bar: its labels, and the active one. */
  tabs?: string[]
  active?: string
  /** For a header or action: its text. */
  label?: string
}

export interface ScreenLandmarks {
  screen: string
  title: string
  landmarks: Landmark[]
}

export interface FlowScreen {
  screen: string
  title: string
  kind: 'primary' | 'deep' | 'unknown'
  /** The tab section it belongs to (the active tab). */
  section?: string
  /** For a deep screen: the screen it most likely comes from, and why. */
  from?: string
  fromHow?: 'same section, earlier in order' | 'earlier in order'
}

export interface FlowsResult {
  covered: number
  total: number
  tabs: string[]
  screens: FlowScreen[]
  /** What doesn't fit: a deep screen with a tab bar, a top-level screen with a back control… */
  issues: Array<{ screen: string; handle?: string; what: string }>
}

const NAMES: Array<[LandmarkKind, RegExp]> = [
  ['status-bar', /status\s*bar/i],
  ['tab-bar', /tab\s*bar|bottom\s*(nav|bar)/i],
  ['header', /header|nav\s*bar|top\s*bar|app\s*bar|toolbar/i],
  ['sheet', /sheet|modal|dialog|drawer/i],
]
const ROLES: Record<string, LandmarkKind> = {
  'top-navigation-bar': 'header',
  toolbar: 'header',
  'tab-bar': 'tab-bar',
  dialog: 'sheet',
  drawer: 'sheet',
  'action-sheet': 'sheet',
  'full-screen-overlay': 'sheet',
}
const BACK_ICON = /(arrow|chevron|caret)[-_]?(left|back)|\bback\b|\bclose\b|x\.svg/i

function texts(el: Element): Element[] {
  return Array.from(el.getElementsByTagName('text'))
}

function wordsOf(el: Element): string {
  return texts(el).map((text) => text.getAttribute('value') ?? '').join(' ').trim()
}

/** The tab whose label colour (or weight) differs from the rest is the active one. */
function tabsOf(bar: Element): { tabs: string[]; active?: string } {
  const items = Array.from(bar.children).filter((child) => texts(child).length)
  const labels = items.map((item) => (texts(item)[0].getAttribute('value') ?? '').trim())
  const look = (item: Element) => {
    const text = texts(item)[0]
    return `${text.getAttribute('fill') ?? ''}|${text.getAttribute('font-weight') ?? ''}|${text.getAttribute('text-style') ?? ''}`
  }
  const looks = items.map(look)
  const counts = new Map<string, number>()
  for (const value of looks) counts.set(value, (counts.get(value) ?? 0) + 1)
  const odd = looks.findIndex((value) => counts.get(value) === 1 && looks.length > 2)
  const named = items.findIndex((item) => /selected|active|current/i.test(`${item.getAttribute('name') ?? ''} ${item.getAttribute('state') ?? ''}`))
  const index = named >= 0 ? named : odd
  return { tabs: labels, ...(index >= 0 ? { active: labels[index] } : {}) }
}

/** One screen's landmarks. */
export function screenLandmarks(ws: Workspace): ScreenLandmarks {
  const root = layoutRoot(ws.doc)
  const title = ws.doc.documentElement.getAttribute('name') ?? ws.name
  if (!root) return { screen: ws.name, title, landmarks: [] }
  const found: Landmark[] = []
  const have = (kind: LandmarkKind) => found.some((item) => item.kind === kind)
  const layers = [root, ...Array.from(root.getElementsByTagName('*'))]
  // Declared roles first, then names.
  for (const el of layers) {
    const kind = ROLES[el.getAttribute('role') ?? '']
    if (kind && !have(kind)) found.push({ kind, handle: handleOf(el), how: 'role' })
  }
  for (const el of layers) {
    for (const [kind, pattern] of NAMES) {
      if (!have(kind) && pattern.test(el.getAttribute('name') ?? '')) found.push({ kind, handle: handleOf(el), how: 'name' })
    }
  }
  const children = Array.from(root.children)
  // A status bar: a short first row with the time in it.
  if (!have('status-bar') && children[0] && /^\d{1,2}:\d{2}$/.test(wordsOf(children[0]).split(/\s+/)[0] ?? '')) found.push({ kind: 'status-bar', handle: handleOf(children[0]), how: 'position' })
  // A header: the first row after the status bar with a title in it.
  if (!have('header')) {
    const start = have('status-bar') ? 1 : 0
    const candidate = children.slice(start, start + 1).find((child) => child.tagName === 'row' && texts(child).length && texts(child).length <= 3)
    if (candidate) found.push({ kind: 'header', handle: handleOf(candidate), how: 'position' })
  }
  // A tab bar: the last row with three or more icon-and-label items.
  if (!have('tab-bar')) {
    const last = children.at(-1)
    if (last && last.tagName === 'row' && Array.from(last.children).filter((child) => texts(child).length && child.getElementsByTagName('img').length).length >= 3) {
      found.push({ kind: 'tab-bar', handle: handleOf(last), how: 'position' })
    }
  }
  const element = (handle: string) => layers.find((el) => handleOf(el) === handle)!
  const header = found.find((item) => item.kind === 'header')
  if (header) {
    const el = element(header.handle)
    header.label = wordsOf(el) || undefined
    // Back: an arrow or chevron icon in the header, or a layer named or roled like one.
    const back = [el, ...Array.from(el.getElementsByTagName('*'))].find((node) =>
      (node.tagName === 'img' && BACK_ICON.test(node.getAttribute('src') ?? '')) || /\bback\b/i.test(`${node.getAttribute('name') ?? ''} ${node.getAttribute('role') ?? ''}`))
    if (back) found.push({ kind: 'back', handle: handleOf(back), how: back.tagName === 'img' ? 'icon' : 'name' })
  }
  const tabBar = found.find((item) => item.kind === 'tab-bar')
  if (tabBar) Object.assign(tabBar, tabsOf(element(tabBar.handle)))
  // The main action: the last role=button outside the tab bar and header.
  const outside = (el: Element) => !found.some((item) => (item.kind === 'tab-bar' || item.kind === 'header') && element(item.handle).contains(el))
  const buttons = layers.filter((el) => (el.getAttribute('role') === 'button' || el.getAttribute('role') === 'floating-action-button') && outside(el))
  const main = buttons.at(-1)
  if (main) found.push({ kind: 'primary-action', handle: handleOf(main), how: 'role', label: wordsOf(main) || describe(main) })
  const order: LandmarkKind[] = ['status-bar', 'header', 'back', 'primary-action', 'sheet', 'tab-bar']
  found.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  return { screen: ws.name, title, landmarks: found }
}

export function landmarks(ws: Workspace): { covered: number; total: number; screens: ScreenLandmarks[] } {
  const screens = screensOf(ws)
  return { covered: screens.length, total: screens.length, screens: screens.map(screenLandmarks) }
}

function normal(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/**
 * Which screens are top-level (a tab's destination: in a tab section, no back
 * control) and which are deeper steps (with a back control), and what doesn't
 * fit. The design's file order stands in for the links it doesn't record.
 */
export function flows(ws: Workspace): FlowsResult {
  const all = screensOf(ws)
  // File order, which is the board's order when screens aren't placed.
  const ordered = [...all].sort((a, b) => a.name.localeCompare(b.name))
  const marks = new Map(ordered.map((screen) => [screen.name, screenLandmarks(screen)]))
  // Tabs by name, whatever their case (HOME and Home are one tab): the first spelling seen.
  const tabs: string[] = []
  for (const screen of ordered) {
    for (const tab of marks.get(screen.name)!.landmarks.find((item) => item.kind === 'tab-bar')?.tabs ?? []) if (!tabs.some((known) => normal(known) === normal(tab))) tabs.push(tab)
  }
  const canonical = (label: string | undefined) => (label === undefined ? undefined : tabs.find((tab) => normal(tab) === normal(label)) ?? label)
  const issues: FlowsResult['issues'] = []
  const screens: FlowScreen[] = []
  ordered.forEach((screen, index) => {
    const own = marks.get(screen.name)!
    const bar = own.landmarks.find((item) => item.kind === 'tab-bar')
    const back = own.landmarks.find((item) => item.kind === 'back')
    // A screen without a tab bar takes its section from its title (a "My Trips" screen is the TRIPS tab's).
    const section = canonical(bar?.active) ?? tabs.find((tab) => normal(own.title).split(' ').includes(normal(tab)))
    const kind: FlowScreen['kind'] = back ? 'deep' : section ? 'primary' : 'unknown'
    const entry: FlowScreen = { screen: screen.name, title: own.title, kind, ...(section ? { section } : {}) }
    if (kind === 'deep') {
      const earlier = ordered.slice(0, index).reverse()
      const sameSection = earlier.find((other) => {
        const otherBar = marks.get(other.name)!.landmarks.find((item) => item.kind === 'tab-bar')
        return section && canonical(otherBar?.active) === section
      })
      const from = sameSection ?? earlier[0]
      if (from) Object.assign(entry, { from: from.name, fromHow: sameSection ? 'same section, earlier in order' : 'earlier in order' })
      if (bar) issues.push({ screen: screen.name, handle: bar.handle, what: `a deeper step (it has a back control) shows the tab bar` })
      // A step whose active tab isn't the one of the screen before it.
      const before = from ? screens.find((other) => other.screen === from.name) : undefined
      if (section && before?.section && before.section !== section) issues.push({ screen: screen.name, handle: bar?.handle, what: `shows ${section} as the active tab, but follows ${before.screen} (${before.section})` })
    }
    screens.push(entry)
  })
  // Several top-level screens claiming one tab: only the first is its destination.
  const bySection = new Map<string, FlowScreen[]>()
  for (const entry of screens) if (entry.kind === 'primary' && entry.section) bySection.set(entry.section, [...(bySection.get(entry.section) ?? []), entry])
  for (const [section, list] of bySection) {
    for (const extra of list.slice(1)) {
      const back = marks.get(extra.screen)!.landmarks.find((item) => item.kind === 'back')
      if (!back) issues.push({ screen: extra.screen, what: `${section} tab, after ${list[0].screen}, with no back control: no way back to ${list[0].screen}` })
    }
  }
  for (const tab of tabs) if (!bySection.has(tab)) issues.push({ screen: '', what: `the ${tab} tab has no top-level screen (no screen shows it active without a back control)` })
  return { covered: all.length, total: all.length, tabs, screens, issues }
}

export function flowsText(result: FlowsResult): string[] {
  const lines: string[] = []
  if (result.tabs.length) lines.push(`tabs      ${result.tabs.join(' · ')}`)
  for (const kind of ['primary', 'deep', 'unknown'] as const) {
    const list = result.screens.filter((screen) => screen.kind === kind)
    if (!list.length) continue
    lines.push(`${kind.padEnd(9)} ${list.length}`)
    for (const screen of list) {
      const extra = kind === 'deep' && screen.from ? ` ← ${screen.from} (${screen.fromHow})` : ''
      lines.push(`  ${screen.screen}${screen.section ? `  [${screen.section}]` : ''}${extra}`)
    }
  }
  if (result.issues.length) {
    lines.push('issues')
    for (const issue of result.issues) lines.push(`  ${issue.screen ? `${issue.screen}${issue.handle ? ` ${issue.handle}` : ''}: ` : ''}${issue.what}`)
  }
  lines.push(`covered ${result.covered} of ${result.total} screens`)
  return lines
}

export function landmarksText(result: ReturnType<typeof landmarks>): string[] {
  const width = Math.max(...result.screens.map((screen) => screen.screen.length)) + 2
  const lines = result.screens.map((screen) => {
    const parts = screen.landmarks.map((item) => {
      const detail = item.kind === 'tab-bar' && item.tabs?.length ? ` (${item.tabs.map((tab) => (tab === item.active ? `[${tab}]` : tab)).join(' ')})` : item.label ? ` "${item.label.slice(0, 24)}"` : ''
      return `${item.kind} ${item.handle}${detail}${item.how === 'position' ? ' ?' : ''}`
    })
    return `${screen.screen.padEnd(width)}${parts.join(' · ') || 'none found'}`
  })
  return [...lines, `covered ${result.covered} of ${result.total} screens · ? = found by position, a guess`]
}
