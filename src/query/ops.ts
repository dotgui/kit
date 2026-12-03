// Ops that change a screen. Each is an op on the parsed design (`ws.doc`); a
// host runs one, or a list with `runOps`, then writes once with `pendingSave`
// (@dotgui/kit/query), which lint-checks the result. Answers are one line per
// op: what changed and the handles of anything new. Moved here from the CLI's
// gx (cli/src/gx/edit.ts).
import { duplicateAt, isContainer, moveTo, pathOf, removeAt, unwrapAt, wrapAt, insertAt, type WrapTag } from '../edit/layers'
import { addToken, declareModes, renameToken, setTokenValue, TOKEN_NAME } from '../edit/tokens'
import { renamePaintStyle, renameTextStyle } from '../edit/styles'
import { cmd, declarationBlocks, fail, handleOf, isDeclaration, layoutRoot, parseFragment, resolve, type Workspace } from './doc'
import { allTokens } from './read'
import { screensOf } from './design'
import { componentize } from './componentize'
import { checkPlaced } from './components'

export type Op =
  | { op: 'set'; target: string; attrs: Record<string, string | null> }
  | { op: 'text'; target: string; value: string }
  | { op: 'replace'; target: string; markup: string }
  | { op: 'insert'; parent?: string; at?: number; after?: string; before?: string; markup: string }
  | { op: 'delete'; targets: string[]; force?: boolean }
  | { op: 'move'; target: string; parent: string; at?: number }
  | { op: 'wrap'; targets: string[]; in?: WrapTag }
  | { op: 'unwrap'; target: string }
  | { op: 'duplicate'; targets: string[] }
  | { op: 'tokenize'; from: string; to: string; within?: string }
  | { op: 'rename'; from: string; to: string }
  | { op: 'token'; name: string; value?: string; type?: 'color' | 'number' | 'string'; modes?: Record<string, string> }
  | { op: 'componentize'; target: string; name: string; also?: string[] }

const handles = (elements: Element[]) => elements.map((el) => handleOf(el)).join(', ')

/** Handles ("4.0.1", "4.0.1,4.0.3", "#id") or a CSS selector over the screen. */
export function targets(ws: Workspace, target: string): Element[] {
  if (/^(\d|#[a-z][a-z0-9-]*(,|$))/.test(target)) return target.split(',').map((handle) => resolve(ws, handle.trim()))
  let found: Element[]
  try {
    found = Array.from(ws.doc.documentElement.querySelectorAll(target))
  } catch {
    fail(`not a handle or a valid selector: ${target}`)
  }
  if (!found.length) fail(`nothing matches ${target}`)
  return found
}

function one(ws: Workspace, target: string): Element {
  const found = targets(ws, target)
  if (found.length !== 1) fail(`${target} matches ${found.length} nodes; give one handle`)
  return found[0]
}

function layer(ws: Workspace, target: string): Element {
  const el = one(ws, target)
  if (el === ws.doc.documentElement) fail('that is the <gui> root, not a layer')
  return el
}

function tokenType(value: string): 'color' | 'number' | 'string' {
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value) || /^(rgba?|oklch)\(/i.test(value)) return 'color'
  if (/^-?\d+(\.\d+)?$/.test(value)) return 'number'
  return 'string'
}

function screenDeclares(ws: Workspace, selector: string): Element | null {
  return ws.doc.documentElement.querySelector(selector)
}

const DECLARED_TOKEN = new Set(['color', 'number', 'string'])
const DECLARED_STYLE = new Set(['text-style', 'fill-style', 'effect-style'])

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
}

