// `gui context "<request>"`: what one model call needs to make an edit, gathered
// here for free instead of by an agent spending a step per look. The open
// screen's outline, the selected layer, the layers the request's words point
// at (on other screens too when it asks for them), and the vocabulary to use.
import { cmd, compactMarkup, declarationBlocks, describe, handleOf, isDeclaration, layoutRoot, openScreen, otherScreens, resolve, short, type Workspace } from './doc'
import { componentsCommand, outlineCommand, screensCommand, stylesCommand, tokensCommand } from './read'

/** Words that say what to do rather than what to do it to. */
const STOP = new Set(`the and for with into onto from this that these those here there them they its it's
make made change fix use used need needs want please also now then just more less same like look looks
add remove delete set put move create turn keep give show hide should could would can will all every each
other screen screens page pages one two three four five some any via bit lot little big bigger smaller
instead well good better right wrong still again what why how not but you your our only too very
are is was were has have had been being does did done got get let its`.split(/\s+/))

const WANTS_OTHER_SCREENS = /\b(all|every|each|other|both)\s+(the\s+)?(screens?|pages?)\b|\bscreens\b|\bacross\b/i
const MAX_CHARS = 16000
// A request for every screen needs each one's structure, not just the layers its words name.
const MAX_CHARS_ALL_SCREENS = 32000

