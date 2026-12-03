// `query()`: jQuery for .gui. Select layers with `$(selector, filters)`, change
// every match with chainable methods, then `$.save()` once: it lint-checks the
// whole result and gives back all of it, or nothing. See SPEC.md; agents learn
// it from CHEATSHEET.md.
//
// Built on the rest of this module: the ops (ops.ts) for the edits that need
// care (tokens, renames, components), the layer helpers (../edit/layers) for
// structure, the read commands (read.ts) for the text answers, and the
// semantic diff (changes.ts). Nothing here touches files: the host decides
// where the result of `save` goes.
import { lintMarkup, type LintIssue } from '../lint/index'
import { getLibrary, type GuiPackage } from '../package/index'
import { duplicateAt, elementAt, insertAt, isContainer, moveTo, pathOf, unwrapAt, wrapAt, type WrapTag } from '../edit/layers'
import {
  addedIssues, configure, declarationBlocks, DesignError, fail, findScreen, handleOf, inStyleOf, isDeclaration,
  layoutRoot, openWorkspace, parse, parseFragment, resolve, compactMarkup, type DesignSource, type Workspace,
} from './doc'
import {
  allTokens, hardcodedCommand, inspectCommand, mapCommand, outlineCommand, screensCommand, stylesCommand,
} from './read'
import { contextCommand } from './context'
import { componentsAcross, refsAcross, tokensAcross } from './design'
import { runOp } from './ops'
import { componentize, type ComponentizeDetails } from './componentize'
import { SHARED_ATTRIBUTES, TAG_ATTRIBUTES, TAKES_SHARED } from '../schema/attributes'
import { describeSnapshots } from './changes'
import { addIcons, autoTokenize, emptyLibrary, promote, swapOnto, visibleComponent, type EditContext, type IconSource } from './system'
import { addProp, checkPlaced, declaredComponent, makeVariants, propOwner, propsOf, removeProp, renameProp, switchVariant, type PropInfo, type PropType, type VariantLooks } from './components'
import { audit, type AuditOptions, type AuditResult } from '../analyze/audit'
import { similar, type SimilarOptions, type SimilarResult } from '../analyze/similar'
import { values, type ValuesPart, type ValuesResult } from '../analyze/values'
import { flows, landmarks, type FlowsResult, type ScreenLandmarks } from '../analyze/flows'
import { designMap } from '../analyze/map'
import { resolve as resolveNeeds, type ResolveResult } from '../analyze/resolve'

// ── Types ──

/** Where a design comes from, when it isn't a package or one markup string. */
export interface QuerySource {
  /** Every screen but the library, by name (a file name like design.guix). */
  screens(): string[]
  markupOf(name: string): string
  /** The library's markup, if the design has one. */
  library?(): string | undefined
}

export type QueryInput = GuiPackage | string | QuerySource

export interface QueryOptions {
  /** The screen `$` starts on, by name or part of one. Default: the first (a package's primary). */
  screen?: string
  /** A DOM with CSS selectors, for Node (happy-dom). A browser's own is used otherwise. */
  dom?: { DOMParser: typeof globalThis.DOMParser; XMLSerializer: typeof globalThis.XMLSerializer }
}

/** One value to match: exact (names and text ignore case), `'Card*'`, a regex, or any of a list. */
export type Pattern = string | number | RegExp | Array<string | number | RegExp>

export type Selector = string | Element | Element[] | Collection

export interface Filters {
  name?: Pattern
  text?: Pattern
  of?: Pattern
  props?: Record<string, Pattern>
  uses?: Pattern
  fill?: Pattern
  stroke?: Pattern
  role?: Pattern
  has?: Selector | [Selector | undefined, Filters?]
  /** Where to look: a screen name, 'all', or a handle (inside that layer). The same as `screen`. */
  within?: string
  screen?: string
  where?: (el: Element) => boolean
}

const FILTERS = ['name', 'text', 'of', 'props', 'uses', 'fill', 'stroke', 'role', 'has', 'within', 'screen', 'where']

/** A layer's attribute value for `.set`: a function gets the old value and the layer's place in the selection. */
export type AttrValue = string | number | null | undefined | ((old: string | null, index: number) => string | number | null | undefined)

/** What `.info()` gives for each layer. */
export interface LayerInfo {
  handle: string
  screen: string
  tag: string
  name: string | null
  text: string | null
  attrs: Record<string, string>
}

/** A lint issue a pending change adds, with the screen it's on. */
export interface QueryIssue extends LintIssue {
  screen: string
  /** The same problem was already there: a change copied it (a variant of a body that had it). */
  repeat?: boolean
}

export interface SaveResult {
  /** The new markup of each screen that changed. */
  screens: Record<string, string>
  /** The library's new markup, when a token change reached it. */
  library?: string
  /** For a package input: the new package (the input is never changed). */
  package?: GuiPackage
  /** For a markup input: the new markup. */
  markup?: string
  /** One line per change, and the warnings, as they were before the save. */
  log: string[]
  warnings: string[]
}

/** The `$` a script works with: call it to select; its properties work on the whole design. */
export interface Query {
  (selector?: Selector, filters?: Filters): Collection
  /** The screen this `$` is on. */
  readonly name: string
  screen(name: string): Query
  screens(): string
  outline(options?: { depth?: number }): string
  /** This screen at a glance; `{ design: true }`: the whole design in about 60 lines. */
  map(options?: { design?: boolean }): string
  context(request: string, options?: { target?: string; allScreens?: boolean }): string
  tokens(filter?: string, options?: { type?: string }): string
  styles(filter?: string): string
  components(filter?: string): string
  refs(name: string): string
  hardcoded(): string
  /** Every screen: raw values, drift, accessibility, unused tokens, components a screen can't see (@dotgui/kit/analyze). */
  audit(options?: AuditOptions): AuditResult
  /** Layers built the same way on every screen, with the component each group would become. */
  similar(options?: SimilarOptions): SimilarResult
  /** Every colour, type setting and spacing value on every screen, by how it's used. */
  values(options?: { only?: ValuesPart[] }): ValuesResult
  /** Per screen: status bar, header, back, tab bar, main action, sheet. */
  landmarks(): { covered: number; total: number; screens: ScreenLandmarks[] }
  /** Top-level screens vs deeper steps, and what doesn't fit. */
  flows(): FlowsResult
  /** What the UI needs, mapped to the design's components: matched, possible, or missing (with the role to build it with). */
  resolve(needs: string[] | string): ResolveResult
  /** A component (or a set, or one variant) by id or name, wherever it's declared: edit its body like any layers. */
  component(id: string): Collection
  /** Icon components in the library from SVG assets: masked frames whose colour is a token and a prop. */
  addIcons(icons: IconSource[], options?: { color?: string; size?: number }): Query
  /** Moves a component, token or style from the screens into the library, with what it uses. */
  promote(name: string): Query
  /** Every raw colour a visible token already has becomes the token; `near` takes close ones too. */
  autoTokenize(options?: { near?: number }): Query
  token(name: string, value: string | number | Record<string, string>): Query
  rename(from: string, to: string): Query
  tokenize(value: string, name: string): Query
  check(): QueryIssue[]
  diff(): string[]
  log(): string[]
  warnings(): string[]
  save(options?: { force?: boolean }): SaveResult
  reset(): Query
}

// ── The design: every screen, opened as needed, sharing one library ──

const NON_LAYER = new Set(['appearance', 'segment', 'props'])

class Design {
  readonly store: DesignSource
  readonly names: string[]
  private readonly source: QuerySource
  private readonly input: QueryInput
  private readonly opened = new Map<string, Workspace>()
  /** Each screen's markup as last saved: what the pending changes are measured against. */
  private readonly base = new Map<string, string>()
  private baseLibrary: string | undefined
  library: Workspace['library'] = null
  libraryChanged = false
  readonly touched = new Set<string>()
  readonly lines: string[] = []
  readonly warned: string[] = []