/** For a token, component or style declaration: how often the design uses it. Null for anything else, or unused. */
function usesOf(ws: Workspace, el: Element): { what: string; name: string; count: number; screens: number } | null {
  if (!isDeclaration(el)) return null
  const block = el.parentElement?.tagName
  let what: string
  let name: string
  let matches: (node: Element) => number
  if (block === 'tokens' && DECLARED_TOKEN.has(el.tagName)) {
    name = el.getAttribute('name') ?? ''
    what = `$${name}`
    const pattern = new RegExp(`\\$${escapeRegExp(name)}(?![A-Za-z0-9_-])`)
    matches = (node) => Array.from(node.attributes).filter((attr) => pattern.test(attr.value)).length
  } else if (block === 'components' && (el.tagName === 'component' || el.tagName === 'component-set')) {
    name = el.getAttribute('id') ?? ''
    what = `component ${name}`
    const ids = new Set([name, ...Array.from(el.children).filter((child) => child.tagName === 'variant').map((variant) => variant.getAttribute('id') ?? '')])
    matches = (node) => (node.tagName === 'instance' && ids.has(node.getAttribute('component') ?? '') ? 1 : 0)
  } else if (block === 'styles' && DECLARED_STYLE.has(el.tagName)) {
    name = el.getAttribute('name') ?? ''
    what = `${el.tagName} "${name}"`
    const tag = el.tagName
    matches = (node) => (node.getAttribute(tag) === name ? 1 : 0)
  } else {
    return null
  }
  let count = 0
  let screens = 0
  for (const screen of screensOf(ws)) {
    const here = Array.from(screen.doc.getElementsByTagName('*'))
      .filter((node) => node !== el && !el.contains(node))
      .reduce((sum, node) => sum + matches(node), 0)
    if (here) screens += 1
    count += here
  }
  return count ? { what, name, count, screens } : null
}