function words(request: string): string[] {
  const found = new Set<string>()
  for (const raw of request.toLowerCase().match(/[a-z0-9$#-]{3,}/g) ?? []) {
    if (STOP.has(raw)) continue
    found.add(raw.length > 4 && raw.endsWith('s') ? raw.slice(0, -1) : raw)
  }
  return [...found]
}

function lines(text: string, max: number): string {
  const all = text.split('\n')
  return all.length > max ? [...all.slice(0, max), `… +${all.length - max} lines`].join('\n') : text
}

/** Layers whose name, copy, component, id or role mention the request's words, best first. */
function matches(ws: Workspace, keys: string[], limit: number): Element[] {
  const root = layoutRoot(ws.doc)
  if (!root || !keys.length) return []
  const scored: Array<{ el: Element; score: number }> = []
  // The root itself is the whole screen: never a useful match.
  for (const el of Array.from(root.getElementsByTagName('*'))) {
    const text = ['name', 'value', 'component', 'id', 'role'].map((attr) => el.getAttribute(attr) ?? '').join(' ').toLowerCase()
    if (!text.trim()) continue
    const score = keys.filter((key) => text.includes(key)).length
    if (score) scored.push({ el, score })
  }
  scored.sort((a, b) => b.score - a.score)
  // A match inside another match adds nothing.
  const picked: Element[] = []
  for (const { el } of scored) {
    if (picked.some((other) => other.contains(el))) continue
    picked.push(el)
    if (picked.length >= limit) break
  }
  return picked
}

/** Components declared in the screen whose id or name has one of the words. */
function namedComponents(ws: Workspace, keys: string[]): Element[] {
  if (!keys.length) return []
  return declarationBlocks(ws.doc, 'components')
    .flatMap((block) => Array.from(block.children))
    .filter((el) => keys.some((key) => `${el.getAttribute('id') ?? ''} ${el.getAttribute('name') ?? ''}`.toLowerCase().includes(key)))
    .slice(0, 3)
}

function ancestry(el: Element): string {
  const parts: string[] = []
  for (let node = el.parentElement; node && node.tagName !== 'gui'; node = node.parentElement) {
    parts.unshift(`${node.tagName}${node.getAttribute('name') ? ` "${short(node.getAttribute('name')!, 20)}"` : ''}`)
  }
  return parts.join(' › ')
}

/**
 * What one edit needs, in one answer. `target` is the selected layer's handle;
 * `allScreens` says the request covers every screen (an app's scope control), so
 * each other screen's outline comes too, within a larger budget.
 */
export function contextCommand(ws: Workspace, request: string, options: { target?: string; allScreens?: boolean } = {}): string[] {
  const { target, allScreens = false } = options
  const keys = words(request)
  const sections: Array<{ title: string; body: string }> = []
  const root = layoutRoot(ws.doc)

  if (target) {
    const el = resolve(ws, target)
    sections.push({ title: `Selected layer ${target}: ${describe(el)} · in ${ancestry(el) || 'the root'}`, body: lines(compactMarkup(el, { depth: 4 }), 80) })
  }

  const found = matches(ws, keys, 6)
  // With nothing selected and little matched ("make these the same"), a deeper
  // outline is how the model finds what the request means.
  const vague = !target && found.length < 2
  sections.unshift({
    title: `Open screen: ${ws.name}`,
    body: root ? outlineCommand(ws, handleOf(root), vague ? { depth: 5, limit: 110 } : { depth: 2, limit: 50 }).join('\n') : 'no layout yet',
  })
  if (found.length) {
    sections.push({
      title: `Layers matching ${keys.join(', ')}`,
      body: found.map((el) => `${handleOf(el)} ${describe(el)} · in ${ancestry(el) || 'the root'}${isDeclaration(el) ? ' (declaration)' : ''}\n${lines(compactMarkup(el, { depth: 2 }), 25)}`).join('\n\n'),
    })
  }

  // Components the request names: their bodies show what every instance draws.
  const named = namedComponents(ws, keys)
  if (named.length) {
    sections.push({ title: 'Components the request names', body: named.map((el) => `${handleOf(el)} ${describe(el)}\n${lines(compactMarkup(el, { depth: 4 }), 30)}`).join('\n\n') })
  }

  const others = otherScreens(ws)
  if (others.length) {
    const asked = allScreens || WANTS_OTHER_SCREENS.test(request) || others.some((file) => keys.some((key) => file.toLowerCase().includes(key)))
    const body = [screensCommand(ws).join('\n')]
    if (asked) {
      for (const file of others) {
        const other = openScreen(ws, file)
        const hits = matches(other, keys, 4)
        // Its own copies of the components the request names: edit those, not its instances.
        const copies = namedComponents(other, keys).map((el) => `  ${handleOf(el)} ${describe(el)} (its copy of the component)`)
        const found = [...hits.map((el) => `  ${handleOf(el)} ${describe(el)} · in ${ancestry(el) || 'the root'}`), ...copies]
        // Every screen in scope: its outline too, so a change to its structure
        // (a tab bar, a back button) can be made without looking further.
        const otherRoot = allScreens ? layoutRoot(other.doc) : null
        const outline = otherRoot ? outlineCommand(other, handleOf(otherRoot), { depth: 2, limit: 30 }).map((line) => `  ${line}`) : []
        const parts = [...(outline.length ? ['  Outline:', ...outline] : []), ...(found.length && outline.length ? ['  Matching the request:'] : []), ...found]
        if (parts.length) body.push(`${file} (screen "${file.replace(/\.guix$/, '')}"):\n${parts.join('\n')}`)
      }
    }
    sections.push({ title: allScreens ? 'Screens (the request covers every one of them)' : 'Screens', body: body.join('\n\n') })
  }

  sections.push({ title: 'Components', body: componentsCommand(ws, undefined, { limit: 15 }).join('\n') })
  sections.push({ title: 'Colour tokens', body: tokensCommand(ws, undefined, { type: 'color', limit: 30 }).join('\n') })
  sections.push({ title: 'Styles', body: stylesCommand(ws, undefined, { limit: 25 }).join('\n') })

  // Within budget: the later sections (vocabulary) give way first.
  const out: string[] = []
  let used = 0
  for (const { title, body } of sections) {
    const block = `## ${title}\n${body}`
    if (used + block.length > (allScreens ? MAX_CHARS_ALL_SCREENS : MAX_CHARS)) {
      out.push(`## ${title}\n(left out for length: ${cmd()} can show it)`)
      continue
    }
    out.push(block)
    used += block.length
  }
  return out
}
