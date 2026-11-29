/**
 * @dotgui/kit/diff — line diffs for reviewing a change to a design's markup
 * (Myers' algorithm). Copied from Popover's src/lib/diff.ts without behavior changes.
 */

export interface DiffLine {
  type: 'same' | 'add' | 'remove'
  text: string
  /** Line numbers in the old and new text (1-based), where the line exists. */
  oldLine?: number
  newLine?: number
}

/** A run of changed lines with a little unchanged context around it. */
export interface DiffHunk {
  lines: DiffLine[]
}

// Past this many differing lines, the diff is reported as a whole replacement.
const MAX_EDIT_DISTANCE = 4000

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n')
  const b = after.split('\n')
  // Common ends are cheap to strip and usually most of the file.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1
    endB -= 1
  }
  const middle = myers(a.slice(start, endA), b.slice(start, endB))
  const out: DiffLine[] = []
  let oldLine = 1
  let newLine = 1
  const push = (type: DiffLine['type'], text: string) => {
    out.push({
      type,
      text,
      oldLine: type === 'add' ? undefined : oldLine,
      newLine: type === 'remove' ? undefined : newLine,
    })
    if (type !== 'add') oldLine += 1
    if (type !== 'remove') newLine += 1
  }
  for (let index = 0; index < start; index += 1) push('same', a[index])
  for (const op of middle) push(op.type, op.text)
  for (let index = endA; index < a.length; index += 1) push('same', a[index])
  return out
}

function myers(a: string[], b: string[]): Array<{ type: DiffLine['type']; text: string }> {
  const n = a.length
  const m = b.length
  if (!n) return b.map((text) => ({ type: 'add' as const, text }))
  if (!m) return a.map((text) => ({ type: 'remove' as const, text }))
  const max = Math.min(n + m, MAX_EDIT_DISTANCE)
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  let found = false
  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
        ? v[offset + k + 1]
        : v[offset + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        found = true
        break
      }
    }
  }
  if (!found) {
    return [
      ...a.map((text) => ({ type: 'remove' as const, text })),
      ...b.map((text) => ({ type: 'add' as const, text })),
    ]
  }
  // Walk the trace back from the end to recover the edit script.
  const ops: Array<{ type: DiffLine['type']; text: string }> = []
  let x = n
  let y = m
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const vd = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && vd[offset + k - 1] < vd[offset + k + 1]) ? k + 1 : k - 1
    const prevX = vd[offset + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      x -= 1
      y -= 1
      ops.push({ type: 'same', text: a[x] })
    }
    if (d > 0) {
      if (x === prevX) {
        y -= 1
        ops.push({ type: 'add', text: b[y] })
      } else {
        x -= 1
        ops.push({ type: 'remove', text: a[x] })
      }
    }
  }
  return ops.reverse()
}

/** The changed parts of a diff, each with `context` unchanged lines around it. */
export function diffHunks(lines: DiffLine[], context = 3): DiffHunk[] {
  const hunks: DiffHunk[] = []
  let current: DiffLine[] | null = null
  let trailing = 0
  lines.forEach((line, index) => {
    if (line.type !== 'same') {
      if (!current) {
        current = lines.slice(Math.max(0, index - context), index)
        hunks.push({ lines: current })
      }
      current.push(line)
      trailing = 0
      return
    }
    if (!current) return
    if (trailing < context) {
      current.push(line)
      trailing += 1
      return
    }
    // Join the next change if it's close enough to share context.
    const next = lines.slice(index, index + context + 1).findIndex((item) => item.type !== 'same')
    if (next !== -1) {
      current.push(line)
      return
    }
    current = null
  })
  return hunks
}

export function countChanges(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of lines) {
    if (line.type === 'add') added += 1
    else if (line.type === 'remove') removed += 1
  }
  return { added, removed }
}
