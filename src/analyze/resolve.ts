// `resolve`: before building, map what the UI needs ("header, flight card,
// primary button, tab bar") to the components the design already has. Each
// need is matched (use it), possible (look at these), or missing (say so and
// build it with the role the catalog names; never a look-alike). Words only:
// ids, names, descriptions, roles, props, variant options and the text inside.
import { type Workspace } from '../query/doc'
import { componentElements, propsOf as readProps } from '../query/read'
import { screensOf } from '../query/design'
import { ROLE_REACH } from '../score/roleReach'
import { similar } from './similar'

export interface ResolveCandidate {
  id: string
  name: string
  /** Where it's declared: 'library', or a screen (then only that screen can place it). */
  where: string
  score: number
  role?: string
  props: string[]
  options: string[]
}

export interface Resolution {
  need: string
  status: 'matched' | 'possible' | 'missing'
  /** The best candidates, best first (one when matched). */
  candidates: ResolveCandidate[]
  /** The catalog role for this need, to build with when it's missing. */
  role?: string
  /** Not a component yet, but built by hand: the similar group to componentize first. */
  handBuilt?: { id: string; name: string; count: number; screens: number }
}

export interface ResolveResult {
  covered: number
  total: number
  results: Resolution[]
}

const STOP = new Set(['the', 'a', 'an', 'with', 'and', 'for', 'of', 'on', 'in', 'to', 'my', 'our', 'ui', 'component'])

/** Everyday words for catalog roles. */
const ROLE_WORDS: Array<[RegExp, string]> = [
  [/\b(header|nav ?bar|navigation bar|top ?bar|app ?bar|title ?bar)\b/, 'top-navigation-bar'],
  [/\b(tab ?bar|bottom ?(nav|bar|navigation))\b/, 'tab-bar'],
  [/\b(search( ?(bar|field|box|input))?)\b/, 'search-bar'],
  [/\b(text ?field|input|field|text ?box)\b/, 'text-field'],
  [/\b(fab|floating action)\b/, 'floating-action-button'],
  [/\b(button|cta|btn)\b/, 'button'],
  [/\b(card|tile)\b/, 'card'],
  [/\b(dialog|modal|alert)\b/, 'dialog'],
  [/\b(toggle|switch)\b/, 'switch'],
  [/\b(checkbox|check ?box)\b/, 'checkbox'],
  [/\b(chip|tag|pill)\b/, 'chip'],
  [/\b(avatar|profile (picture|photo))\b/, 'avatar'],
  [/\b(badge)\b/, 'badge'],
  [/\b(toast|snackbar)\b/, 'toast'],
  [/\b(sheet|drawer)\b/, 'drawer'],
  [/\b(stepper|steps)\b/, 'stepper'],
  [/\b(dropdown|select|picker)\b/, 'select'],
  [/\b(segmented( control)?)\b/, 'segmented-control'],
  [/\b(progress)\b/, 'progress-indicator'],
  [/\b(empty state)\b/, 'empty-state'],
]

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && !STOP.has(word)).map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))
}

function roleFor(need: string): string | undefined {
  const text = need.toLowerCase()
  const direct = text.replace(/\s+/g, '-')
  if (direct in ROLE_REACH) return direct
  return ROLE_WORDS.find(([pattern]) => pattern.test(text))?.[1]
}

interface Indexed extends ResolveCandidate {
  nameWords: Set<string>
  otherWords: Set<string>
  textWords: Set<string>
}

/** Every component the design declares (each once), with the words that describe it. */
function index(ws: Workspace): Indexed[] {
  const out: Indexed[] = []
  const seen = new Set<string>()
  const places: Array<{ doc: Document; where: string }> = [
    ...screensOf(ws).map((screen) => ({ doc: screen.doc, where: screen.name })),
    ...(ws.library ? [{ doc: ws.library.doc, where: 'library' }] : []),
  ]
  for (const { doc, where } of places) {
    for (const el of componentElements(doc)) {
      const id = el.getAttribute('id') ?? ''
      if (seen.has(id)) continue
      seen.add(id)
      const name = el.getAttribute('name') ?? id
      const body = Array.from(el.getElementsByTagName('*')).filter((node) => !['props', 'prop'].includes(node.tagName))
      const role = body.map((node) => node.getAttribute('role')).find(Boolean) ?? undefined
      const props = readProps(el).map((prop) => prop.getAttribute('name') ?? '')
      const options = [...new Set(Array.from(el.children).filter((child) => child.tagName === 'variant').flatMap((variant) => variant.getAttributeNames().filter((attr) => !['id', 'name', 'description'].includes(attr)).map((attr) => `${attr}=${variant.getAttribute(attr)}`)))]
      const texts = body.filter((node) => node.tagName === 'text').map((node) => node.getAttribute('value') ?? '').join(' ')
      out.push({
        id, name, where, score: 0, ...(role ? { role } : {}), props, options,
        nameWords: new Set([...words(id), ...words(name)]),
        otherWords: new Set([...words(el.getAttribute('description') ?? ''), ...props.flatMap(words), ...options.flatMap(words)]),
        textWords: new Set(words(texts)),
      })
    }
  }
  return out
}

