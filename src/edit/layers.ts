// Structural edits to a design's layers: insert, duplicate, move, wrap,
// unwrap, remove. Each works on a parsed design and addresses elements by
// layer path: child indexes from <gui> down, as an editor's layers use.
// Functions that make new layers return their paths, so a caller can select
// them. Copied from Popover's src/lib/layerOps.ts without behavior changes.
//
// DOM-agnostic: pass any standards DOM Document (the browser's, happy-dom's).
// Some helpers in this module family use `querySelector`, so a DOM without
// selectors (xmldom) is not enough.

/** Child indexes from <gui> down to a layer. */
export type LayerPath = number[]

/** Tags whose children are layers. */
export const CONTAINER_TAGS = new Set(['frame', 'col', 'row', 'grid', 'stack', 'group'])
/** Containers that place children at x/y instead of laying them out. */
const ABSOLUTE_TAGS = new Set(['frame', 'group'])
/** Children of a layer that aren't layers themselves. */
const NON_LAYER_TAGS = new Set(['appearance', 'segment', 'props'])

export function elementAt(doc: Document, path: LayerPath): Element | null {
  let current: Element | null = doc.documentElement
  for (const index of path) {
    current = current?.children[index] ?? null
    if (!current) return null
  }
  return current === doc.documentElement ? null : current
}

export function pathOf(el: Element): LayerPath {
  const path: number[] = []
  let current: Element | null = el
  while (current && current.parentElement) {
    path.unshift(Array.from(current.parentElement.children).indexOf(current))
    current = current.parentElement
  }
  return path
}

export function isContainer(el: Element): boolean {
  return CONTAINER_TAGS.has(el.tagName)
}

function placesChildrenAbsolutely(parent: Element): boolean {
  return ABSOLUTE_TAGS.has(parent.tagName) || (parent.tagName === 'grid' && parent.hasAttribute('unit'))
}

/** Whether the element places its children by x/y (a frame or group). */
export function isAbsoluteParent(el: Element): boolean {
  return placesChildrenAbsolutely(el)
}

function numberAttr(el: Element, name: string): number | null {
  const raw = el.getAttribute(name)
  if (raw === null || raw.trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100)
}

/** Inserts elements at a point; returns their paths. */
export function insertAt(parent: Element, index: number, elements: Element[]): LayerPath[] {
  const before = parent.children[index] ?? null
  // Fixed-position parents: stagger pasted and new layers so they don't land
  // exactly on top of each other at 0,0.
  const absolute = placesChildrenAbsolutely(parent)
  for (const el of elements) {
    if (absolute && !el.hasAttribute('x') && !el.hasAttribute('y')) {
      el.setAttribute('x', '16')
      el.setAttribute('y', '16')
    } else if (!absolute) {
      if (!el.hasAttribute('abs')) {
        el.removeAttribute('x')
        el.removeAttribute('y')
      }
    }
    parent.insertBefore(el, before)
  }
  return elements.map(pathOf)
}

/** Sorted so removing or inserting from the end keeps earlier paths valid. */
export function documentOrder(paths: LayerPath[]): LayerPath[] {
  return [...paths].sort((a, b) => {
    for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
      if (a[index] !== b[index]) return a[index] - b[index]
    }
    return a.length - b.length
  })
}

/** Drops paths inside other paths in the list (their ancestor covers them). */
export function topmostPaths(paths: LayerPath[]): LayerPath[] {
  return paths.filter((path, index) => !paths.some((other, otherIndex) =>
    otherIndex !== index && other.length < path.length && other.every((part, i) => path[i] === part)))
}

/** Where a layer sits in a fixed-position parent, or null in a layout. */
export function positionOf(el: Element): { x: number; y: number } | null {
  if (!el.parentElement || !placesChildrenAbsolutely(el.parentElement)) return null
  return { x: numberAttr(el, 'x') ?? 0, y: numberAttr(el, 'y') ?? 0 }
}

/**
 * Gives a copied element, and everything in it, ids of its own: a copy keeps
 * its component instances and token bindings, but no two layers share an id.
 * Ids inside <components> belong to the components and are left alone.
 */
export function freshIds(doc: Document, copy: Element): void {
  const taken = new Set(Array.from(doc.getElementsByTagName('*')).map((el) => el.getAttribute('id')).filter((id): id is string => Boolean(id)))
  for (const el of [copy, ...Array.from(copy.getElementsByTagName('*'))]) {
    const id = el.getAttribute('id')
    if (!id) continue
    const base = id.replace(/-copy(?:-\d+)?$/, '')
    let next = `${base}-copy`
    for (let n = 2; taken.has(next); n += 1) next = `${base}-copy-${n}`
    taken.add(next)
    el.setAttribute('id', next)
  }
}

/**
 * A copy of each element right after it; returns the copies' paths. In a
 * fixed-position parent a copy sits `offset` from its original (16, 16 unless
 * given: an editor passes the last step, so repeated copies step evenly).
 */
export function duplicateAt(doc: Document, paths: LayerPath[], offset = { x: 16, y: 16 }): LayerPath[] {
  const elements = documentOrder(topmostPaths(paths))
    .map((path) => elementAt(doc, path))
    .filter((el): el is Element => Boolean(el?.parentElement))
  const copies = elements.map((el) => {
    const copy = el.cloneNode(true) as Element
    freshIds(doc, copy)
    const at = positionOf(el)
    if (at) {
      copy.setAttribute('x', round(at.x + offset.x))
      copy.setAttribute('y', round(at.y + offset.y))
    }
    el.after(copy)
    return copy
  })
  return copies.map(pathOf)
}

