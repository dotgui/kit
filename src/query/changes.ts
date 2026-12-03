// What changed in a design, as a short list a person or an agent can act on
// ("Card: radius 8→12", "Header: subtitle removed", "new screen: Settings"),
// not a line diff of the markup (`raw` gives the lines). Snapshots come from
// the host: the CLI reads them from git, an editor from its own history. Moved
// here from the CLI's gx (cli/src/gx/changes.ts).
import { boardPosition } from '../package/board'
import { diffHunks, diffLines } from '../diff/index'
import { cmd, declarationBlocks, handleOf, layoutRoot, parse, prettyDocument, serialize, short } from './doc'

/** A design at one point in time: its screens by file name, and its library. */
export interface Snapshot {
  screens: Record<string, string>
  library?: string
}

// ── Describing changes ──

/** Attributes too long or too noisy to show as before→after. */
const OPAQUE = new Set(['d', 'src', 'source-id'])

function value(attr: string, text: string): string {
  if (OPAQUE.has(attr) && text.length > 24) return `‹${text.length} chars›`
  const clean = short(text, 40)
  // Copy and names read as quoted text; colours, numbers and $tokens bare.
  const bare = /^(#[0-9a-fA-F]{3,8}|-?\d+(\.\d+)?%?|\$[A-Za-z_][\w-]*)$/.test(clean) || (/^[a-z][a-z0-9-]*$/.test(clean) && attr !== 'name' && attr !== 'value')
  return bare ? clean : `"${clean}"`
}

function attrChanges(a: Element, b: Element, skip: Set<string> = new Set()): string[] {
  const out: string[] = []
  const names = new Set([...a.getAttributeNames(), ...b.getAttributeNames()])
  for (const name of names) {
    if (skip.has(name)) continue
    const before = a.getAttribute(name)
    const after = b.getAttribute(name)
    if (before === after) continue
    if (before === null) out.push(`+${name}=${value(name, after!)}`)
    else if (after === null) out.push(`-${name}=${value(name, before)}`)
    else if (OPAQUE.has(name) && (before.length > 24 || after.length > 24)) out.push(`${name} changed`)
    else out.push(`${name} ${value(name, before)}→${value(name, after)}`)
  }
  return out
}

/** What a layer is called: its name, an instance's component, a text's copy, its id, or its tag. */
function label(el: Element): string {
  const name = el.getAttribute('name')
  if (name) return short(name, 32)
  if (el.tagName === 'instance') return `${el.getAttribute('component') ?? 'instance'} instance`
  if (el.tagName === 'text' && el.getAttribute('value')) return `text "${short(el.getAttribute('value')!, 28)}"`
  const id = el.getAttribute('id')
  if (id) return `#${id}`
  return el.tagName
}

/** A label with the nearest named ancestor when the layer has no name of its own. */
function placed(el: Element, root: Element): string {
  if (el === root || el.getAttribute('name')) return label(el)
  for (let node = el.parentElement; node && node !== root.parentElement; node = node.parentElement) {
    if (node.getAttribute('name')) return `${short(node.getAttribute('name')!, 24)} › ${label(el)}`
  }
  return label(el)
}

interface Change {
  /** The layer it's about. */
  subject: string
  /** What happened to it, said the same way for every layer it happened to (so they collapse). */
  what: string
  /** The layer's handle now, when it still exists. */
  handle?: string
  /** For spotting moves: a removed or added layer's markup. */
  markup?: string
  kind: 'changed' | 'added' | 'removed'
}

function key(el: Element): string {
  const id = el.getAttribute('id')
  if (id) return `#${id}`
  return `${el.tagName}|${el.getAttribute('name') ?? el.getAttribute('component') ?? ''}`
}

/** Longest common subsequence of two lists under `same`; pairs of indexes. */
function lcs<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): Array<[number, number]> {
  const n = a.length
  const m = b.length
  if (!n || !m) return []
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = same(a[i], b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const pairs: Array<[number, number]> = []
  for (let i = 0, j = 0; i < n && j < m;) {
    if (same(a[i], b[j])) {
      pairs.push([i, j])
      i += 1
      j += 1
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1
    else j += 1
  }
  return pairs
}

/**
 * Matches two layers' children and records what changed. Identical subtrees
 * anchor first, so an insertion doesn't shift every later sibling; between
 * anchors, layers match by id, name or component and are compared in turn.
 */
function compareTree(a: Element, b: Element, rootA: Element, rootB: Element, out: Change[], skip?: Set<string>): void {
  const changed = attrChanges(a, b, skip)
  if (changed.length) out.push({ subject: placed(b, rootB), what: changed.join(', '), handle: handleOf(b), kind: 'changed' })
  const childrenA = Array.from(a.children)
  const childrenB = Array.from(b.children)
  const markupA = childrenA.map((el) => serialize(el))
  const markupB = childrenB.map((el) => serialize(el))
  const anchors = lcs(childrenA.map((_, i) => i), childrenB.map((_, j) => j), (i, j) => markupA[i] === markupB[j])
  let lastA = 0
  let lastB = 0
  for (const [ai, bi] of [...anchors, [childrenA.length, childrenB.length] as [number, number]]) {
    const gapA = childrenA.slice(lastA, ai)
    const gapB = childrenB.slice(lastB, bi)
    const matched = lcs(gapA, gapB, (x, y) => key(x) === key(y))
    const usedA = new Set(matched.map(([i]) => i))
    const usedB = new Set(matched.map(([, j]) => j))
    for (const [i, j] of matched) compareTree(gapA[i], gapB[j], rootA, rootB, out)
    gapA.forEach((el, i) => {
      if (!usedA.has(i)) out.push({ subject: placed(a, rootA), what: `${label(el)} removed`, markup: serialize(el), kind: 'removed' })
    })
    gapB.forEach((el, j) => {
      if (!usedB.has(j)) out.push({ subject: placed(b, rootB), what: `${label(el)} added`, handle: handleOf(el), markup: serialize(el), kind: 'added' })
    })
    lastA = ai + 1
    lastB = bi + 1
  }
}

/** A removed and an added layer with the same markup is one layer that moved. */
function foldMoves(changes: Change[]): Change[] {
  const added = changes.filter((change) => change.kind === 'added')
  const out: Change[] = []
  const taken = new Set<Change>()
  for (const change of changes) {
    if (taken.has(change)) continue
    if (change.kind === 'removed') {
      const twin = added.find((other) => !taken.has(other) && other.markup === change.markup)
      if (twin) {
        taken.add(twin)
        out.push({ subject: change.what.replace(/ removed$/, ''), what: `moved to ${twin.subject}`, handle: twin.handle, kind: 'changed' })
        continue
      }
    }
    out.push(change)
  }
  return out
}

/** Named declarations of one kind, by key: tokens, styles, modes, components. */
function declarations(doc: Document, block: string, keyOf: (el: Element) => string | null): Map<string, Element> {
  const found = new Map<string, Element>()
  for (const parent of declarationBlocks(doc, block)) {
    for (const el of Array.from(parent.children)) {
      const k = keyOf(el)
      if (k && !found.has(k)) found.set(k, el)
    }
  }
  return found
}

function compareDeclarations(a: Document, b: Document): string[] {
  const lines: string[] = []
  const kinds: Array<{ block: string; keyOf: (el: Element) => string | null; name: (el: Element) => string; skip: string[] }> = [
    { block: 'tokens', keyOf: (el) => el.getAttribute('name'), name: (el) => `token $${el.getAttribute('name')}`, skip: ['name'] },
    { block: 'styles', keyOf: (el) => (el.getAttribute('name') ? `${el.tagName}|${el.getAttribute('name')}` : null), name: (el) => `${el.tagName} "${el.getAttribute('name')}"`, skip: ['name'] },
    { block: 'fonts', keyOf: (el) => el.getAttribute('family') ?? el.getAttribute('name'), name: (el) => `font ${el.getAttribute('family') ?? el.getAttribute('name')}`, skip: [] },
  ]
  for (const kind of kinds) {
    const before = declarations(a, kind.block, kind.keyOf)
    const after = declarations(b, kind.block, kind.keyOf)
    for (const [k, el] of after) {
      const old = before.get(k)
      if (!old) {
        const shown = el.getAttribute('value')
        lines.push(`new ${kind.name(el)}${shown !== null ? ` = ${value('value', shown)}` : ''}`)
        continue
      }
      const changed = attrChanges(old, el, new Set(kind.skip))
      // A token's one value reads best bare: "token $primary #3B82F6→#2563EB".
      if (changed.length === 1 && changed[0].startsWith('value ')) lines.push(`${kind.name(el)} ${changed[0].slice(6)}`)
      else if (changed.length) lines.push(`${kind.name(el)}: ${changed.join(', ')}`)
      if (serialize(old) !== serialize(el) && !changed.length) lines.push(`${kind.name(el)} changed`)
    }
    for (const [k, el] of before) if (!after.has(k)) lines.push(`${kind.name(el)} removed`)
  }
  // Mode axes: <mode> at the top, or inside <modes>.
  const modes = (doc: Document) => new Map(Array.from(doc.documentElement.querySelectorAll(':scope > mode, :scope > modes > mode')).map((el) => [el.getAttribute('name') ?? '', el]))
  const modesBefore = modes(a)
  const modesAfter = modes(b)
  for (const [name, el] of modesAfter) {
    const old = modesBefore.get(name)
    if (!old) lines.push(`new mode ${name}: ${el.getAttribute('values') ?? ''}`)
    else {
      const changed = attrChanges(old, el, new Set(['name']))
      if (changed.length) lines.push(`mode ${name}: ${changed.join(', ')}`)
    }
  }
  for (const name of modesBefore.keys()) if (!modesAfter.has(name)) lines.push(`mode ${name} removed`)
  return lines
}

function components(doc: Document): Map<string, Element> {
  return declarations(doc, 'components', (el) => (el.tagName === 'component' || el.tagName === 'component-set' ? el.getAttribute('id') : null))
}

/** Changes said once each; the same change on many layers is one line. */
function collapse(changes: Change[]): string[] {
  const byWhat = new Map<string, Change[]>()
  for (const change of changes) {
    const group = byWhat.get(change.what)
    if (group) group.push(change)
    else byWhat.set(change.what, [change])
  }
  const lines: string[] = []
  for (const [what, group] of byWhat) {
    if (group.length > 3 && group.every((change) => change.kind === 'changed')) {
      const names = [...new Set(group.map((change) => change.subject))]
      lines.push(`${what} on ${group.length} layers (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''})`)
      continue
    }
    for (const change of group) lines.push(`${change.subject}: ${what}${change.handle ? ` · ${change.handle}` : ''}`)
  }
  return lines
}

/**
 * A screen's move on the board (RFC-0058): its root's x/y, said as a move
 * rather than two attribute edits. Null when the position didn't change, or
 * either side has half a position (that reads best as the edit it is).
 */
function boardMove(before: string, after: string, name: string): string | null {
  const was = boardPosition(before)
  const now = boardPosition(after)
  if (was.kind === 'half' || now.kind === 'half') return null
  if (now.kind === 'placed') {
    if (was.kind === 'placed') return was.x === now.x && was.y === now.y ? null : `moved ${name} to ${now.x}, ${now.y}`
    return `placed ${name} at ${now.x}, ${now.y}`
  }
  return was.kind === 'placed' ? `unplaced ${name} (auto-arranged)` : null
}

const BOARD_LINE = /^(moved|placed|unplaced) /

/** What changed in one document (a screen or the library); `board` for a screen, whose root x/y is its place on the board. */
export function compareDocuments(before: string, after: string, options: { board?: boolean } = {}): string[] {
  const a = parse(before)
  const b = parse(after)
  if (!a || !b) return [`${!a ? 'the old version' : 'it'} doesn't parse as dotgui markup; ${cmd()} diff --raw shows the lines`]
  const lines: string[] = []
  const move = options.board ? boardMove(before, after, b.documentElement.getAttribute('name') || 'screen') : null
  if (move) lines.push(move)
  const rootChanges = attrChanges(a.documentElement, b.documentElement)
  if (rootChanges.length) lines.push(`<gui>: ${rootChanges.join(', ')}`)
  lines.push(...compareDeclarations(a, b))

  const changes: Change[] = []
  const before_ = components(a)
  const after_ = components(b)
  for (const [id, el] of after_) {
    const old = before_.get(id)
    if (!old) lines.push(`new component ${id}${el.getAttribute('name') ? ` "${el.getAttribute('name')}"` : ''} · ${handleOf(el)}`)
    else if (serialize(old) !== serialize(el)) {
      const inside: Change[] = []
      compareTree(old, el, old, el, inside)
      changes.push(...inside.map((change) => ({ ...change, subject: `component ${id}${change.subject === label(el) ? '' : ` › ${change.subject}`}` })))
    }
  }
  for (const id of before_.keys()) if (!after_.has(id)) lines.push(`component ${id} removed`)

  const rootA = layoutRoot(a)
  const rootB = layoutRoot(b)
  if (rootA && rootB) {
    if (rootA.tagName === rootB.tagName) compareTree(rootA, rootB, rootA, rootB, changes, move ? new Set(['x', 'y']) : undefined)
    else changes.push({ subject: 'screen', what: `root <${rootA.tagName}> replaced by <${rootB.tagName}>`, handle: handleOf(rootB), kind: 'changed' })
  } else if (rootA || rootB) {
    lines.push(rootB ? `layout added · ${handleOf(rootB)}` : 'layout removed')
  }
  lines.push(...collapse(foldMoves(changes)))
  return lines
}

export function screenLabel(file: string, markup: string): string {
  const name = markup.match(/<gui\b[^>]*\bname="([^"]*)"/)?.[1]
  return name ? `${name} (${file})` : file
}

function rawDiff(before: string, after: string, pretty: (markup: string) => string): string[] {
  const hunks = diffHunks(diffLines(pretty(before), pretty(after)), 1)
  return hunks.flatMap((hunk) => ['@@', ...hunk.lines.map((line) => `${line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '} ${line.text}`)])
}

/** The changes between two snapshots, screen by screen; with one screen, no headings. */
export function describeSnapshots(then: Snapshot, now: Snapshot, options: { raw?: boolean; pretty?: (markup: string) => string } = {}): string[] {
  const pretty = options.pretty ?? prettyDocument
  const names = [...new Set([...Object.keys(then.screens), ...Object.keys(now.screens)])].sort()
  const sections: Array<{ title: string; lines: string[] }> = []
  const newScreens: string[] = []
  const removed: string[] = []
  const moves: string[] = []
  for (const name of names) {
    const before = then.screens[name]
    const after = now.screens[name]
    if (before === undefined) newScreens.push(`new screen: ${screenLabel(name, after)}`)
    else if (after === undefined) removed.push(`screen removed: ${screenLabel(name, before)}`)
    else if (before !== after) {
      const lines = options.raw ? rawDiff(before, after, pretty) : compareDocuments(before, after, { board: true })
      // A screen that only moved is one line: "moved Sign up to 490, 0".
      if (lines.length === 1 && BOARD_LINE.test(lines[0]) && !options.raw) { moves.push(lines[0]); continue }
      sections.push({ title: screenLabel(name, after), lines: lines.length ? lines : ['formatting only'] })
    }
  }
  if ((then.library ?? '') !== (now.library ?? '')) {
    if (then.library === undefined) newScreens.push('new library')
    else if (now.library === undefined) removed.push('library removed')
    else sections.push({ title: 'library', lines: options.raw ? rawDiff(then.library, now.library, pretty) : compareDocuments(then.library, now.library) })
  }
  const out = [...newScreens, ...removed, ...moves]
  const single = sections.length === 1 && !out.length && names.length === 1
  for (const section of sections) {
    if (single) out.push(...section.lines)
    else out.push(`${section.title}:`, ...section.lines.map((line) => `  ${line}`))
  }
  return out
}

