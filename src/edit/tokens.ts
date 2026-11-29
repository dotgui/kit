// Editing a design's tokens (<tokens> with <color>, <number> and <string>),
// including per-mode values: a token either has one `value` or varies on one
// declared mode axis with `{axis}-{value}` attributes (theme-light, theme-dark).
// Functions work on a parsed design. Copied from Popover's src/lib/tokens.ts
// without behavior changes (the subset `gui` edits with).

export type TokenType = 'color' | 'number' | 'string'

const TOKEN_TAGS = new Set<string>(['color', 'number', 'string'])
export const TOKEN_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/

function refPattern(name: string): RegExp {
  return new RegExp(`\\$${name.replace(/[-]/g, '\\-')}(?![A-Za-z0-9_-])`, 'g')
}

/** How often `$name` appears in the markup. */
export function tokenUses(xml: string, name: string): number {
  return xml.match(refPattern(name))?.length ?? 0
}

function tokensBlock(doc: Document, create: boolean): Element | null {
  const root = doc.documentElement
  const existing = Array.from(root.children).find((child) => child.tagName === 'tokens')
  if (existing || !create) return existing ?? null
  const block = doc.createElementNS(root.namespaceURI, 'tokens')
  // After any mode declarations, before everything else.
  const after = Array.from(root.children).filter((child) => child.tagName === 'mode' || child.tagName === 'modes').at(-1)
  if (after) after.after(block)
  else root.insertBefore(block, root.firstElementChild)
  return block
}

function tokenElement(doc: Document, name: string): Element | null {
  const block = tokensBlock(doc, false)
  return Array.from(block?.children ?? []).find((child) => TOKEN_TAGS.has(child.tagName) && child.getAttribute('name') === name) ?? null
}

function defaultValue(type: TokenType): string {
  if (type === 'color') return '#5B6CFF'
  if (type === 'number') return '8'
  return 'Text'
}

/** A name like "color-3" that isn't taken. */
export function freshTokenName(doc: Document, type: TokenType): string {
  const taken = new Set(Array.from(tokensBlock(doc, false)?.children ?? []).map((child) => child.getAttribute('name')))
  for (let n = 1; ; n += 1) {
    const name = `${type}-${n}`
    if (!taken.has(name)) return name
  }
}

export function addToken(doc: Document, type: TokenType, name = freshTokenName(doc, type), value = defaultValue(type)): string | null {
  if (!TOKEN_NAME.test(name) || tokenElement(doc, name)) return null
  const block = tokensBlock(doc, true)
  if (!block) return null
  const el = doc.createElementNS(doc.documentElement.namespaceURI, type)
  el.setAttribute('name', name)
  el.setAttribute('value', value)
  block.appendChild(el)
  return name
}

/** Sets the token's value, or (with `mode`) its value for one mode. */
export function setTokenValue(doc: Document, name: string, value: string, mode?: { axis: string; value: string }): boolean {
  const el = tokenElement(doc, name)
  if (!el) return false
  el.setAttribute(mode ? `${mode.axis}-${mode.value}` : 'value', value)
  return true
}

/** Renames a token and every `$reference` to it. */
export function renameToken(doc: Document, from: string, to: string): boolean {
  if (from === to) return false
  if (!TOKEN_NAME.test(to) || tokenElement(doc, to)) return false
  const el = tokenElement(doc, from)
  if (!el) return false
  el.setAttribute('name', to)
  const pattern = refPattern(from)
  for (const node of Array.from(doc.getElementsByTagName('*'))) {
    for (const attr of Array.from(node.attributes)) {
      if (attr.value.includes(`$${from}`)) node.setAttribute(attr.name, attr.value.replace(pattern, `$${to}`))
    }
  }
  return true
}

// Makes sure each axis is declared with each value, as a bare <mode> when
// it's the only one and inside <modes> once there are more.
export function declareModes(doc: Document, tokens: Element, axes: Map<string, Set<string>>): void {
  if (!axes.size) return
  const gui = doc.documentElement
  const group = gui.querySelector(':scope > modes')
  const declared = Array.from(gui.querySelectorAll(':scope > mode, :scope > modes > mode'))
  const added: Element[] = []
  for (const [axis, values] of axes) {
    const mode = declared.find((item) => item.getAttribute('name') === axis)
    if (mode) {
      const current = (mode.getAttribute('values') ?? '').split(/\s+/).filter(Boolean)
      const missing = Array.from(values).filter((value) => !current.includes(value))
      if (missing.length) mode.setAttribute('values', [...current, ...missing].join(' '))
      continue
    }
    const list = Array.from(values).sort((a, b) => (a === 'light' ? -1 : b === 'light' ? 1 : 0))
    const el = doc.createElementNS(gui.namespaceURI, 'mode')
    el.setAttribute('name', axis)
    el.setAttribute('values', list.join(' '))
    el.setAttribute('default', list[0])
    added.push(el)
  }
  if (!added.length) return
  if (group) {
    added.forEach((el) => group.appendChild(el))
  } else if (declared.length + added.length > 1) {
    const wrapper = doc.createElementNS(gui.namespaceURI, 'modes')
    gui.insertBefore(wrapper, declared[0] ?? tokens)
    for (const el of [...declared, ...added]) wrapper.appendChild(el)
  } else {
    gui.insertBefore(added[0], tokens)
  }
}
