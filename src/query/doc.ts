// The design a query or an edit works on, and what every one of them shares:
// parsing, handles for nodes, one-line descriptions, compact markup, and the
// lint check an edit passes before it may be written. Storage is the host's:
// the CLI reads folders and zipped packages, an app holds documents in memory.
// Moved here from the CLI's gx (cli/src/gx/doc.ts) so the CLI, Popover and any
// other host run the same code.
import { lintMarkup, type LintIssue } from '../lint/index'
import { elementAt, pathOf } from '../edit/layers'

export const BOOLEAN_ATTRS = ['clip', 'mask', 'mask-invert', 'wrap', 'abs', 'truncate', 'reverse-z', 'template']
const BARE_BOOL = new RegExp(`(\\s)(${BOOLEAN_ATTRS.join('|')})(?=\\s|/|>)`, 'g')
export const LAYOUT_TAGS = new Set(['frame', 'col', 'row', 'grid', 'stack'])
export const DECLARATION_TAGS = new Set(['mode', 'modes', 'tokens', 'styles', 'fonts', 'components', 'library'])
/** Attribute values longer than this are shortened when shown. */
const LONG_VALUE = 120
export const ELIDED = /‹\d+ chars›/

// ── Host setup ──

interface Dom {
  DOMParser: typeof globalThis.DOMParser
  XMLSerializer: typeof globalThis.XMLSerializer
}

let dom: Dom | null = null
let command = 'gui'

/**
 * The host's DOM and the command name hints are written with. Queries use CSS
 * selectors, so the DOM must have them (a browser's, happy-dom's; not xmldom).
 * Without a DOM given, the platform's own is used. Hints say `gui …` unless
 * `command` is set (Popover's agent runs the same commands as `gx`).
 */
export function configure(options: { dom?: Dom; command?: string }): void {
  if (options.dom) dom = options.dom
  if (options.command) command = options.command
}

/** The command name hints are written with: `gui` by default. */
export function cmd(): string {
  return command
}

function theDom(): Dom {
  if (dom) return dom
  const native = globalThis as Partial<Dom>
  if (native.DOMParser && native.XMLSerializer) return native as Dom
  throw new Error('@dotgui/kit/query needs a DOM with CSS selectors: call configure({ dom }) with a browser or happy-dom DOMParser and XMLSerializer')
}

// ── Errors ──

/** A one-line answer for the agent or the user (a bad handle, an edit lint refused). */
export class DesignError extends Error {}

export function fail(message: string): never {
  throw new DesignError(message)
}

// ── Markup ──