  constructor(input: QueryInput) {
    this.input = input
    this.source = toSource(input)
    this.names = this.source.screens()
    if (!this.names.length) fail('the design has no screens')
    for (const name of this.names) this.base.set(name, this.source.markupOf(name))
    this.baseLibrary = this.source.library?.()
    this.library = this.parseLibrary()
    const design = this
    this.store = {
      screens: () => design.names,
      markupOf: (name) => design.base.get(name) ?? fail(`no screen ${name}`),
      open: (name) => design.screen(name),
    }
  }

  private parseLibrary(): Workspace['library'] {
    if (this.baseLibrary === undefined) return null
    const doc = parse(this.baseLibrary)
    return doc ? { markup: this.baseLibrary, doc } : null
  }

  /** A screen, parsed once and kept: changes build up on it until save or reset. */
  screen(name: string): Workspace {
    let ws = this.opened.get(name)
    if (!ws) {
      ws = openWorkspace(this.store, name, this.base.get(name) ?? fail(`no screen ${name}`))
      ws.library = this.library
      this.opened.set(name, ws)
    }
    return ws
  }

  private libraryScreen: Workspace | null = null

  /** The library as a workspace, so its component bodies can be selected and edited like a screen's layers. */
  libraryWorkspace(): Workspace | null {
    if (!this.library) return null
    this.libraryScreen ??= { store: this.store, name: 'library', markup: this.library.markup, doc: this.library.doc, library: null }
    this.libraryScreen.doc = this.library.doc
    this.libraryScreen.markup = this.library.markup
    return this.libraryScreen
  }

  /** The library; with `create`, an empty one for a design that has none (written on save). */
  libraryFor(create: boolean): Workspace['library'] {
    if (!this.library && create) {
      this.library = emptyLibrary()
      this.libraryChanged = true
      for (const ws of this.opened.values()) ws.library = this.library
    }
    return this.library
  }

  /** What the design-system edits (promote, swap, tokenize) work through. */
  context(): EditContext {
    return {
      screens: () => this.names.map((name) => this.screen(name)),
      library: (create) => this.libraryFor(create),
      touch: (ws) => this.touch(ws),
      touchLibrary: () => {
        this.libraryChanged = true
      },
    }
  }

  /** The screen name a query (exact, or part of a file or screen name) means. */
  find(query: string): string {
    if (this.names.includes(query)) return query
    return findScreen(this.store, null, query)
  }

  /** The screen an element is on. */
  owner(el: Element): Workspace {
    for (const ws of this.opened.values()) if (el.ownerDocument === ws.doc) return ws
    if (this.library && el.ownerDocument === this.library.doc) return this.libraryWorkspace()!
    fail('that layer is not in this design')
  }

  /** Runs one change; a failure drops every pending change, so nothing half-done is kept. */
  change<T>(run: () => T): T {
    try {
      return run()
    } catch (error) {
      this.reset()
      throw error instanceof DesignError ? new DesignError(`${error.message}\nnothing pending was kept`) : error
    }
  }

  note(line: string): void {
    this.lines.push(line)
  }

  warn(line: string): void {
    this.warned.push(line)
  }

  /** The screens' and library's markup now, for those that changed. */
  pending(): { screens: Record<string, string>; library?: string } {
    const screens: Record<string, string> = {}
    for (const name of this.touched) {
      const ws = this.screen(name)
      const next = inStyleOf(ws.markup, ws.doc)
      if (next !== ws.markup) screens[name] = next
    }
    let library: string | undefined
    if (this.libraryChanged && this.library) {
      const next = inStyleOf(this.library.markup, this.library.doc)
      if (next !== this.library.markup) library = next
    }
    return { screens, library }
  }

  /** Lint errors the pending changes add: the library on its own, each screen against it. */
  issues(pending = this.pending()): QueryIssue[] {
    const issues: QueryIssue[] = []
    const added = (was: LintIssue[], now: LintIssue[], screen: string) => {
      const known = new Set(was.map((issue) => `${issue.level}|${issue.message}`))
      for (const issue of addedIssues(was, now)) issues.push({ ...issue, screen, ...(known.has(`${issue.level}|${issue.message}`) ? { repeat: true } : {}) })
    }
    if (pending.library !== undefined && this.library) added(lintMarkup(this.library.markup).issues, lintMarkup(pending.library).issues, 'library')
    const before = this.library?.markup
    const after = pending.library ?? before
    for (const [name, next] of Object.entries(pending.screens)) {
      added(lintMarkup(this.screen(name).markup, { library: before }).issues, lintMarkup(next, { library: after }).issues, name)
    }
    return issues
  }

  save(force: boolean): SaveResult {
    const pending = this.pending()
    if (!force) {
      const errors = this.issues(pending).filter((issue) => issue.level === 'error')
      if (errors.length) {
        const list = errors.slice(0, 6).map((issue) => `  ${this.names.length > 1 ? `${issue.screen}: ` : ''}${issue.where ? `${issue.where}: ` : ''}${issue.message}`).join('\n')
        const repeats = errors.some((issue) => issue.repeat)
        fail(`not saved: the changes add ${errors.length} lint error${errors.length === 1 ? '' : 's'}\n${list}${errors.length > 6 ? `\n  +${errors.length - 6} more` : ''}${repeats ? '\n  these repeat errors the original already had: fix them in the original first, then try again' : ''}`)
      }
    }
    const result: SaveResult = { screens: pending.screens, log: [...this.lines], warnings: [...this.warned] }
    if (pending.library !== undefined) result.library = pending.library
    if (typeof this.input === 'string') {
      result.markup = pending.screens[this.names[0]] ?? this.base.get(this.names[0])
    } else if (isPackage(this.input)) {
      const pkg = this.input
      if (pending.library !== undefined && pkg.libraryFiles) fail('the library is split across library/ files; change its tokens there')
      const documents = { ...(pkg.documents ?? { [this.names[0]]: pkg.xml }), ...pending.screens }
      const primary = pkg.primary ?? this.names[0]
      result.package = { ...pkg, xml: documents[primary] ?? pkg.xml, ...(pkg.documents ? { documents } : {}), ...(pending.library !== undefined ? { library: pending.library } : {}) }
    }
    // What was saved is the new starting point.
    for (const [name, next] of Object.entries(pending.screens)) {
      this.base.set(name, next)
      this.screen(name).markup = next
    }
    if (pending.library !== undefined && this.library) {
      this.baseLibrary = pending.library
      this.library.markup = pending.library
    }
    this.touched.clear()
    this.libraryChanged = false
    this.lines.length = 0
    this.warned.length = 0
    return result
  }

  /** Puts every changed screen (and the library) back as last saved, in place, so `$` keeps working. */
  reset(): void {
    for (const name of this.touched) {
      const ws = this.opened.get(name)
      if (!ws) continue
      ws.doc = parse(ws.markup) ?? fail(`${name} no longer parses`)
    }
    if (this.libraryChanged && this.library) {
      if (this.library.markup === '') {
        // A library made by this script's changes: gone with them.
        this.library = null
        for (const ws of this.opened.values()) ws.library = null
      } else {
        this.library.doc = parse(this.library.markup) ?? fail('the library no longer parses')
      }
    }
    this.touched.clear()
    this.libraryChanged = false
    this.lines.length = 0
    this.warned.length = 0
  }

  /** Marks a screen changed; a token op that reached the library marks it too. */
  touch(ws: Workspace): void {
    // An edit in the library (a component body there) changes the library, not a screen.
    if (ws === this.libraryScreen) {
      this.libraryChanged = true
      return
    }
    this.touched.add(ws.name)
    if (ws.libraryChanged) {
      this.libraryChanged = true
      ws.libraryChanged = false
    }
  }

