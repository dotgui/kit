// Renaming a design's text, colour and effect styles (<styles> with
// <text-style>, <fill-style>, <effect-style>) along with every layer that uses
// them. Copied from Popover's src/lib/library.ts without behavior changes.

export type PaintStyleTag = 'fill-style' | 'effect-style'

function stylesBlock(doc: Document, create: boolean): Element | null {
  const root = doc.documentElement
  const existing = Array.from(root.children).find((child) => child.tagName === 'styles')
  if (existing || !create) return existing ?? null
  const block = doc.createElementNS(root.namespaceURI, 'styles')
  // After modes and tokens, before fonts, components and the layout.
  const after = Array.from(root.children).filter((child) => ['mode', 'modes', 'tokens'].includes(child.tagName)).at(-1)
  if (after) after.after(block)
  else root.insertBefore(block, root.firstElementChild)
  return block
}

function textStyleElement(doc: Document, name: string): Element | null {
  return Array.from(stylesBlock(doc, false)?.children ?? [])
    .find((child) => child.tagName === 'text-style' && child.getAttribute('name') === name) ?? null
}

/** Renames a text style and every text-style="…" that uses it. */
export function renameTextStyle(doc: Document, from: string, to: string): boolean {
  const name = to.trim()
  if (!name || name === from || textStyleElement(doc, name)) return false
  const el = textStyleElement(doc, from)
  if (!el) return false
  el.setAttribute('name', name)
  for (const node of Array.from(doc.getElementsByTagName('*'))) {
    if (node.getAttribute('text-style') === from) node.setAttribute('text-style', name)
  }
  return true
}

function styleElement(doc: Document, tag: string, name: string): Element | null {
  return Array.from(stylesBlock(doc, false)?.children ?? [])
    .find((child) => child.tagName === tag && child.getAttribute('name') === name) ?? null
}

/** Renames a colour or effect style and every layer that uses it. */
export function renamePaintStyle(doc: Document, tag: PaintStyleTag, from: string, to: string): boolean {
  const name = to.trim()
  if (!name || name === from || styleElement(doc, tag, name)) return false
  const el = styleElement(doc, tag, from)
  if (!el) return false
  el.setAttribute('name', name)
  for (const node of Array.from(doc.getElementsByTagName('*'))) {
    if (node.getAttribute(tag) === from) node.setAttribute(tag, name)
  }
  return true
}