export function parse(markup: string): Document | null {
  const sanitized = markup.replace(BARE_BOOL, '$1$2="true"').replace(/&(?!amp;|lt;|gt;|quot;|apos;|#)/g, '&amp;')
  const doc = new (theDom().DOMParser)().parseFromString(sanitized, 'application/xml')
  if (doc.querySelector('parsererror') || doc.documentElement?.tagName !== 'gui') return null
  return doc
}

/** Markup for a node; booleans go back to the bare form (`clip`) unless `bareBooleans` is false. */
export function serialize(node: Node, bareBooleans = true): string {
  let xml = new (theDom().XMLSerializer)().serializeToString(node)
  if (bareBooleans) for (const name of BOOLEAN_ATTRS) xml = xml.replace(new RegExp(`\\s${name}="true"`, 'g'), ` ${name}`)
  return xml
}

/** Layers parsed from a markup fragment, ready to go into `doc`. */
export function parseFragment(doc: Document, markup: string): Element[] {
  if (ELIDED.test(markup)) fail(`markup has a shortened value (‹N chars›) from \`${command} show\`; set attributes with \`${command} set\`, or read the node with \`${command} show --full\``)
  const wrapper = parse(`<gui version="0.4.4">${markup}</gui>`)
  if (!wrapper) fail('markup is not well-formed XML')
  const elements = Array.from(wrapper.documentElement.children)
  if (!elements.length) fail('no elements in the markup')
  return elements.map((el) => doc.importNode(el, true) as Element)
}

/** The whole document as compact markup, one element per line (what `diff --raw` compares). */
export function prettyDocument(markup: string): string {
  const doc = parse(markup)
  return doc ? compactMarkup(doc.documentElement, { full: true }) : markup
}

// ── The design ──

/** Where a design's screens come from: the host's storage (a folder, a zipped .gui, an app's memory). */
export interface DesignSource {
  /** Every screen but the library, by the name `open` takes. */
  screens(): string[]
  markupOf(name: string): string
  /** The screen by name; `other` when it isn't the one opened by default. */
  open(name: string, other: boolean): Workspace
}

/** One screen of a design, parsed, with its library. Queries read it; edits change `doc` in place. */
export interface Workspace {
  store: DesignSource
  /** The screen's name in its design (a file name like design.guix). */
  name: string
  /** The markup as last read or written; `doc` is it parsed, plus any edits not yet saved. */
  markup: string
  doc: Document
  library: { markup: string; doc: Document } | null
  /** A token op changed the library; it is written with the screen. */
  libraryChanged?: boolean
  /** Opened as another screen than the design's default one (`--screen`). */
  otherScreen?: boolean
}

/** A screen's parts, parsed; fails with a one-line reason when the markup isn't dotgui. */
export function openWorkspace(store: DesignSource, name: string, markup: string, library?: string, otherScreen = false): Workspace {
  const doc = parse(markup)
  if (!doc) fail(`${name} doesn't parse as dotgui markup; fix it with ${command} lint`)
  let parsedLibrary: Workspace['library'] = null
  if (library !== undefined) {
    const libraryDoc = parse(library)
    if (libraryDoc) parsedLibrary = { markup: library, doc: libraryDoc }
  }
  return { store, name, markup, doc, library: parsedLibrary, otherScreen }
}

function baseName(name: string): string {
  return name.split(/[\\/]/).pop() ?? name
}

/** The design's screens other than this one. */
export function otherScreens(ws: Workspace): string[] {
  return ws.store.screens().filter((name) => name !== ws.name && name !== baseName(ws.name))
}

/** Another screen of the design, opened to look at or edit. */
export function openScreen(ws: Workspace, name: string): Workspace {
  return ws.store.open(name, true)
}

export function screenName(markup: string): string {
  return markup.match(/<gui\b[^>]*\bname="([^"]*)"/)?.[1] ?? ''
}

/** A screen by file name, or by part of its file or screen name ("cart"). `current` is left out of the search. */
export function findScreen(store: DesignSource, current: string | null, query: string): string {
  const wanted = query.toLowerCase().replace(/^screens\//, '')
  // Any screen by its exact file name, the open one included.
  const exact = store.screens().find((file) => file.toLowerCase() === wanted || file.toLowerCase() === `${wanted}.guix`)
  if (exact) return exact
  const files = store.screens().filter((name) => name !== current)
  const matches = files.filter((file) => file.toLowerCase().includes(wanted) || screenName(store.markupOf(file)).toLowerCase().includes(wanted))
  if (matches.length === 1) return matches[0]
  if (!files.length) fail('no other screens in this design')
  fail(matches.length ? `"${query}" matches ${matches.join(', ')}; pick one` : `no other screen matches "${query}"; ${command} screens lists them`)
}

// ── Handles ──
// A node's handle is its layer path from <gui>, dot-separated ("4.0.2"), the
// same path an editor's layers use. Library nodes read as "lib:4.0.2".

export function handleOf(el: Element, library = false): string {
  return `${library ? 'lib:' : ''}${pathOf(el).join('.')}`
}

export function resolve(ws: Workspace, handle: string): Element {
  if (handle.startsWith('#')) {
    const el = ws.doc.querySelector(`[id="${handle.slice(1)}"]`)
    if (!el) fail(`no node with id ${handle.slice(1)}`)
    return el
  }
  if (handle.startsWith('lib:')) fail(`${handle} is in library.guix, which is read-only`)
  if (!/^\d+(\.\d+)*$/.test(handle)) fail(`not a handle: ${handle} (handles look like 4.0.2; find them with ${command} outline or ${command} find)`)
  const el = elementAt(ws.doc, handle.split('.').map(Number))
  if (!el) fail(`no node at ${handle}; handles shift after inserts, moves and deletes, so look again with ${command} outline`)
  return el
}

/** The screen's one root node: a layout, or e.g. an instance of a whole-screen component. */
export function layoutRoot(doc: Document): Element | null {
  return Array.from(doc.documentElement.children).find((child) => !DECLARATION_TAGS.has(child.tagName)) ?? null
}

/** The blocks that declare things, at the top level or inside a <library> wrapper. */
export function declarationBlocks(doc: Document, tag: string): Element[] {
  return Array.from(doc.documentElement.querySelectorAll(`:scope > ${tag}, :scope > library > ${tag}`))
}

export function isDeclaration(el: Element): boolean {
  for (let node: Element | null = el; node && node.parentElement; node = node.parentElement) {
    if (DECLARATION_TAGS.has(node.tagName) && node.parentElement.tagName === 'gui') return true
  }
  return false
}

// ── Describing nodes ──

export function short(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/** An instance's attributes that aren't its props, left out of its one-line description. */
const INSTANCE_NOISE = new Set([
  'component', 'name', 'id', 'w', 'h', 'x', 'y', 'source', 'source-id', 'radius', 'fill', 'border',
  'opacity', 'p', 'pt', 'pr', 'pb', 'pl', 'gap', 'align', 'role', 'slot', 'abs', 'clip',
])

/** One line for a node: `row "Header" 390×56 role=toolbar`. */
export function describe(el: Element): string {
  const parts: string[] = [el.tagName]
  const component = el.getAttribute('component')
  if (component) parts.push(component)
  const label = el.getAttribute('name') ?? (el.tagName === 'text' ? el.getAttribute('value') : null)
  if (label) parts.push(`"${short(label, 40)}"`)
  const value = el.getAttribute('value')
  if (el.tagName === 'text' && el.getAttribute('name') && value && value !== el.getAttribute('name')) parts.push(`= "${short(value, 40)}"`)
  if (el.tagName === 'instance') {
    const props = Array.from(el.attributes)
      .filter((attr) => !INSTANCE_NOISE.has(attr.name))
      .slice(0, 3)
      .map((attr) => `${attr.name}="${short(attr.value, 24)}"`)
    parts.push(...props)
  }
  const w = el.getAttribute('w')
  const h = el.getAttribute('h')
  if (w || h) parts.push(`${w ?? '·'}×${h ?? '·'}`)
  for (const attr of ['role', 'slot', 'id']) {
    const value = el.getAttribute(attr)
    if (value) parts.push(`${attr}=${value}`)
  }
  return parts.join(' ')
}

function attrText(el: Element, full: boolean): string {
  return Array.from(el.attributes).map((attr) => {
    let value = attr.value
    if (!full && value.length > LONG_VALUE) value = `‹${value.length} chars›`
    if (attr.value === 'true' && BOOLEAN_ATTRS.includes(attr.name)) return ` ${attr.name}`
    return ` ${attr.name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`
  }).join('')
}

/**
 * The node as indented markup, one element per line. Below `depth` levels the
 * children collapse to a comment naming how to see them; long values shorten.
 */
export function compactMarkup(el: Element, options: { depth?: number; full?: boolean; library?: boolean } = {}): string {
  const depth = options.depth ?? Infinity
  const lines: string[] = []
  const walk = (node: Element, level: number) => {
    const indent = '  '.repeat(level)
    const open = `<${node.tagName}${attrText(node, Boolean(options.full))}`
    const children = Array.from(node.children)
    const text = children.length ? '' : (node.textContent ?? '').trim()
    if (!children.length && !text) {
      lines.push(`${indent}${open} />`)
    } else if (text) {
      lines.push(`${indent}${open}>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${node.tagName}>`)
    } else if (level >= depth) {
      lines.push(`${indent}${open}><!-- ${children.length} inside: ${command} show ${handleOf(node, options.library)} --></${node.tagName}>`)
    } else {
      lines.push(`${indent}${open}>`)
      for (const child of children) walk(child, level + 1)
      lines.push(`${indent}</${node.tagName}>`)
    }
  }
  walk(el, 0)
  return lines.join('\n')
}

// ── The lint check before a write ──

function issueKey(issue: LintIssue): string {
  return `${issue.level}|${issue.message}`
}

export function lint(ws: Workspace, markup: string) {
  return lintMarkup(markup, { library: ws.library?.markup })
}

/** Issues in `now` that `was` didn't already have (counting repeats). */
export function addedIssues(was: LintIssue[], now: LintIssue[]): LintIssue[] {
  const before = new Map<string, number>()
  for (const issue of was) before.set(issueKey(issue), (before.get(issueKey(issue)) ?? 0) + 1)
  const added: LintIssue[] = []
  for (const issue of now) {
    const left = before.get(issueKey(issue)) ?? 0
    if (left > 0) before.set(issueKey(issue), left - 1)
    else added.push(issue)
  }
  return added
}

/** Lint errors in `next` that the file didn't already have (against `nextLibrary` when the library changed too). */
export function newErrors(ws: Workspace, next: string, nextLibrary?: string): LintIssue[] {
  return addedIssues(lint(ws, ws.markup).errors, lintMarkup(next, { library: nextLibrary ?? ws.library?.markup }).errors)
}

/**
 * The document serialized in the style of the markup it was read from (`<x />`,
 * bare or ="true" booleans, a final newline), so only real changes show up as
 * changes.
 */
export function inStyleOf(markup: string, doc: Document): string {
  BARE_BOOL.lastIndex = 0
  let next = serialize(doc, BARE_BOOL.test(markup))
  if (markup.includes(' />') && !markup.includes('"/>')) next = next.replace(/(\S)\/>/g, '$1 />')
  if (markup.endsWith('\n') && !next.endsWith('\n')) next += '\n'
  return next
}

/** What to write after an edit: the screen's new markup, and the library's when a token op changed it. */
export interface Pending {
  next: string
  nextLibrary?: string
}

/**
 * The edited screen (and library) ready to write, or null when nothing changed.
 * Fails, writing nothing, when the edit adds lint errors (unless `force`): the
 * errors are the answer. The host writes `Pending` to its storage.
 */
export function pendingSave(ws: Workspace, options: { force?: boolean } = {}): Pending | null {
  const next = inStyleOf(ws.markup, ws.doc)
  const library = ws.library && ws.libraryChanged ? ws.library : null
  const nextLibrary = library ? inStyleOf(library.markup, library.doc) : undefined
  const libraryChanged = library !== null && nextLibrary !== library.markup
  if (next === ws.markup && !libraryChanged) return null
  if (!options.force) {
    // The library is checked on its own, and the screen against it.
    const errors = [
      ...(libraryChanged ? addedIssues(lintMarkup(library.markup).errors, lintMarkup(nextLibrary!).errors) : []),
      ...newErrors(ws, next, libraryChanged ? nextLibrary : undefined),
    ]
    if (errors.length) {
      const list = errors.slice(0, 6).map((issue) => `  ${issue.where ? `${issue.where}: ` : ''}${issue.message}`).join('\n')
      fail(`not written: the edit adds ${errors.length} lint error${errors.length === 1 ? '' : 's'}\n${list}${errors.length > 6 ? `\n  +${errors.length - 6} more` : ''}`)
    }
  }
  return { next, nextLibrary: libraryChanged ? nextLibrary : undefined }
}