  /** Every screen and its markup before the pending changes, and now. */
  snapshots(): { then: { screens: Record<string, string>; library?: string }; now: { screens: Record<string, string>; library?: string } } {
    const pending = this.pending()
    const then: Record<string, string> = {}
    for (const name of Object.keys(pending.screens)) then[name] = this.screen(name).markup
    return {
      then: { screens: then, library: pending.library !== undefined ? this.library?.markup : undefined },
      now: { screens: pending.screens, library: pending.library },
    }
  }
}

function isPackage(input: QueryInput): input is GuiPackage {
  return typeof input === 'object' && input !== null && typeof (input as GuiPackage).xml === 'string'
}

function toSource(input: QueryInput): QuerySource {
  if (typeof input === 'string') return { screens: () => ['design.guix'], markupOf: () => input }
  if (isPackage(input)) {
    const documents = input.documents ?? { [input.primary ?? 'design.guix']: input.xml }
    const primary = input.primary && documents[input.primary] !== undefined ? input.primary : Object.keys(documents).sort()[0]
    // The primary first, then the rest in file order.
    const names = [primary, ...Object.keys(documents).sort().filter((name) => name !== primary)]
    return { screens: () => names, markupOf: (name) => documents[name], library: () => getLibrary(input) }
  }
  return input
}

// ── Matching ──

