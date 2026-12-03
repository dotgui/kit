/**
 * The board (RFC-0058): where each screen of a package sits among the others.
 *
 * A document's root layout node may carry `x`/`y` — its top-left on the
 * package's shared canvas. Absent means auto-arranged. Every consumer resolves
 * the board with `resolveBoard`, so every tool draws the same one.
 *
 * DOM-free and layout-free: heights a root does not fix (a hugging `<col>`)
 * are computed by a renderer, so callers pass each screen's rendered size.
 */

/** Space between auto-arranged screens, and the nudge an overlapping one gets. */
export const BOARD_GAP = 100

const LAYOUT_ROOTS = new Set(['frame', 'col', 'row', 'grid', 'stack', 'group'])

/** A root's board position as written: placed, unplaced, or half (one axis only). */
export type BoardPosition =
  | { kind: 'placed'; x: number; y: number }
  | { kind: 'unplaced' }
  | { kind: 'half' }

export interface BoardScreen {
  /** The document's filename, or any id the caller uses. */
  name: string
  position: BoardPosition
  /** The screen's rendered size (RFC-0058 §2). */
  w: number
  h: number
}

export interface BoardBox {
  name: string
  x: number
  y: number
  w: number
  h: number
  /** True when the document's own position was used unchanged. */
  kept: boolean
}

export interface BoardIssue {
  code: 'board-half-position' | 'board-overlap'
  name: string
  message: string
}

export interface ResolvedBoard {
  /** Every screen's box, in document order. */
  boxes: BoardBox[]
  issues: BoardIssue[]
}

// ── Reading and writing the root's x/y, as text ─────────────────────────────

interface RootTag {
  tag: string
  /** The opening tag's span in the markup, `<` to `>` inclusive. */
  start: number
  end: number
  attrs: Record<string, string>
}

const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'))?/g

function readAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const m of source.matchAll(ATTR_RE)) attrs[m[1]] = m[2] ? m[2].slice(1, -1) : ''
  return attrs
}

/**
 * The document's root layout node: the first layout element directly under
 * `<gui>` (declaration blocks like `<components>` are skipped). Null when
 * there is none.
 */
function findRoot(xml: string): RootTag | null {
  const TAG = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z][\w.:-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/g
  let depth = 0
  for (const m of xml.matchAll(TAG)) {
    const [whole, closing, tag, attrSource, selfClosing] = m
    if (!tag) continue
    if (closing) { depth--; continue }
    // depth 0 is <gui>; its children are at depth 1.
    if (depth === 1 && LAYOUT_ROOTS.has(tag)) {
      return { tag, start: m.index!, end: m.index! + whole.length - 1, attrs: readAttrs(attrSource) }
    }
    if (!selfClosing) depth++
  }
  return null
}

const NUMBER_RE = /^-?\d+(?:\.\d+)?$/

/** Where a document's root says its screen sits on the board. */
export function boardPosition(xml: string): BoardPosition {
  const root = findRoot(xml)
  if (!root) return { kind: 'unplaced' }
  const x = root.attrs.x
  const y = root.attrs.y
  if (x === undefined && y === undefined) return { kind: 'unplaced' }
  if (x === undefined || y === undefined || !NUMBER_RE.test(x) || !NUMBER_RE.test(y)) return { kind: 'half' }
  return { kind: 'placed', x: Number(x), y: Number(y) }
}

function formatNumber(n: number): string {
  return String(Math.round(n * 100) / 100)
}

/**
 * The markup with its root at `x`, `y` on the board. Only the root's opening
 * tag changes; every other byte is kept. Markup with no root comes back as is.
 */
export function withBoardPosition(xml: string, x: number, y: number): string {
  const root = findRoot(xml)
  if (!root) return xml
  let open = xml.slice(root.start, root.end + 1)
  for (const [attr, value] of [['x', x], ['y', y]] as const) {
    const re = new RegExp(`(\\s${attr}\\s*=\\s*)("[^"]*"|'[^']*')`)
    if (re.test(open)) open = open.replace(re, `$1"${formatNumber(value)}"`)
    else open = open.replace(new RegExp(`^<${root.tag}`), `<${root.tag} ${attr}="${formatNumber(value)}"`)
  }
  // Keep x before y when both were added.
  open = open.replace(new RegExp(`^<${root.tag} y="([^"]*)" x="([^"]*)"`), `<${root.tag} x="$2" y="$1"`)
  return xml.slice(0, root.start) + open + xml.slice(root.end + 1)
}

/** The markup with its root's board position removed (back to auto-arranged). */
export function withoutBoardPosition(xml: string): string {
  const root = findRoot(xml)
  if (!root) return xml
  const open = xml.slice(root.start, root.end + 1).replace(/\s(x|y)\s*=\s*("[^"]*"|'[^']*')/g, '')
  return xml.slice(0, root.start) + open + xml.slice(root.end + 1)
}

// ── Resolving ────────────────────────────────────────────────────────────────

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  // Touching edges is fine; sharing any area is not.
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/**
 * The board every consumer draws (RFC-0058 §3, §5):
 *
 * 1. Placed screens, in document order, keep their position unless they
 *    overlap a screen already settled; then they slide right, to the rightmost
 *    right edge among the settled screens they overlap plus BOARD_GAP, until
 *    they overlap nothing.
 * 2. Unplaced screens (no position, or half of one) go in one row to the right
 *    of everything settled, tops at the topmost settled edge, BOARD_GAP apart.
 *
 * A valid board comes out unchanged.
 */
export function resolveBoard(screens: BoardScreen[]): ResolvedBoard {
  const settled: BoardBox[] = []
  const boxes = new Map<number, BoardBox>()
  const issues: BoardIssue[] = []

  screens.forEach((screen, index) => {
    if (screen.position.kind === 'half') {
      issues.push({ code: 'board-half-position', name: screen.name, message: `${screen.name}: the root has only one of x and y — a board position needs both. Treated as unplaced.` })
      return
    }
    if (screen.position.kind !== 'placed') return
    const box: BoardBox = { name: screen.name, x: screen.position.x, y: screen.position.y, w: screen.w, h: screen.h, kept: true }
    let hit = settled.filter((other) => overlaps(box, other))
    if (hit.length) {
      issues.push({ code: 'board-overlap', name: screen.name, message: `${screen.name} overlaps ${hit.map((b) => b.name).join(', ')} on the board — screens may touch but not overlap. Moved right.` })
    }
    while (hit.length) {
      box.x = Math.max(...hit.map((b) => b.x + b.w)) + BOARD_GAP
      box.kept = false
      hit = settled.filter((other) => overlaps(box, other))
    }
    settled.push(box)
    boxes.set(index, box)
  })

  let nextX = settled.length ? Math.max(...settled.map((b) => b.x + b.w)) + BOARD_GAP : 0
  const top = settled.length ? Math.min(...settled.map((b) => b.y)) : 0
  screens.forEach((screen, index) => {
    if (boxes.has(index)) return
    const box: BoardBox = { name: screen.name, x: nextX, y: top, w: screen.w, h: screen.h, kept: false }
    nextX += screen.w + BOARD_GAP
    boxes.set(index, box)
  })

  return { boxes: screens.map((_, index) => boxes.get(index)!), issues }
}