export function runOp(ws: Workspace, op: Op): string {
  const doc = ws.doc
  switch (op.op) {
    case 'set': {
      const found = targets(ws, op.target)
      const entries = Object.entries(op.attrs)
      if (!entries.length) fail('nothing to set: give key=value pairs (key= removes the attribute)')
      for (const el of found) {
        for (const [key, value] of entries) {
          // Text is coloured with fill= since 0.3.10; an old color= would linger beside it.
          const name = el.tagName === 'text' && key === 'color' ? 'fill' : key
          if (value === null || value === '') el.removeAttribute(name)
          else el.setAttribute(name, value)
          if (el.tagName === 'text' && name === 'fill') el.removeAttribute('color')
        }
      }
      const summary = entries.map(([name, value]) => (value === null || value === '' ? `-${name}` : `${name}=${value}`)).join(' ')
      return `set ${summary} on ${found.length === 1 ? handleOf(found[0]) : `${found.length} nodes`}`
    }
    case 'text': {
      const found = targets(ws, op.target)
      for (const el of found) {
        if (el.tagName !== 'text') fail(`${handleOf(el)} is <${el.tagName}>, not <text>${el.tagName === 'instance' ? `; set its text prop with ${cmd()} set (see ${cmd()} inspect for prop names)` : ''}`)
        // Rich text keeps its look in the first segment and drops the rest.
        const segments = Array.from(el.children).filter((child) => child.tagName === 'segment')
        if (segments.length) {
          segments[0].setAttribute('value', op.value)
          for (const extra of segments.slice(1)) extra.remove()
        } else {
          el.setAttribute('value', op.value)
        }
      }
      return `text "${op.value}" on ${found.length === 1 ? handleOf(found[0]) : `${found.length} nodes`}`
    }
    case 'replace': {
      const el = layer(ws, op.target)
      const elements = checkPlaced(ws, parseFragment(doc, op.markup))
      el.replaceWith(...elements)
      return `replaced ${op.target} → ${handles(elements)}`
    }
    case 'insert': {
      const elements = checkPlaced(ws, parseFragment(doc, op.markup))
      let parent: Element
      let index: number
      if (op.after || op.before) {
        const sibling = layer(ws, (op.after ?? op.before)!)
        parent = sibling.parentElement!
        index = Array.from(parent.children).indexOf(sibling) + (op.after ? 1 : 0)
      } else {
        parent = op.parent ? one(ws, op.parent) : (layoutRoot(doc) ?? fail('the screen has no layout to insert into'))
        if (!isContainer(parent) && parent.tagName !== 'slot') fail(`${handleOf(parent)} is <${parent.tagName}>, which can't hold layers`)
        index = op.at ?? parent.children.length
      }
      return `inserted → ${insertAt(parent, index, elements).map((path) => path.join('.')).join(', ')}`
    }
    case 'delete': {
      const found = op.targets.flatMap((target) => targets(ws, target))
      // A token, component or style still in use stays, unless forced: deleting it breaks every use.
      if (!op.force) {
        for (const el of found) {
          const uses = usesOf(ws, el)
          if (uses) fail(`${uses.what} is used ${uses.count} time${uses.count === 1 ? '' : 's'} on ${uses.screens} screen${uses.screens === 1 ? '' : 's'} (${cmd()} refs ${uses.name}); change those first, or --force`)
        }
      }
      const labels = found.map((el) => handleOf(el))
      removeAt(doc, found.map(pathOf))
      return `deleted ${labels.join(', ')} (later siblings' handles shifted)`
    }
    case 'move': {
      const el = layer(ws, op.target)
      const parent = one(ws, op.parent)
      const moved = moveTo(doc, pathOf(el), pathOf(parent), op.at ?? parent.children.length)
      if (!moved) fail(`can't move ${op.target} into ${op.parent} (not a container, or inside the node itself)`)
      return `moved → ${moved.join('.')}`
    }
    case 'wrap': {
      const found = op.targets.flatMap((target) => targets(ws, target))
      const wrapper = wrapAt(doc, found.map(pathOf), op.in ?? 'col')
      if (!wrapper) fail('those nodes need the same parent to be wrapped together')
      return `wrapped in <${op.in ?? 'col'}> ${wrapper.join('.')}`
    }
    case 'unwrap': {
      const el = layer(ws, op.target)
      const children = unwrapAt(doc, pathOf(el))
      if (!children) fail(`can't unwrap ${op.target}`)
      return `unwrapped → ${children.map((path) => path.join('.')).join(', ')}`
    }
    case 'duplicate': {
      const found = op.targets.flatMap((target) => targets(ws, target))
      return `duplicated → ${duplicateAt(doc, found.map(pathOf)).map((path) => path.join('.')).join(', ')}`
    }
    case 'tokenize': {
      const name = op.to.replace(/^\$/, '')
      // A new name means a new token with that value.
      let added = ''
      if (!allTokens(ws).some((token) => token.name === name)) {
        if (!TOKEN_NAME.test(name) || !addToken(doc, tokenType(op.from), name, op.from)) fail(`can't add token $${name}`)
        added = `added $${name} = ${op.from}; `
      }
      const scope = op.within ? one(ws, op.within) : layoutRoot(doc)
      if (!scope) fail('the screen has no layout yet')
      const pattern = new RegExp(`${op.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9a-fA-F])`, 'gi')
      let count = 0
      for (const el of [scope, ...Array.from(scope.getElementsByTagName('*'))]) {
        for (const attr of Array.from(el.attributes)) {
          if (attr.name === 'src' || attr.name === 'd' || !pattern.test(attr.value)) continue
          pattern.lastIndex = 0
          el.setAttribute(attr.name, attr.value.replace(pattern, () => {
            count += 1
            return `$${name}`
          }))
        }
        pattern.lastIndex = 0
      }
      if (!count) fail(`no ${op.from} in ${op.within ?? 'the layout'}`)
      return `${added}${op.from} → $${name} in ${count} place${count === 1 ? '' : 's'}`
    }
    case 'rename': {
      const from = op.from.replace(/^\$/, '')
      const to = op.to.replace(/^\$/, '')
      if (screenDeclares(ws, `tokens > [name="${from}"]`)) {
        if (!renameToken(doc, from, to)) fail(`can't rename $${from} to $${to} (bad name, or $${to} exists)`)
        return `renamed token $${from} → $${to} and its references`
      }
      const component = Array.from(doc.querySelectorAll(`component[id="${from}"], component-set[id="${from}"]`)).find(isDeclaration)
      if (component) {
        if (!/^[a-z][a-z0-9-]*$/.test(to) || doc.querySelector(`[id="${to}"]`)) fail(`can't rename to ${to} (ids are kebab-case and unique)`)
        component.setAttribute('id', to)
        let count = 0
        for (const instance of Array.from(doc.getElementsByTagName('instance'))) {
          if (instance.getAttribute('component') === from) {
            instance.setAttribute('component', to)
            count += 1
          }
        }
        return `renamed component ${from} → ${to} and ${count} instance${count === 1 ? '' : 's'}`
      }
      if (screenDeclares(ws, `styles > text-style[name="${op.from}"]`)) {
        renameTextStyle(doc, op.from, op.to)
        return `renamed text style "${op.from}" → "${op.to}" and its uses`
      }
      for (const tag of ['fill-style', 'effect-style'] as const) {
        if (screenDeclares(ws, `styles > ${tag}[name="${op.from}"]`)) {
          renamePaintStyle(doc, tag, op.from, op.to)
          return `renamed ${tag} "${op.from}" → "${op.to}" and its uses`
        }
      }
      if (ws.library && (allTokens(ws).some((token) => token.library && token.name === from) || ws.library.doc.querySelector(`[id="${from}"], [name="${op.from}"]`))) {
        fail(`${op.from} is declared in library.guix, which is read-only`)
      }
      fail(`nothing named ${op.from} is declared in this screen`)
    }
    case 'token': {
      const name = op.name.replace(/^\$/, '')
      if (!TOKEN_NAME.test(name)) fail(`bad token name: ${name}`)
      const declares = (into: Document) => declarationBlocks(into, 'tokens').some((block) => Array.from(block.children).some((el) => el.getAttribute('name') === name))
      const local = declares(doc)
      // A library token is changed in library.guix, so every screen follows (save writes it).
      const library = !local && ws.library && declares(ws.library.doc) ? ws.library : null
      const into = library?.doc ?? doc
      const modes = Object.entries(op.modes ?? {})
      const firstValue = op.value ?? modes[0]?.[1]
      if (firstValue === undefined) fail('give the token a value, or mode values like theme-dark=#000000')
      let added = false
      if (!local && !library) {
        if (!addToken(doc, op.type ?? tokenType(firstValue), name, op.value ?? firstValue)) fail(`can't add $${name}`)
        added = true
        if (op.value === undefined) {
          const el = doc.querySelector(`tokens > [name="${name}"]`)
          el?.removeAttribute('value')
        }
      } else if (op.value !== undefined) {
        setTokenValue(into, name, op.value)
      }
      const axes = new Map<string, Set<string>>()
      for (const [key, value] of modes) {
        const dash = key.lastIndexOf('-')
        if (dash <= 0) fail(`mode values look like axis-value=…, e.g. theme-dark=#000000 (got ${key})`)
        const axis = key.slice(0, dash)
        if (!axes.has(axis)) axes.set(axis, new Set())
        axes.get(axis)!.add(key.slice(dash + 1))
        setTokenValue(into, name, value, { axis, value: key.slice(dash + 1) })
        into.querySelector(`tokens > [name="${name}"]`)?.removeAttribute('value')
      }
      // Per-mode values need their axis declared beside the tokens.
      const block = into.querySelector(`tokens > [name="${name}"]`)?.parentElement
      if (block) declareModes(into, block, axes)
      if (library) ws.libraryChanged = true
      return `${added ? 'added' : 'updated'} $${name}${library ? ' in library.guix (every screen follows)' : ''}`
    }
    case 'componentize': {
      const model = layer(ws, op.target)
      const copies = (op.also ?? []).flatMap((target) => targets(ws, target))
      return componentize(doc, model, copies, op.name || model.getAttribute('name') || 'Component')
    }
    default:
      fail(`unknown op "${(op as { op: string }).op}"; ops: set, text, replace, insert, delete, duplicate, move, wrap, unwrap, tokenize, rename, token, componentize`)
  }
}