function matchValue(actual: string | null | undefined, pattern: Pattern): boolean {
  if (actual === null || actual === undefined) return false
  if (Array.isArray(pattern)) return pattern.some((one) => matchValue(actual, one))
  if (pattern instanceof RegExp) {
    pattern.lastIndex = 0
    return pattern.test(actual)
  }
  const wanted = String(pattern).toLowerCase()
  const value = actual.toLowerCase()
  if (!wanted.includes('*')) return value === wanted
  const re = new RegExp(`^${wanted.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's')
  return re.test(value)
}

/** The words a layer shows: a text layer's value (or its segments'). */
function ownText(el: Element): string | null {
  if (el.tagName !== 'text') return null
  const value = el.getAttribute('value')
  if (value !== null) return value
  const segments = Array.from(el.children).filter((child) => child.tagName === 'segment')
  return segments.length ? segments.map((segment) => segment.getAttribute('value') ?? '').join('') : el.textContent?.trim() ?? null
}

function isLayer(el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) if (NON_LAYER.has(node.tagName)) return false
  return el.tagName !== 'gui'
}

/** Layers inside an element, in document order. */
function layersIn(el: Element): Element[] {
  return Array.from(el.getElementsByTagName('*')).filter(isLayer)
}

/** Every layer of a screen: its layout root and everything inside. */
function screenLayers(ws: Workspace): Element[] {
  const root = layoutRoot(ws.doc)
  return root ? [root, ...layersIn(root)] : []
}

const REF = /\$([A-Za-z_][A-Za-z0-9_-]*)/g
const STYLE_ATTRS = ['text-style', 'fill-style', 'effect-style']

/** Ids and names an instance's component answers to: its id, its name, and its set's. */
function componentNames(ws: Workspace, id: string): string[] {
  const names = [id]
  for (const doc of [ws.doc, ws.library?.doc]) {
    if (!doc) continue
    for (const block of declarationBlocks(doc, 'components')) {
      for (const el of Array.from(block.getElementsByTagName('*'))) {
        if (el.getAttribute('id') !== id) continue
        names.push(el.getAttribute('name') ?? '')
        const set = el.parentElement
        if (set && set.tagName === 'component-set') names.push(set.getAttribute('id') ?? '', set.getAttribute('name') ?? '')
      }
    }
  }
  return names.filter(Boolean)
}

function passes(el: Element, ws: Workspace, filters: Filters): boolean {
  if (filters.name !== undefined && !matchValue(el.getAttribute('name'), filters.name)) return false
  if (filters.role !== undefined && !matchValue(el.getAttribute('role'), filters.role)) return false
  if (filters.fill !== undefined && !matchValue(el.getAttribute('fill'), filters.fill)) return false
  if (filters.stroke !== undefined && !matchValue(el.getAttribute('stroke'), filters.stroke)) return false
  if (filters.text !== undefined) {
    const texts = [el, ...layersIn(el)].map(ownText).filter((text): text is string => text !== null)
    if (!texts.some((text) => matchValue(text, filters.text!))) return false
  }
  if (filters.of !== undefined) {
    if (el.tagName !== 'instance') return false
    if (!componentNames(ws, el.getAttribute('component') ?? '').some((name) => matchValue(name, filters.of!))) return false
  }
  if (filters.props !== undefined) {
    if (el.tagName !== 'instance') return false
    for (const [prop, pattern] of Object.entries(filters.props)) if (!matchValue(el.getAttribute(prop), pattern)) return false
  }
  if (filters.uses !== undefined) {
    const used: string[] = []
    for (const attr of Array.from(el.attributes)) {
      for (const match of attr.value.matchAll(REF)) used.push(`$${match[1]}`)
      if (STYLE_ATTRS.includes(attr.name)) used.push(attr.value)
    }
    const pattern = filters.uses
    // '$primary' and 'primary' both name the token; a style is named as it is.
    const variants = (one: string | number | RegExp) => (typeof one === 'string' && !one.startsWith('$') ? [one, `$${one}`] : [one])
    const patterns = (Array.isArray(pattern) ? pattern : [pattern]).flatMap(variants)
    if (!used.some((value) => matchValue(value, patterns))) return false
  }
  if (filters.has !== undefined) {
    // ['instance', { of: 'icon' }] is a selector and its filters; anything else is a selector.
    const tuple = Array.isArray(filters.has) && (typeof filters.has[0] === 'string' || filters.has[0] === undefined)
    const [selector, inner] = tuple ? (filters.has as [Selector | undefined, Filters?]) : [filters.has as Selector, undefined]
    if (!layersIn(el).some((child) => is(child, ws, selector, inner ?? {}))) return false
  }
  if (filters.where !== undefined && !filters.where(el)) return false
  return true
}

/** Whether a layer answers to a selector and filters (screen aside). */
function is(el: Element, ws: Workspace, selector: Selector | undefined, filters: Filters = {}): boolean {
  if (selector !== undefined && selector !== 'any') {
    if (selector instanceof Collection) {
      if (!selector.toArray().includes(el)) return false
    } else if (Array.isArray(selector)) {
      if (!selector.includes(el)) return false
    } else if (typeof selector !== 'string') {
      if (selector !== el) return false
    } else if (/^\d+(\.\d+)*$/.test(selector)) {
      if (handleOf(el) !== selector) return false
    } else if (/^#[a-z][a-z0-9-]*$/.test(selector)) {
      if (el.getAttribute('id') !== selector.slice(1)) return false
    } else {
      try {
        if (!el.matches(selector)) return false
      } catch {
        fail(`not a valid selector: ${selector} (quote values with $ or spaces: [fill="$primary"])`)
      }
    }
  }
  return passes(el, ws, filters)
}

function checkFilters(filters: Filters | undefined): Filters {
  if (filters === undefined) return {}
  if (typeof filters !== 'object' || filters === null || Array.isArray(filters)) fail('filters are an object, like { name: "Card*" }')
  for (const key of Object.keys(filters)) {
    if (!FILTERS.includes(key)) fail(`unknown filter "${key}"; filters: ${FILTERS.join(', ')}`)
  }
  return filters
}

/** How a selection is shown in warnings: $('text', { name: 'Subtitel' }). */
function label(selector: Selector | undefined, filters: Filters | undefined): string {
  const show = (value: unknown): string => {
    if (value instanceof RegExp) return String(value)
    if (typeof value === 'function') return 'fn'
    if (Array.isArray(value)) return `[${value.map(show).join(', ')}]`
    if (value instanceof Collection) return '$(…)'
    if (value && typeof value === 'object') return `{ ${Object.entries(value).map(([key, inner]) => `${key}: ${show(inner)}`).join(', ')} }`
    return typeof value === 'string' ? `'${value}'` : String(value)
  }
  const parts = [selector === undefined ? undefined : typeof selector === 'string' ? `'${selector}'` : show(selector), filters && Object.keys(filters).length ? show(filters) : undefined]
  return `$(${parts.filter(Boolean).join(', ')})`
}

// ── A selection ──

interface Item {
  el: Element
  ws: Workspace
}

export class Collection {
  /** @internal */
  constructor(
    private readonly design: Design,
    private readonly home: Workspace,
    private readonly items: Item[],
    private readonly previous: Collection | null,
    /** @internal How the selection was made, for saying what was there when it matched nothing. */
    private readonly origin: Origin = { label: '$(…)', searched: [] },
  ) {}

  // ── Moving around ──

  private derive(items: Item[]): Collection {
    const seen = new Set<Element>()
    const unique = items.filter(({ el }) => (seen.has(el) ? false : (seen.add(el), true)))
    return new Collection(this.design, this.home, unique, this, { label: `${this.origin.label}…`, searched: this.origin.searched })
  }

  /** Matching layers inside these (not these themselves). */
  find(selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    const found = this.derive(this.items.flatMap(({ el, ws }) => layersIn(el).filter((child) => is(child, ws, selector, checked)).map((child) => ({ el: child, ws }))))
    if (!found.count() && this.count()) this.design.warn(`.find(${label(selector, filters).slice(2, -1)}) matched nothing`)
    return found
  }

  children(selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    return this.derive(this.items.flatMap(({ el, ws }) => Array.from(el.children).filter((child) => isLayer(child) && is(child, ws, selector, checked)).map((child) => ({ el: child, ws }))))
  }

  parent(selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    return this.derive(this.items.flatMap(({ el, ws }) => {
      const parent = el.parentElement
      return parent && isLayer(parent) && !isDeclarationBlock(parent) && is(parent, ws, selector, checked) ? [{ el: parent, ws }] : []
    }))
  }

  parents(selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    return this.derive(this.items.flatMap(({ el, ws }) => {
      const out: Item[] = []
      for (let node = el.parentElement; node && isLayer(node) && !isDeclarationBlock(node); node = node.parentElement) if (is(node, ws, selector, checked)) out.push({ el: node, ws })
      return out
    }))
  }

  /** Each layer itself, or its nearest ancestor, that matches. */
  closest(selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    return this.derive(this.items.flatMap(({ el, ws }) => {
      for (let node: Element | null = el; node && isLayer(node) && !isDeclarationBlock(node); node = node.parentElement) if (is(node, ws, selector, checked)) return [{ el: node, ws }]
      return []
    }))
  }

  siblings(selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    return this.derive(this.items.flatMap(({ el, ws }) =>
      Array.from(el.parentElement?.children ?? []).filter((child) => child !== el && isLayer(child) && is(child, ws, selector, checked)).map((child) => ({ el: child, ws }))))
  }

  private sibling(direction: 1 | -1, selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    return this.derive(this.items.flatMap(({ el, ws }) => {
      let node = direction === 1 ? el.nextElementSibling : el.previousElementSibling
      while (node && !isLayer(node)) node = direction === 1 ? node.nextElementSibling : node.previousElementSibling
      return node && is(node, ws, selector, checked) ? [{ el: node, ws }] : []
    }))
  }

  /** The layer right after each one. */
  next(selector?: Selector, filters?: Filters): Collection {
    return this.sibling(1, selector, filters)
  }

  /** The layer right before each one. */
  prev(selector?: Selector, filters?: Filters): Collection {
    return this.sibling(-1, selector, filters)
  }

  /** Keeps the layers that match, or that a test passes: `(el, i) => boolean`. */
  filter(selector?: Selector | ((el: Element, index: number) => boolean), filters?: Filters): Collection {
    if (typeof selector === 'function') {
      const test = selector
      return this.derive(this.items.filter(({ el }, index) => test(el, index)))
    }
    const checked = checkFilters(filters)
    return this.derive(this.items.filter(({ el, ws }) => is(el, ws, selector, checked)))
  }

  not(selector?: Selector | ((el: Element, index: number) => boolean), filters?: Filters): Collection {
    const kept = new Set(this.filter(selector, filters).toArray())
    return this.derive(this.items.filter(({ el }) => !kept.has(el)))
  }

  /** Keeps the layers that contain a match. */
  has(selector?: Selector, filters?: Filters): Collection {
    const checked = checkFilters(filters)
    return this.derive(this.items.filter(({ el, ws }) => layersIn(el).some((child) => is(child, ws, selector, checked))))
  }

  /** Whether any selected layer matches. */
  is(selector?: Selector, filters?: Filters): boolean {
    const checked = checkFilters(filters)
    return this.items.some(({ el, ws }) => is(el, ws, selector, checked))
  }

  first(): Collection {
    return this.derive(this.items.slice(0, 1))
  }

  last(): Collection {
    return this.derive(this.items.slice(-1))
  }

  /** The layer at `index` (negative counts from the end). */
  eq(index: number): Collection {
    const item = this.items[index < 0 ? this.items.length + index : index]
    return this.derive(item ? [item] : [])
  }

  slice(start: number, end?: number): Collection {
    return this.derive(this.items.slice(start, end))
  }

  /** These layers and more: a selection, or `$(selector, filters)` on the same screen. */
  add(selector: Selector, filters?: Filters): Collection {
    const more = selector instanceof Collection ? selector.items : select(this.design, this.home, selector, filters, false).items
    return this.derive([...this.items, ...more])
  }

  /** The selection before the last move. */
  end(): Collection {
    return this.previous ?? this
  }

  // ── Reading ──

  count(): number {
    return this.items.length
  }

  /** The first layer's attribute, as written ('$surface'). Warns when the selected layers differ. */
  attr(name: string): string | null {
    if (!this.items.length) return null
    const value = this.items[0].el.getAttribute(name)
    if (this.items.some(({ el }) => el.getAttribute(name) !== value)) {
      this.design.warn(`.attr('${name}') differs across the ${this.items.length} selected layers; read the first (${this.where(this.items[0])})`)
    }
    return value
  }

  /** The first layer's attribute with its tokens resolved ('#FFFFFF'). */
  value(name: string): string | null {
    const raw = this.attr(name)
    if (raw === null) return null
    const tokens = allTokens(this.items[0].ws)
    return raw.replace(REF, (whole, token: string) => tokens.find((item) => item.name === token)?.values ?? whole)
  }

  /** The first layer's words; with a value, sets every selected text layer's words. */
  text(): string | null
  text(value: string | ((old: string | null, index: number) => string)): Collection
  text(value?: string | ((old: string | null, index: number) => string)): string | null | Collection {
    if (value === undefined) {
      if (!this.items.length) return null
      const { el } = this.items[0]
      return ownText(el) ?? (layersIn(el).map(ownText).filter((text) => text !== null).join(' ') || null)
    }
    this.change('text', () => {
      for (const { el, ws } of this.items) {
        if (el.tagName !== 'text') {
          const hint = el.tagName === 'instance' ? `; an instance's text is a prop: .set({ ${textProp(ws, el) ?? 'label'}: … })` : ''
          fail(`.text() on <${el.tagName}> ${this.where({ el, ws })}: only text layers have words${hint}`)
        }
      }
      this.items.forEach(({ el }, index) => {
        const next = typeof value === 'function' ? value(ownText(el), index) : value
        const segments = Array.from(el.children).filter((child) => child.tagName === 'segment')
        if (segments.length) {
          segments[0].setAttribute('value', next)
          for (const extra of segments.slice(1)) extra.remove()
        } else {
          el.setAttribute('value', next)
        }
      })
      return `text "${typeof value === 'function' ? '…' : value}" on ${this.places()}`
    })
    return this
  }

  /** Each layer's handle now: '2.1' (with its screen when it isn't this one). */
  handles(): string[] {
    return this.items.map((item) => this.where(item))
  }

  info(): LayerInfo[] {
    return this.items.map(({ el, ws }) => ({
      handle: handleOf(el),
      screen: ws.name,
      tag: el.tagName,
      name: el.getAttribute('name'),
      text: ownText(el),
      attrs: Object.fromEntries(Array.from(el.attributes).map((attr) => [attr.name, attr.value])),
    }))
  }

  /** Compact markup, one element per line. */
  markup(options: { depth?: number; full?: boolean } = {}): string {
    return this.items.map(({ el }) => compactMarkup(el, { depth: options.depth ?? 3, full: options.full })).join('\n')
  }

  /** The first layer, with its tokens, styles and props resolved. */
  inspect(): string {
    if (!this.items.length) return 'nothing selected'
    const { el, ws } = this.items[0]
    return inspectCommand(ws, handleOf(el)).join('\n')
  }

  /** The layer tree under each layer. */
  outline(options: { depth?: number } = {}): string {
    return this.items.map(({ el, ws }) => outlineCommand(ws, handleOf(el), { depth: options.depth }).join('\n')).join('\n')
  }

  toArray(): Element[] {
    return this.items.map(({ el }) => el)
  }

  each(fn: (el: Element, index: number) => void): Collection {
    this.items.forEach(({ el }, index) => fn(el, index))
    return this
  }

  map<T>(fn: (el: Element, index: number) => T): T[] {
    return this.items.map(({ el }, index) => fn(el, index))
  }

  // ── Changing ──

  /** Sets attributes on every layer; null removes one; a function gets (old, i). */
  set(attrs: Record<string, AttrValue>): Collection {
    const entries = Object.entries(attrs ?? {})
    if (!entries.length) fail('.set() needs attributes: .set({ radius: 12 })')
    this.change('set', () => {
      for (const { el, ws } of this.items) {
        for (const [key, raw] of entries) if (raw !== null && raw !== undefined && raw !== '') checkAttribute(this.design, el, ws, el.tagName === 'text' && key === 'color' ? 'fill' : key)
      }
      let changed = false
      this.items.forEach(({ el }, index) => {
        for (const [key, raw] of entries) {
          // Text is coloured with fill= since 0.3.10; an old color= would linger beside it.
          const name = el.tagName === 'text' && key === 'color' ? 'fill' : key
          const old = el.getAttribute(name)
          const value = typeof raw === 'function' ? raw(old, index) : raw
          if (value === null || value === undefined || value === '') {
            if (old !== null) changed = true
            el.removeAttribute(name)
          } else {
            if (old !== String(value)) changed = true
            el.setAttribute(name, String(value))
          }
          if (el.tagName === 'text' && name === 'fill') el.removeAttribute('color')
        }
      })
      if (!changed && this.items.length) this.design.warn(`.set() changed nothing on ${this.places()}: the values were already so`)
      const summary = entries.map(([key, raw]) => (raw === null || raw === undefined || raw === '' ? `-${key}` : typeof raw === 'function' ? key : `${key}=${raw}`)).join(' ')
      return `set ${summary} on ${this.places()}`
    })
    return this
  }

  remove(): Collection {
    this.change('remove', () => {
      const places = this.places()
      // Inner layers go with their outer ones.
      for (const { el } of this.items) if (!this.items.some((other) => other.el !== el && other.el.contains(el))) el.remove()
      return `removed ${places}`
    })
    return this
  }

  /** Copies each layer right after itself; returns the copies. */
  duplicate(): Collection {
    const copies: Item[] = []
    this.change('duplicate', () => {
      const lines: string[] = []
      for (const { el, ws } of this.items) {
        const [path] = duplicateAt(ws.doc, [pathOf(el)])
        const copy = elementAt(ws.doc, path)!
        copies.push({ el: copy, ws })
        lines.push(`${this.where({ el, ws })} → ${path.join('.')}`)
      }
      return `duplicated ${lines.join(', ')}`
    })
    return this.derive(copies)
  }

  /** Puts layers inside each one, last: markup, or a selection (which moves). */
  append(content: string | Selector): Collection {
    return this.insert('append', content, (el) => [el, el.children.length])
  }

  prepend(content: string | Selector): Collection {
    return this.insert('prepend', content, (el) => [el, 0])
  }

  before(content: string | Selector): Collection {
    return this.insert('before', content, (el) => [el.parentElement!, Array.from(el.parentElement!.children).indexOf(el)])
  }

  after(content: string | Selector): Collection {
    return this.insert('after', content, (el) => [el.parentElement!, Array.from(el.parentElement!.children).indexOf(el) + 1])
  }

  /** Moves these layers into the target, last. */
  appendTo(target: Selector): Collection {
    this.target(target, 'appendTo').append(this)
    return this
  }

  /** Moves these layers into the target, first. */
  prependTo(target: Selector): Collection {
    this.target(target, 'prependTo').prepend(this)
    return this
  }

  /** Swaps each layer for new markup; returns the new layers. */
  replaceWith(markup: string): Collection {
    const made: Item[] = []
    this.change('replaceWith', () => {
      const lines: string[] = []
      for (const { el, ws } of this.items) {
        const before = this.where({ el, ws })
        const elements = checkPlaced(ws, parseFragment(ws.doc, markup))
        el.replaceWith(...elements)
        made.push(...elements.map((one) => ({ el: one, ws })))
        lines.push(`${before} → ${elements.map((one) => handleOf(one)).join(', ')}`)
      }
      return `replaced ${lines.join(', ')}`
    })
    return this.derive(made)
  }

  /** Wraps the layers together in a new col (or row, stack); returns the wrapper. */
  wrap(tag: WrapTag = 'col'): Collection {
    if (!['col', 'row', 'stack'].includes(tag)) fail(".wrap() takes 'col', 'row' or 'stack'")
    const made: Item[] = []
    this.change('wrap', () => {
      if (!this.items.length) return null
      const ws = this.items[0].ws
      if (this.items.some((item) => item.ws !== ws)) fail('.wrap() needs layers on one screen')
      const places = this.places()
      const path = wrapAt(ws.doc, this.items.map(({ el }) => pathOf(el)), tag)
      if (!path) fail('.wrap() needs layers that share a parent')
      made.push({ el: elementAt(ws.doc, path)!, ws })
      return `wrapped ${places} in <${tag}> ${path.join('.')}`
    })
    return this.derive(made)
  }

  /** Replaces each layer with its children; returns them. */
  unwrap(): Collection {
    const made: Item[] = []
    this.change('unwrap', () => {
      const lines: string[] = []
      for (const { el, ws } of this.items) {
        const before = this.where({ el, ws })
        const paths = unwrapAt(ws.doc, pathOf(el))
        if (!paths) fail(`can't unwrap ${before}`)
        made.push(...paths.map((path) => ({ el: elementAt(ws.doc, path)!, ws })))
        lines.push(`${before} → ${paths.map((path) => path.join('.')).join(', ')}`)
      }
      return `unwrapped ${lines.join(', ')}`
    })
    return this.derive(made)
  }

  /** A raw value ('#6B7280') becomes $name wherever it appears in these layers. */
  tokenize(value: string, name: string): Collection {
    this.change('tokenize', () => {
      const lines: string[] = []
      let any = false
      for (const { el, ws } of this.items) {
        try {
          lines.push(runOp(ws, { op: 'tokenize', from: value, to: name, within: handleOf(el) }))
          any = true
        } catch (error) {
          if (!(error instanceof DesignError && error.message.startsWith(`no ${value} in`))) throw error
        }
      }
      if (!any && this.items.length) fail(`no ${value} in ${this.places()}`)
      return lines.join('; ')
    })
    return this
  }

  /**
   * The first layer becomes a component, and the rest its instances; returns
   * the instances. Copies on other screens too: the component then goes in the
   * library, and their copies are swapped onto it.
   */
  componentize(name: string): Collection {
    if (!name) fail(".componentize() needs a name: .componentize('Card')")
    const made: Item[] = []
    this.change('componentize', () => {
      if (!this.items.length) return null
      const { el: model, ws } = this.items[0]
      const here = this.items.filter((item) => item.ws === ws)
      const elsewhere = this.items.filter((item) => item.ws !== ws)
      // Copies on other screens shape the component too, so swapping them onto it keeps what they show.
      const details: ComponentizeDetails = { settled: new Set(), instances: [] }
      const lines = [componentize(ws.doc, model, here.slice(1).map(({ el }) => el), name, elsewhere.map(({ el }) => el), details)]
      const component = model.closest('component') ?? fail('the new component went missing')
      const id = component.getAttribute('id') ?? ''
      const ctx = this.design.context()
      // Copies that highlight different items: a variant per item, and each copy shows its own.
      const highlight = details.highlight
      const variantFor = (value: string, on: Workspace): Element => {
        const set = visibleComponent(on, id) ?? fail(`${id} isn't visible on ${on.name}`)
        if (!highlight) return set
        return Array.from(set.children).find((child) => child.tagName === 'variant' && child.getAttribute(highlight.axis) === value) ?? fail(`${id} has no ${highlight.axis}=${value}`)
      }
      if (highlight) {
        // Each instance then shows its own item, so not where makeVariants first put it.
        lines.push(makeVariants(ctx, component, { [highlight.axis]: highlight.values }, highlight.looks).replace(/; \d+ instances? now [\w-]+$/, ''))
        details.instances.forEach((instance, n) => switchVariant(ws, instance, { [highlight.axis]: highlight.chosen[n] }))
      }
      for (const instance of details.instances) made.push({ el: instance, ws })
      if (elsewhere.length) {
        // Several screens: the component goes in the library, and their copies become instances of it.
        lines.push(promote(ctx, id))
        elsewhere.forEach((item, n) => {
          const target = variantFor(highlight?.chosen[here.length + n] ?? '', item.ws)
          const before = this.where(item)
          const { instance, lost } = swapOnto(item.ws, item.el, target, details.settled)
          if (lost.length) this.design.warn(`${before}: no prop for ${lost.slice(0, 4).join(', ')}${lost.length > 4 ? ', …' : ''}; those differences are gone`)
          made.push({ el: instance, ws: item.ws })
          this.design.touch(item.ws)
          lines.push(`swapped ${before} onto ${target.getAttribute('id')}`)
        })
      }
      return lines.join('; ')
    })
    return this.derive(made)
  }

  /**
   * Replaces each layer with an instance of a component built the same way,
   * passing what it shows as props; returns the instances. What the copies
   * have that no prop carries is lost, and said in the warnings.
   */
  swap(componentId: string): Collection {
    const made: Item[] = []
    this.change('swap', () => {
      const lines: string[] = []
      for (const item of this.items) {
        const component = visibleComponent(item.ws, componentId)
        if (!component) {
          const elsewhere = this.design.context().screens().find((ws) => visibleComponent(ws, componentId))
          fail(elsewhere ? `${componentId} is declared on ${elsewhere.name} only, which ${item.ws.name} can't see: $.promote('${componentId}') first` : `no component ${componentId}`)
        }
        const before = this.where(item)
        const { instance, lost } = swapOnto(item.ws, item.el, component)
        if (lost.length) this.design.warn(`${before}: no prop for ${lost.slice(0, 4).join(', ')}${lost.length > 4 ? ', …' : ''}; those differences are gone`)
        made.push({ el: instance, ws: item.ws })
        lines.push(before)
      }
      return `swapped ${lines.join(', ')} onto ${componentId}`
    })
    return this.derive(made)
  }

  // ── Components ──

  /** A component's props; with values, sets props on instances by name (unknown names fail with the real ones). */
  props(): PropInfo[]
  props(values: Record<string, AttrValue>): Collection
  props(values?: Record<string, AttrValue>): PropInfo[] | Collection {
    if (values === undefined) return this.items.length ? propsOf(this.items[0].el) : []
    for (const { el, ws } of this.items) {
      if (el.tagName !== 'instance') fail(`.props() sets an instance's props; ${this.where({ el, ws })} is <${el.tagName}> (use .set())`)
      const component = declaredComponent(ws, el.getAttribute('component') ?? '') ?? fail(`${this.where({ el, ws })}: component ${el.getAttribute('component')} isn't declared where this screen can see it`)
      const names = propsOf(component).map((prop) => prop.name)
      for (const key of Object.keys(values)) if (!names.includes(key)) fail(`${el.getAttribute('component')} has no prop "${key}"; it has: ${names.join(', ') || 'none'}`)
    }
    return this.set(values)
  }

  /** Adds a prop to this component, on the layers `target` selects inside it (default: a text's words, an image's source). */
  addProp(name: string, target: Selector, options: { type?: PropType; bind?: string } = {}): Collection {
    this.change('addProp', () => {
      const [{ el, ws }] = this.items
      const owner = propOwner(el)
      const inside = typeof target === 'string' ? this.derive([{ el: owner, ws }]).find(target) : select(this.design, this.home, target, undefined, false)
      const targets = inside.toArray().filter((node) => owner.contains(node))
      if (!targets.length) fail(`nothing inside ${owner.getAttribute('id')} matches ${typeof target === 'string' ? target : 'that selection'}`)
      return addProp(this.design.context(), el, name, targets, options)
    })
    return this
  }

  renameProp(from: string, to: string): Collection {
    this.change('renameProp', () => renameProp(this.design.context(), this.items[0].el, from, to))
    return this
  }

  removeProp(name: string): Collection {
    this.change('removeProp', () => removeProp(this.design.context(), this.items[0].el, name))
    return this
  }

  /**
   * Makes this component a set with a variant per combination of options; looks
   * apply to the variants with that option: `{ 'state=disabled': { fill: '$grey' } }`.
   */
  variants(axes: Record<string, Array<string | number>>, looks: VariantLooks = {}): Collection {
    this.change('variants', () => makeVariants(this.design.context(), this.items[0].el, Object.fromEntries(Object.entries(axes).map(([axis, list]) => [axis, list.map(String)])), looks))
    return this
  }

  /** Switches instances to the variant with these options: `.variant({ state: 'disabled' })`. */
  variant(values: Record<string, string | number>): Collection {
    this.change('variant', () => {
      const lines = this.items.map((item) => {
        if (item.el.tagName !== 'instance') fail(`.variant() is for instances; ${this.where(item)} is <${item.el.tagName}>`)
        return `${this.where(item)} → ${switchVariant(item.ws, item.el, Object.fromEntries(Object.entries(values).map(([axis, value]) => [axis, String(value)])))}`
      })
      return `variant ${lines.join(', ')}`
    })
    return this
  }

  // ── Helpers ──

  /** Runs a change on every layer: read-only and removed layers fail first; a failure drops all pending changes. */
  private change(what: string, run: () => string | null): void {
    // A change that would touch nothing fails: otherwise a script reports work that never happened.
    if (!this.items.length) {
      this.design.change(() => fail(`nothing changed: .${what}() on ${this.origin.label}, which matched nothing${whereSearched(this.origin)}${whatsThere(this.origin)}`))
    }
    this.design.change(() => {
      for (const item of this.items) {
        if (item.el.ownerDocument !== item.ws.doc) {
          fail(`.${what}() on a selection made before $.reset(); select again`)
        }
        if (!item.ws.doc.contains(item.el)) fail(`.${what}() on a layer that was removed`)
        // Component bodies are edited like layers; tokens and styles change through $.token and $.rename.
        if (isDeclaration(item.el) && !item.el.closest('component, component-set')) fail(`.${what}() on a declaration: change tokens with $.token, and rename with $.rename`)
      }
      const line = run()
      for (const { ws } of this.items) this.design.touch(ws)
      if (line) this.design.note(line)
    })
  }

  private insert(what: string, content: string | Selector, place: (el: Element) => [Element, number]): Collection {
    this.change(what, () => {
      const lines: string[] = []
      if (typeof content === 'string' && content.trim().startsWith('<')) {
        for (const { el, ws } of this.items) {
          const [parent, index] = place(el)
          if (!isContainer(parent) && parent.tagName !== 'slot') fail(`${handleOf(parent)} is <${parent.tagName}>, which can't hold layers`)
          lines.push(`inserted → ${insertAt(parent, index, checkPlaced(ws, parseFragment(ws.doc, content))).map((path) => path.join('.')).join(', ')}`)
        }
        return lines.join('; ')
      }
      // A selection moves: to one place only.
      const moving = content instanceof Collection ? content : select(this.design, this.home, content as Selector, undefined, false)
      if (this.items.length !== 1) fail(`.${what}() moves layers to one place; select one target (${this.items.length} selected)`)
      const [parent, start] = place(this.items[0].el)
      const ws = this.items[0].ws
      let index = start
      for (const item of moving.items) {
        if (item.ws !== ws) fail(`can't move ${moving.where(item)} to another screen; copy it with markup`)
        // The index is counted as it is before the move: a layer already above it shifts it down.
        const from = pathOf(item.el)
        const before = item.el.parentElement === parent && Array.from(parent.children).indexOf(item.el) < index
        const moved = moveTo(ws.doc, from, pathOf(parent), index)
        if (!moved) fail(`can't move ${moving.where(item)} into ${handleOf(parent)} (not a container, or inside the layer itself)`)
        lines.push(`moved ${from.join('.')} → ${moved.join('.')}`)
        index = before ? index : index + 1
        this.design.touch(item.ws)
      }
      return lines.join('; ')
    })
    return this
  }

  private target(target: Selector, what: string): Collection {
    const found = target instanceof Collection ? target : select(this.design, this.home, target, undefined, false)
    if (found.count() !== 1) fail(`.${what}() needs one target; it matched ${found.count()}`)
    return found
  }

  /** "2.1, 2.2", or "1 layer: 2.1" style places for the log. */
  private places(): string {
    if (!this.items.length) return 'nothing'
    const list = this.items.map((item) => this.where(item))
    return list.length > 6 ? `${list.length} layers: ${list.slice(0, 6).join(', ')}, …` : list.join(', ')
  }

  /** @internal A layer's handle, with its screen when it isn't this `$`'s. */
  where({ el, ws }: Item): string {
    return ws === this.home ? handleOf(el) : `${ws.name} ${handleOf(el)}`
  }

  /** @internal */
  get list(): Item[] {
    return this.items
  }
}