/** Each need matched to the design's components, a few to look at, or missing (with the role to build it with). */
export function resolve(ws: Workspace, needs: string[]): ResolveResult {
  const screens = screensOf(ws)
  const components = index(ws)
  // Hand-built groups, worked out once and only when a need is missing.
  let cached: ReturnType<typeof similar>['groups'] | null = null
  const groups = () => (cached ??= similar(ws).groups)
  const results = needs.map((raw) => raw.trim()).filter(Boolean).map((need): Resolution => {
    const role = roleFor(need)
    const wanted = words(need)
    const scored = components.map((component) => {
      let score = 0
      let named = false
      for (const word of wanted) {
        if (component.nameWords.has(word)) {
          score += 3
          named = true
        }
        else if (component.otherWords.has(word)) score += 1
        else if (component.textWords.has(word)) score += 0.5
      }
      if (role && component.role === role) score += 5
      // The need is the component's id or name outright ("button" → button).
      const plain = need.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      if (component.id === plain || component.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === plain) score += 3
      const { nameWords: _n, otherWords: _o, textWords: _t, ...shown } = component
      return { ...shown, score, named }
    }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score)
    const [best, second] = scored
    const strip = ({ named: _named, ...item }: (typeof scored)[number]) => item
    // Matched: a clear, strong winner named like the need (a role alone is only a lead). Possible: something to look at.
    if (best && best.named && best.score >= 4 && (!second || second.score < best.score * 0.75)) return { need, status: 'matched', candidates: [strip(best)], ...(role ? { role } : {}) }
    // Not matched: maybe built by hand already (a similar group with that role or name).
    const group = groups().find((item) => (role && item.role === role) || words(item.name).some((word) => wanted.includes(word)))
    const handBuilt = group ? { handBuilt: { id: group.id, name: group.name, count: group.count, screens: group.screens.length } } : {}
    if (best && best.score >= 2) return { need, status: 'possible', candidates: scored.slice(0, 3).map(strip), ...(role ? { role } : {}), ...handBuilt }
    return { need, status: 'missing', candidates: [], ...(role ? { role } : {}), ...handBuilt }
  })
  return { covered: screens.length, total: screens.length, results }
}

/** The resolution as lines: one need per line, what to use, and what to do about what's missing. */
export function resolveText(result: ResolveResult, home: string): string[] {
  const width = Math.max(...result.results.map((item) => item.need.length)) + 4
  const describe = (candidate: ResolveCandidate) => {
    const where = candidate.where === 'library' ? 'library' : candidate.where === home ? 'this screen' : `${candidate.where} only: gui promote ${candidate.id} first`
    const few = (list: string[]) => (list.length > 4 ? `${list.slice(0, 4).join(', ')}, … (${list.length})` : list.join(', '))
    const extra = [candidate.role ? `role ${candidate.role}` : '', candidate.props.length ? `props ${few(candidate.props)}` : '', candidate.options.length ? `options ${few(candidate.options)}` : ''].filter(Boolean)
    return `${candidate.id} (${where})${extra.length ? ` · ${extra.join(' · ')}` : ''}`
  }
  const lines = result.results.map((item) => {
    const label = `"${item.need}"`.padEnd(width)
    if (item.status === 'matched') return `${label}matched   ${describe(item.candidates[0])}`
    if (item.status === 'possible') return `${label}possible  ${item.candidates.map((candidate) => candidate.id).join(' | ')}: look at them (gui prop <id>)${item.handBuilt ? `; also built by hand ×${item.handBuilt.count}: ${item.handBuilt.id}` : ''}`
    if (item.handBuilt) return `${label}missing   not a component, but built by hand ×${item.handBuilt.count} on ${item.handBuilt.screens} screen${item.handBuilt.screens === 1 ? '' : 's'}: gui componentize ${item.handBuilt.id} --name "${item.handBuilt.name}" first`
    return `${label}missing   nothing in the design; build it${item.role ? ` with role="${item.role}"` : ''} and say it's missing`
  })
  const counts = (status: Resolution['status']) => result.results.filter((item) => item.status === status).length
  return [...lines, `${counts('matched')} matched · ${counts('possible')} possible · ${counts('missing')} missing · covered ${result.covered} of ${result.total} screens`]
}