/**
 * An op as written in JSON, with the forms agents reach for read the same way:
 * "target" where "targets" is expected (a string or a list), and the reverse.
 */
export function normalizeOp(raw: Record<string, unknown>): Op {
  const op = { ...raw }
  const list = (value: unknown) => (Array.isArray(value) ? value : typeof value === 'string' ? [value] : undefined)
  if (['delete', 'duplicate', 'wrap'].includes(String(op.op))) op.targets ??= list(op.target)
  else if (op.target === undefined && Array.isArray(op.targets) && op.targets.length === 1) op.target = op.targets[0]
  if (op.op === 'set' && !op.attrs) fail('set needs "attrs": {"key": "value"}')
  if (['delete', 'duplicate', 'wrap'].includes(String(op.op)) && !list(op.targets)?.length) fail(`${op.op} needs "targets": ["3.1", …]`)
  if (['set', 'text', 'replace', 'move', 'unwrap'].includes(String(op.op)) && typeof op.target !== 'string') fail(`${op.op} needs "target": "3.1"`)
  return op as Op
}

/**
 * Runs ops in order on `ws.doc`, one answer line each; nothing is written (the
 * host saves after, with `pendingSave`). An op that fails fails the whole list,
 * named by its place in it, so the host writes nothing.
 */
export function runOps(ws: Workspace, ops: Array<Op | Record<string, unknown>>): string[] {
  return ops.map((raw, index) => {
    try {
      return runOp(ws, normalizeOp(raw as Record<string, unknown>))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fail(`${ops.length > 1 ? `op ${index + 1} (${String((raw as { op?: unknown }).op)}): ` : ''}${message}${ops.length > 1 ? '\nnothing was written' : ''}`)
    }
  })
}