function isDeclarationBlock(el: Element): boolean {
  return el.parentElement?.tagName === 'gui' && layoutRoot(el.ownerDocument) !== el
}

function textProp(ws: Workspace, instance: Element): string | null {
  const id = instance.getAttribute('component') ?? ''
  for (const doc of [ws.doc, ws.library?.doc]) {
    if (!doc) continue
    for (const block of declarationBlocks(doc, 'components')) {
      for (const el of Array.from(block.getElementsByTagName('*'))) {
        if (el.getAttribute('id') !== id) continue
        const prop = Array.from(el.getElementsByTagName('prop')).find((one) => (one.getAttribute('type') ?? 'string') === 'string')
        if (prop) return prop.getAttribute('name')
      }
    }
  }
  return null
}

/** How a selection was made. */
interface Origin {
  label: string
  searched: Workspace[]
  selector?: Selector
  filters?: Filters
}

function whereSearched(origin: Origin): string {
  if (!origin.searched.length) return ''
  return origin.searched.length === 1 ? ` on ${origin.searched[0].name}` : ` on ${origin.searched.length} screens`
}

/** What the searched screens do have, for the filter that came up empty: names, roles, components, texts. */
function whatsThere(origin: Origin): string {
  const kind = typeof origin.selector === 'string' && /^[a-z][a-z-]*$/.test(origin.selector) && origin.selector !== 'any' ? origin.selector : null
  const layers = origin.searched.flatMap((ws) => screenLayers(ws))
  const ofKind = kind ? layers.filter((el) => el.tagName === kind) : layers
  const list = (title: string, values: Array<string | null>) => {
    const unique = [...new Set(values.filter((value): value is string => Boolean(value)))]
    if (!unique.length) return `\n  no ${title} here`
    return `\n  ${title} here: ${unique.slice(0, 12).join(', ')}${unique.length > 12 ? `, … (${unique.length})` : ''}`
  }
  if (kind && !ofKind.length) return `${list('kinds', layers.map((el) => el.tagName))}`
  const filters = origin.filters ?? {}
  if (filters.name !== undefined) return list(kind ? `${kind} names` : 'names', ofKind.map((el) => el.getAttribute('name')))
  if (filters.role !== undefined) return list('roles', layers.map((el) => el.getAttribute('role')))
  if (filters.of !== undefined) return list('components', layers.filter((el) => el.tagName === 'instance').map((el) => el.getAttribute('component')))
  if (filters.text !== undefined) return list('texts', ofKind.map(ownText).map((text) => (text && text.length > 30 ? `${text.slice(0, 29)}…` : text)))
  return ''
}

