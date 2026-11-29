import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import {
  addToken, createComponent, declareModes, duplicateAt, elementAt, insertAt, isContainer, moveTo, pathOf,
  removeAt, renamePaintStyle, renameTextStyle, renameToken, setTokenValue, unwrapAt, wrapAt,
} from './index'

const window = new Window()

function parse(markup: string): Document {
  return new window.DOMParser().parseFromString(markup, 'application/xml') as unknown as Document
}

function serialize(doc: Document): string {
  return new window.XMLSerializer().serializeToString(doc as never)
}

const DESIGN = `<gui version="0.4.4" name="Test">
<tokens><color name="primary" value="#3B82F6" /></tokens>
<styles><text-style name="Title" font-size="24" /><fill-style name="Card" value="#FFFFFF" /></styles>
<col name="Root" w="390" h="844" gap="8">
<row name="Header" gap="4"><text name="Title" value="Hello" text-style="Title" /><text name="Sub" value="World" /></row>
<frame name="Board" w="200" h="200"><rect x="10" y="10" w="20" h="20" /><rect x="40" y="30" w="20" h="20" /></frame>
<rect w="10" h="10" fill="$primary" fill-style="Card" />
</col>
</gui>`

describe('layers', () => {
  test('paths round-trip and containers', () => {
    const doc = parse(DESIGN)
    const header = elementAt(doc, [2, 0])!
    expect(header.getAttribute('name')).toBe('Header')
    expect(pathOf(header)).toEqual([2, 0])
    expect(isContainer(header)).toBe(true)
    expect(elementAt(doc, [9])).toBeNull()
  })

  test('insert into a layout drops x/y; into a frame staggers', () => {
    const doc = parse(DESIGN)
    const flow = doc.createElementNS(null, 'rect')
    flow.setAttribute('x', '5')
    expect(insertAt(elementAt(doc, [2])!, 0, [flow])).toEqual([[2, 0]])
    expect(flow.hasAttribute('x')).toBe(false)
    const placed = doc.createElementNS(null, 'rect')
    insertAt(elementAt(doc, [2, 2])!, 2, [placed])
    expect(placed.getAttribute('x')).toBe('16')
  })

  test('duplicate, move, remove', () => {
    const doc = parse(DESIGN)
    expect(duplicateAt(doc, [[2, 1, 0]])).toEqual([[2, 1, 1]])
    expect(elementAt(doc, [2, 1, 1])!.getAttribute('x')).toBe('26')
    expect(moveTo(doc, [2, 2], [2, 0], 0)).toEqual([2, 0, 0])
    expect(moveTo(doc, [2, 0], [2, 0, 1], 0)).toBeNull()
    removeAt(doc, [[2, 0, 0], [2, 0, 1]])
    expect(elementAt(doc, [2, 0])!.children.length).toBe(1)
  })

  test('wrap in a layout adds a gap; in a frame takes the bounding box', () => {
    const doc = parse(DESIGN)
    expect(wrapAt(doc, [[2, 0, 0], [2, 0, 1]], 'col')).toEqual([2, 0, 0])
    expect(elementAt(doc, [2, 0, 0])!.getAttribute('gap')).toBe('8')
    wrapAt(doc, [[2, 1, 0], [2, 1, 1]], 'row')
    const box = elementAt(doc, [2, 1, 0])!
    expect([box.tagName, box.getAttribute('x'), box.getAttribute('w'), box.getAttribute('h')]).toEqual(['frame', '10', '50', '40'])
    expect(wrapAt(doc, [[2, 0], [2, 1, 0]], 'col')).toBeNull()
  })

  test('unwrap', () => {
    const doc = parse(DESIGN)
    expect(unwrapAt(doc, [2, 0])).toEqual([[2, 0], [2, 1]])
    expect(elementAt(doc, [2, 1])!.getAttribute('name')).toBe('Sub')
    expect(unwrapAt(doc, [2, 0])).toBeNull()
  })
})

describe('tokens', () => {
  test('add, set, rename with references', () => {
    const doc = parse(DESIGN)
    expect(addToken(doc, 'color', 'surface', '#FFFFFF')).toBe('surface')
    expect(addToken(doc, 'color', 'surface', '#000000')).toBeNull()
    expect(setTokenValue(doc, 'primary', '#2563EB')).toBe(true)
    expect(renameToken(doc, 'primary', 'brand')).toBe(true)
    const xml = serialize(doc)
    expect(xml).toContain('name="brand" value="#2563EB"')
    expect(xml).toContain('fill="$brand"')
    expect(renameToken(doc, 'brand', 'surface')).toBe(false)
  })

  test('per-mode values declare their axis', () => {
    const doc = parse(DESIGN)
    setTokenValue(doc, 'primary', '#000000', { axis: 'theme', value: 'dark' })
    const tokens = doc.documentElement.querySelector('tokens')!
    declareModes(doc, tokens, new Map([['theme', new Set(['dark', 'light'])]]))
    const mode = doc.documentElement.querySelector(':scope > mode')!
    expect(mode.getAttribute('values')).toBe('light dark')
    expect(mode.nextElementSibling).toBe(tokens)
    expect(tokens.firstElementChild!.getAttribute('theme-dark')).toBe('#000000')
  })
})

describe('styles', () => {
  test('rename text and paint styles with their uses', () => {
    const doc = parse(DESIGN)
    expect(renameTextStyle(doc, 'Title', 'Heading')).toBe(true)
    expect(renamePaintStyle(doc, 'fill-style', 'Card', 'Surface')).toBe(true)
    expect(renamePaintStyle(doc, 'fill-style', 'Nope', 'X')).toBe(false)
    const xml = serialize(doc)
    expect(xml).toContain('text-style="Heading"')
    expect(xml).toContain('fill-style="Surface"')
  })
})

describe('components', () => {
  test('a layer becomes a component and an instance in its place', () => {
    const doc = parse(DESIGN)
    expect(createComponent(doc, [2, 0], 'Header Bar')).toEqual([3, 0])
    const instance = elementAt(doc, [3, 0])!
    expect(instance.tagName).toBe('instance')
    expect(instance.getAttribute('component')).toBe('header-bar')
    const component = doc.documentElement.querySelector('components > component')!
    expect(Array.from(component.querySelectorAll('prop')).map((prop) => prop.getAttribute('name'))).toEqual(['header-bar-text-1', 'header-bar-text-2'])
    expect(createComponent(doc, [3, 0], 'Again')).toBeNull()
  })
})
