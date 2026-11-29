// Turning a layer into a reusable <component>: its place in the layout
// becomes an <instance> of it, and its texts become string props. Copied from
// Popover's src/lib/components.ts (createComponent) without behavior changes.
import { elementAt, pathOf, type LayerPath } from './layers'

/** Attributes that place a layer; they belong on the instance, not the body. */
const PLACEMENT_ATTRS = ['x', 'y', 'abs', 'constraint-h', 'constraint-v', 'rotation']

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'component'
}

function componentsBlock(doc: Document, create: boolean): Element | null {
  const root = doc.documentElement
  const existing = Array.from(root.children).find((child) => child.tagName === 'components')
  if (existing || !create) return existing ?? null
  const block = doc.createElementNS(root.namespaceURI, 'components')
  // After tokens, styles and fonts, before the layout.
  const metadata = Array.from(root.children).filter((child) =>
    ['mode', 'modes', 'tokens', 'styles', 'fonts'].includes(child.tagName))
  const after = metadata.at(-1)
  if (after) after.after(block)
  else root.insertBefore(block, root.firstElementChild)
  return block
}

function usedIds(doc: Document): Set<string> {
  return new Set(Array.from(doc.getElementsByTagName('*')).map((el) => el.getAttribute('id')).filter((id): id is string => Boolean(id)))
}

function uniqueId(base: string, taken: Set<string>): string {
  let id = base
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`
  taken.add(id)
  return id
}

/**
 * Moves the layer at `path` into a new component and puts an instance of it
 * in its place. Texts inside get ids, so instances can override them.
 * Returns the instance's path.
 */
export function createComponent(doc: Document, path: LayerPath, name: string): LayerPath | null {
  const el = elementAt(doc, path)
  if (!el?.parentElement || el.parentElement === doc.documentElement || el.tagName === 'instance') return null
  const taken = usedIds(doc)
  const id = uniqueId(slug(name), taken)
  const root = doc.documentElement
  const instance = doc.createElementNS(root.namespaceURI, 'instance')
  instance.setAttribute('component', id)
  for (const attr of PLACEMENT_ATTRS) {
    const value = el.getAttribute(attr)
    if (value === null) continue
    instance.setAttribute(attr, value)
    el.removeAttribute(attr)
  }
  // A body that fills its parent needs the instance to fill too.
  for (const attr of ['w', 'h']) if (el.getAttribute(attr) === 'fill') instance.setAttribute(attr, 'fill')
  el.removeAttribute('name')
  let n = 0
  for (const text of [...(el.tagName === 'text' ? [el] : []), ...Array.from(el.getElementsByTagName('text'))]) {
    if (text.getAttribute('id') || !text.hasAttribute('value')) continue
    n += 1
    text.setAttribute('id', uniqueId(`${id}-text-${n}`, taken))
  }
  el.replaceWith(instance)
  const component = doc.createElementNS(root.namespaceURI, 'component')
  component.setAttribute('id', id)
  component.setAttribute('name', name)
  // Each text is a string prop, named after its id: instances pass it as that attribute.
  const texts = [...(el.tagName === 'text' ? [el] : []), ...Array.from(el.getElementsByTagName('text'))]
    .map((text) => text.getAttribute('id'))
    .filter((textId): textId is string => Boolean(textId))
  if (texts.length) {
    const props = doc.createElementNS(root.namespaceURI, 'props')
    for (const textId of texts) {
      const prop = doc.createElementNS(root.namespaceURI, 'prop')
      prop.setAttribute('name', textId)
      prop.setAttribute('type', 'string')
      prop.setAttribute('target', textId)
      props.appendChild(prop)
    }
    component.appendChild(props)
  }
  component.appendChild(el)
  componentsBlock(doc, true)?.appendChild(component)
  return pathOf(instance)
}