/** Edit distance, for "did you mean". */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const next = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = next
    }
  }
  return row[b.length]
}

/** Prop names an instance's component declares. */
function propNames(ws: Workspace, instance: Element): string[] {
  const id = instance.getAttribute('component') ?? ''
  for (const doc of [ws.doc, ws.library?.doc]) {
    if (!doc) continue
    for (const block of declarationBlocks(doc, 'components')) {
      for (const el of Array.from(block.getElementsByTagName('*'))) {
        if (el.getAttribute('id') !== id) continue
        const holder = el.tagName === 'variant' && el.parentElement ? el.parentElement : el
        return Array.from(holder.getElementsByTagName('prop')).map((prop) => prop.getAttribute('name') ?? '').filter(Boolean)
      }
    }
  }
  return []
}

const ANY_TAG_ATTRIBUTE = new Set(Object.values(TAG_ATTRIBUTES).flat())
const ALWAYS_ALLOWED = new Set(['name', 'role', 'slot', 'description', 'x', 'y', 'id', 'w', 'h'])

/**
 * Whether a tag takes an attribute. A near miss of a real one (`lable`,
 * `radiuss`) fails with the real names; anything else unknown is a warning,
 * since the format may have grown past this kit.
 */
function checkAttribute(design: Design, el: Element, ws: Workspace, key: string): void {
  const own = TAG_ATTRIBUTES[el.tagName]
  if (!own) return
  const props = el.tagName === 'instance' ? propNames(ws, el) : []
  const known = new Set([...own, ...(TAKES_SHARED.has(el.tagName) ? SHARED_ATTRIBUTES : []), ...ALWAYS_ALLOWED, ...props])
  if (known.has(key) || key.startsWith('data-')) return
  const near = [...known].filter((name) => distance(name, key) <= (name.length <= 4 ? 1 : 2))
  const what = el.tagName === 'instance' ? `<instance> of ${el.getAttribute('component')}` : `<${el.tagName}>`
  if (near.length) {
    const has = props.length ? `; its props: ${props.join(', ')}` : ''
    fail(`no attribute "${key}" on ${what}: did you mean ${near.slice(0, 3).join(' or ')}?${has}`)
  }
  // A real attribute of some tag (fill, radius on an instance) is lint's to judge.
  if (ANY_TAG_ATTRIBUTE.has(key)) return
  if (el.tagName === 'instance') {
    fail(`no prop "${key}" on ${what}${props.length ? `; it has: ${props.join(', ')}` : ' (its component declares no props)'}`)
  }
  design.warn(`"${key}" isn't an attribute of ${what} in this kit's spec; set anyway`)
}

