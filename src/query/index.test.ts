import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import {
  configure, contextCommand, describeSnapshots, findCommand, openWorkspace, otherScreens, outlineCommand, pendingSave,
  refsCommand, runOps, type DesignSource, type Workspace,
} from './index'

const window = new Window()
configure({
  dom: {
    DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
    XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
  },
})

const SCREENS: Record<string, string> = {
  'cart.guix': `<gui version="0.4.4" name="Cart">
  <tokens><color name="ink" value="#111111" /></tokens>
  <col name="Screen" w="390" gap="8">
    <row name="Header"><text name="Title" value="Your cart" fill="$ink" /></row>
    <text name="Total" value="$12" />
  </col>
</gui>
`,
  'settings.guix': `<gui version="0.4.4" name="Settings">
  <col name="Settings" w="390"><text name="Heading" value="Settings" /></col>
</gui>
`,
}

/** An in-memory design, the way an app holds one. */
function design(): Workspace {
  const screens = { ...SCREENS }
  const store: DesignSource = {
    screens: () => Object.keys(screens),
    markupOf: (name) => screens[name],
    open: (name, other) => openWorkspace(store, name, screens[name], undefined, other),
  }
  return store.open('cart.guix', false)
}

describe('query', () => {
  test('outline, find and refs answer with handles', () => {
    const ws = design()
    expect(outlineCommand(ws).join('\n')).toContain('1.0 row "Header"')
    expect(findCommand(ws, 'cart', { text: true })[0]).toContain('"Your cart"')
    expect(refsCommand(ws, 'ink').join('\n')).toContain('1.0.0 text "Title"')
    expect(otherScreens(ws)).toEqual(['settings.guix'])
  })

  test('context covers every screen when asked', () => {
    const ws = design()
    const all = contextCommand(ws, 'make the title bigger', { allScreens: true }).join('\n')
    expect(all).toContain('Screens (the request covers every one of them)')
    expect(all).toContain('settings.guix')
  })
})

describe('edit then save', () => {
  test('ops change the document; pendingSave returns the markup to write', () => {
    const ws = design()
    expect(runOps(ws, [{ op: 'set', target: '1.0', attrs: { gap: '4' } }, { op: 'text', target: '1.1', value: '$15' }])).toEqual([
      'set gap=4 on 1.0',
      'text "$15" on 1.1',
    ])
    const pending = pendingSave(ws)
    expect(pending?.next).toContain('<row name="Header" gap="4">')
    expect(pending?.next.endsWith('\n')).toBe(true)
    expect(describeSnapshots({ screens: { 'cart.guix': ws.markup } }, { screens: { 'cart.guix': pending!.next } })).toEqual([
      'Header: +gap=4 · 1.0',
      'Total: value "$12"→"$15" · 1.1',
    ])
  })

  test('a failing op names its place and nothing is changed by the list', () => {
    const ws = design()
    expect(() => runOps(ws, [{ op: 'set', target: '1.0', attrs: { gap: '4' } }, { op: 'nope' }])).toThrow(/op 2 \(nope\)/)
  })

  test('an edit that adds a lint error is refused', () => {
    const ws = design()
    runOps(ws, [{ op: 'set', target: '1.1', attrs: { fill: '$missing' } }])
    expect(() => pendingSave(ws)).toThrow(/not written/)
    expect(pendingSave(ws, { force: true })).not.toBeNull()
  })

  test('nothing changed, nothing to write', () => {
    expect(pendingSave(design())).toBeNull()
  })
})