export function removeAt(doc: Document, paths: LayerPath[]): void {
  for (const path of documentOrder(topmostPaths(paths)).reverse()) elementAt(doc, path)?.remove()
}

/** True when `inner` is `outer` or inside it. */
function within(outer: LayerPath, inner: LayerPath): boolean {
  return inner.length >= outer.length && outer.every((part, index) => inner[index] === part)
}

/**
 * Moves an element to `index` among the children of `parentPath` (the index
 * as it is before the move). Returns its new path, or null if the move isn't
 * possible (into itself, or into something that isn't a container).
 */
export function moveTo(doc: Document, path: LayerPath, parentPath: LayerPath, index: number): LayerPath | null {
  if (within(path, parentPath)) return null
  const el = elementAt(doc, path)
  const parent = elementAt(doc, parentPath)
  if (!el || !parent || !isContainer(parent)) return null
  const before = parent.children[index] ?? null
  if (before === el) return pathOf(el)
  const fromParent = el.parentElement
  if (fromParent && fromParent !== parent) {
    // Leaving a fixed-position parent, or arriving in one: x/y change meaning.
    if (placesChildrenAbsolutely(parent)) {
      if (!el.hasAttribute('x')) el.setAttribute('x', '16')
      if (!el.hasAttribute('y')) el.setAttribute('y', '16')
    } else if (!el.hasAttribute('abs')) {
      el.removeAttribute('x')
      el.removeAttribute('y')
    }
  }
  parent.insertBefore(el, before)
  return pathOf(el)
}

export type WrapTag = 'col' | 'row' | 'stack'

/**
 * Wraps sibling elements in a new container at the first one's place.
 * Returns the wrapper's path, or null if they don't share a parent.
 */
export function wrapAt(doc: Document, paths: LayerPath[], tag: WrapTag): LayerPath | null {
  const elements = documentOrder(topmostPaths(paths))
    .map((path) => elementAt(doc, path))
    .filter((el): el is Element => Boolean(el))
  const parent = elements[0]?.parentElement
  if (!parent || elements.some((el) => el.parentElement !== parent)) return null
  const absolute = placesChildrenAbsolutely(parent)
  const wrapper = doc.createElementNS(doc.documentElement.namespaceURI, absolute ? 'frame' : tag)
  if (absolute) {
    // The wrapper takes the children's bounding box; they keep their place on screen.
    const boxes = elements.map((el) => ({
      x: numberAttr(el, 'x') ?? 0,
      y: numberAttr(el, 'y') ?? 0,
      w: numberAttr(el, 'w'),
      h: numberAttr(el, 'h'),
    }))
    const left = Math.min(...boxes.map((box) => box.x))
    const top = Math.min(...boxes.map((box) => box.y))
    const right = Math.max(...boxes.map((box) => box.x + (box.w ?? 0)))
    const bottom = Math.max(...boxes.map((box) => box.y + (box.h ?? 0)))
    wrapper.setAttribute('x', round(left))
    wrapper.setAttribute('y', round(top))
    wrapper.setAttribute('w', round(Math.max(1, right - left)))
    wrapper.setAttribute('h', round(Math.max(1, bottom - top)))
    for (const [index, el] of elements.entries()) {
      el.setAttribute('x', round(boxes[index].x - left))
      el.setAttribute('y', round(boxes[index].y - top))
    }
  } else if (tag !== 'stack') {
    wrapper.setAttribute('gap', '8')
  }
  elements[0].before(wrapper)
  for (const el of elements) wrapper.appendChild(el)
  return pathOf(wrapper)
}

/** Replaces a container with its children; returns their paths. */
export function unwrapAt(doc: Document, path: LayerPath): LayerPath[] | null {
  const el = elementAt(doc, path)
  const parent = el?.parentElement
  if (!el || !parent || !isContainer(el) || parent === doc.documentElement) return null
  const children = Array.from(el.children).filter((child) => !NON_LAYER_TAGS.has(child.tagName))
  const shiftX = numberAttr(el, 'x') ?? 0
  const shiftY = numberAttr(el, 'y') ?? 0
  const intoAbsolute = placesChildrenAbsolutely(parent)
  const fromFlow = !placesChildrenAbsolutely(el)
  // A layout's children have no x/y of their own: in a fixed-position parent
  // they'd all land on one spot. Only a single child can take the layout's place.
  if (intoAbsolute && fromFlow && children.length > 1) return null
  for (const child of children) {
    if (intoAbsolute && fromFlow) {
      child.setAttribute('x', round(shiftX))
      child.setAttribute('y', round(shiftY))
    } else if (intoAbsolute) {
      const x = numberAttr(child, 'x')
      const y = numberAttr(child, 'y')
      if (x !== null) child.setAttribute('x', round(x + shiftX))
      if (y !== null) child.setAttribute('y', round(y + shiftY))
    } else if (!intoAbsolute && !child.hasAttribute('abs')) {
      child.removeAttribute('x')
      child.removeAttribute('y')
    }
    el.before(child)
  }
  el.remove()
  return children.map(pathOf)
}