// ── Selecting ──

function select(design: Design, home: Workspace, selector: Selector | undefined, filters: Filters | undefined, warnEmpty = true): Collection {
  const checked = checkFilters(filters)
  let items: Item[]
  let searched: Workspace[] = [home]
  if (selector instanceof Collection) {
    items = selector.list.filter(({ el, ws }) => passes(el, ws, checked))
  } else if (selector !== undefined && typeof selector !== 'string') {
    const elements = Array.isArray(selector) ? selector : [selector]
    items = elements.map((el) => ({ el, ws: design.owner(el) })).filter(({ el, ws }) => passes(el, ws, checked))
  } else {
    if (checked.within !== undefined && checked.screen !== undefined && checked.within !== checked.screen) fail('give within or screen, not both (they mean the same)')
    const where = checked.within ?? checked.screen
    // Inside one layer: `within: '2.1'`.
    if (where !== undefined && /^\d+(\.\d+)*$/.test(where)) {
      if (design.touched.has(home.name)) fail(`within ${where}: handles go stale after a change; select the layer by name instead`)
      const scope = resolve(home, where)
      items = layersIn(scope).filter((el) => is(el, home, selector as string | undefined, checked)).map((el) => ({ el, ws: home }))
      const collection = new Collection(design, home, items, null, { label: label(selector, filters), searched: [home], selector, filters: checked })
      if (warnEmpty && !items.length) design.warn(`${label(selector, filters)} matched nothing`)
      return collection
    }
    const screens = where === 'all' ? design.names.map((name) => design.screen(name)) : [where ? design.screen(design.find(where)) : home]
    searched = screens
    items = []
    for (const ws of screens) {
      if (selector !== undefined && /^\d+(\.\d+)*$/.test(selector)) {
        // Handles are positions: right only until something changes on the screen.
        if (design.touched.has(ws.name)) fail(`handle ${selector}: handles go stale after a change; select by name, text or component, or keep the selection in a variable`)
        const el = resolve(ws, selector)
        if (isLayer(el) && !isDeclaration(el) && passes(el, ws, checked)) items.push({ el, ws })
        continue
      }
      if (selector === 'component' || selector === 'component-set') {
        // Component bodies: the screen's, then the library's.
        const library = design.libraryWorkspace()
        for (const [doc, owner] of [[ws.doc, ws], [library?.doc, library]] as const) {
          if (!doc || !owner) continue
          for (const block of declarationBlocks(doc, 'components')) {
            for (const el of Array.from(block.children)) if (el.tagName === selector && passes(el, owner, checked)) items.push({ el, ws: owner })
          }
        }
        continue
      }
      // Text with no kind (or 'any') means the text layers, not every container they sit in.
      const wordsOnly = checked.text !== undefined && (selector === undefined || selector === 'any')
      for (const el of screenLayers(ws)) if ((!wordsOnly || ownText(el) !== null) && is(el, ws, selector, checked)) items.push({ el, ws })
    }
  }
  // The library's components show up once, whichever screens were searched.
  const seen = new Set<Element>()
  items = items.filter(({ el }) => (seen.has(el) ? false : (seen.add(el), true)))
  const collection = new Collection(design, home, items, null, { label: label(selector, filters), searched, selector, filters: checked })
  if (warnEmpty && !items.length) design.warn(`${label(selector, filters)} matched nothing`)
  return collection
}

// ── `$` ──

function dollar(design: Design, home: Workspace): Query {
  const $ = ((selector?: Selector, filters?: Filters) => select(design, home, selector, filters)) as Query
  const text = (lines: string[]) => lines.join('\n')
  const designWide = (what: string, run: () => string): Query => {
    design.change(() => {
      const line = run()
      design.touch(home)
      design.note(line)
    })
    return $
  }
  Object.defineProperty($, 'name', { value: home.name })
  Object.assign($, {
    screen: (name: string) => dollar(design, design.screen(design.find(name))),
    screens: () => text(screensCommand(home)),
    outline: (options: { depth?: number } = {}) => text(outlineCommand(home, undefined, { depth: options.depth })),
    map: (options: { design?: boolean } = {}) => text(options.design ? designMap(home) : mapCommand(home)),
    context: (request: string, options: { target?: string; allScreens?: boolean } = {}) => text(contextCommand(home, request, options)),
    // Design-wide: every screen and the library.
    tokens: (filter?: string, options: { type?: string } = {}) => text(tokensAcross(home, filter, { type: options.type })),
    styles: (filter?: string) => text(stylesCommand(home, filter)),
    components: (filter?: string) => text(componentsAcross(home, filter)),
    refs: (name: string) => text(refsAcross(home, name)),
    hardcoded: () => text(hardcodedCommand(home)),
    audit: (options: AuditOptions = {}) => audit(home, options),
    similar: (options: SimilarOptions = {}) => similar(home, options),
    values: (options: { only?: ValuesPart[] } = {}) => values(home, options),
    landmarks: () => landmarks(home),
    flows: () => flows(home),
    resolve: (needs: string[] | string) => resolveNeeds(home, Array.isArray(needs) ? needs : needs.split(',')),
    token: (name: string, value: string | number | Record<string, string>) => designWide('token', () => {
      if (value !== null && typeof value === 'object') return runOp(home, { op: 'token', name, modes: value })
      return runOp(home, { op: 'token', name, value: String(value) })
    }),
    rename: (from: string, to: string) => {
      design.change(() => {
        // Wherever it's declared: this screen first, then the others.
        const order = [home.name, ...design.names.filter((name) => name !== home.name)]
        let first: unknown = null
        let renamed = false
        for (const name of order) {
          const ws = design.screen(name)
          try {
            design.note(runOp(ws, { op: 'rename', from, to }))
            design.touch(ws)
            renamed = true
          } catch (error) {
            first ??= error
          }
        }
        if (!renamed) throw first
      })
      return $
    },
    tokenize: (value: string, name: string) => designWide('tokenize', () => runOp(home, { op: 'tokenize', from: value, to: name })),
    component: (id: string) => {
      // This screen's declarations first, then the other screens', then the library's.
      const places = [home, ...design.names.map((name) => design.screen(name)).filter((ws) => ws !== home), design.libraryWorkspace()].filter((ws): ws is Workspace => ws !== null)
      for (const ws of places) {
        const found = Array.from(ws.doc.querySelectorAll('component, component-set, variant')).find((el) => (el.getAttribute('id') === id || el.getAttribute('name') === id) && isDeclaration(el))
        if (found) return select(design, home, found, undefined, false)
      }
      const known = places.flatMap((ws) => Array.from(ws.doc.querySelectorAll('component, component-set')).filter(isDeclaration).map((el) => el.getAttribute('id') ?? ''))
      fail(`no component ${id}; components: ${[...new Set(known)].join(', ') || 'none'}`)
    },
    addIcons: (icons: IconSource[], options: { color?: string; size?: number } = {}) => {
      design.change(() => design.note(addIcons(design.context(), icons, options)))
      return $
    },
    promote: (name: string) => {
      design.change(() => design.note(promote(design.context(), name)))
      return $
    },
    autoTokenize: (options: { near?: number } = {}) => {
      design.change(() => {
        const { lines, changed } = autoTokenize(design.context(), options)
        if (!changed) design.warn(lines.join('; '))
        else design.note(lines.join('; '))
      })
      return $
    },
    check: () => design.issues(),
    diff: () => {
      const { then, now } = design.snapshots()
      return Object.keys(now.screens).length || now.library !== undefined ? describeSnapshots(then, now) : []
    },
    log: () => [...design.lines],
    warnings: () => [...design.warned],
    save: (options: { force?: boolean } = {}) => design.save(Boolean(options.force)),
    reset: () => {
      design.reset()
      return $
    },
  })
  return $
}

/**
 * Opens a design to query and change: a package, one screen's markup, or a
 * host's own storage. Nothing is written until `$.save()`, and the input is
 * never changed: `save` returns the result.
 */
export function query(input: QueryInput, options: QueryOptions = {}): Query {
  if (options.dom) configure({ dom: options.dom })
  const design = new Design(input)
  const start = options.screen ? design.find(options.screen) : design.names[0]
  return dollar(design, design.screen(start))
}
