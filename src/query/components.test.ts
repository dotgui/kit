import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

const LIBRARY = `<gui version="0.4.5" name="Library">
  <tokens>
    <color name="primary" value="#2563EB" />
    <color name="grey" value="#9CA3AF" />
  </tokens>
  <components>
    <component id="button" name="Button">
      <props><prop name="label" type="string" target="button-label" /></props>
      <row w="fill" h="48" radius="8" fill="$primary" align="middle-center">
        <text id="button-label" value="Go" fill="#FFFFFF" />
      </row>
    </component>
  </components>
</gui>
`
const CART = `<gui version="0.4.5" name="Cart">
  <col name="Screen" w="390">
    <text name="Title" value="Your cart" />
    <instance component="button" label="Checkout" />
  </col>
</gui>
`
const SETTINGS = `<gui version="0.4.5" name="Settings">
  <col name="Settings" w="390"><instance component="button" label="Save" /></col>
</gui>
`

function open() {
  return query({ xml: CART, documents: { 'cart.guix': CART, 'settings.guix': SETTINGS }, primary: 'cart.guix', library: LIBRARY, assets: {} }, { dom })
}

describe('editing components', () => {
  test('a library component body is edited like layers, and saved in the library', () => {
    const $ = open()
    $.component('button').find('row').set({ radius: 12 })
    const { library, screens } = $.save()
    expect(library).toContain('<row w="fill" h="48" radius="12"')
    expect(screens).toEqual({})
  })

  test('props: add, rename (instances on every screen follow), remove', () => {
    const $ = open()
    $.component('button').addProp('tone', 'row', { bind: 'fill' })
    expect($.component('button').props().map((prop) => `${prop.name}:${prop.type}`)).toEqual(['label:string', 'tone:color'])
    $.component('button').renameProp('label', 'text')
    expect($.log()).toEqual([
      'added prop tone (color) to button, on button-row',
      'renamed prop label → text on button and 2 instances',
    ])
    $.component('button').removeProp('tone')
    const { library, screens } = $.save()
    expect(library).toContain('<prop name="text" type="string" target="button-label" />')
    expect(library).not.toContain('name="tone"')
    expect(screens['cart.guix']).toContain('<instance component="button" text="Checkout" />')
    expect(screens['settings.guix']).toContain('<instance component="button" text="Save" />')
  })

  test('props by name on instances: real names only', () => {
    const $ = open()
    expect(() => $('instance').props({ lable: 'Pay' })).toThrow('button has no prop "lable"; it has: label')
    $('instance').props({ label: 'Pay' })
    expect($.save().screens['cart.guix']).toContain('label="Pay"')
  })

  test('variants from options, with looks; instances move to the default and switch by option', () => {
    const $ = open()
    $.component('button').variants({ state: ['default', 'disabled'], size: ['m', 'l'] }, {
      'state=disabled': { fill: '$grey', '#button-label': { fill: '#374151' } },
      'size=l': { h: 56 },
    })
    expect($.log()[0]).toBe('made button a set of 4 variants (state: default | disabled; size: m | l); 2 instances now button-default-m')
    $('instance').variant({ state: 'disabled' })
    expect(() => $('instance').variant({ state: 'pressed' })).toThrow('button has no state=pressed; state: default | disabled')
  })

  test('variant switch and the set saved', () => {
    const $ = open()
    $.component('button').variants({ state: ['default', 'disabled'] }, { 'state=disabled': { fill: '$grey' } })
    $('instance').variant({ state: 'disabled' })
    const { library, screens } = $.save()
    expect(library).toContain('<component-set id="button" name="Button">')
    // Each variant carries the props: the renderer reads a variant's own.
    expect(library).toContain('<variant id="button-disabled" state="disabled"><props><prop name="label" type="string" target="button-label" /></props><row w="fill" h="48" radius="8" fill="$grey"')
    expect(library!.match(/<prop name="label"/g)).toHaveLength(2)
    expect(screens['cart.guix']).toContain('<instance component="button-disabled" label="Checkout" />')
  })

  test('mistakes fail with what is there', () => {
    const $ = open()
    expect(() => $.component('buton')).toThrow('no component buton; components: button')
    expect(() => $.component('button').renameProp('lable', 'x')).toThrow('button has no prop lable; it has: label')
    expect(() => $.component('button').variants({ label: ['a'] })).toThrow('label is a prop of button')
    expect(() => $.component('button').variants({ state: ['a', 'b'] }, { 'state=c': { fill: '$grey' } })).toThrow('look "state=c": state has no value c')
  })
})

describe('placing components', () => {
  test('a wrong component or prop fails with the real names; a right one goes in', () => {
    const $ = open()
    expect(() => $('col', { name: 'Screen' }).append('<instance component="buton" label="x" />')).toThrow('no component buton on cart.guix or in the library; did you mean button?; components: button')
    expect(() => $('col', { name: 'Screen' }).append('<instance component="button" lable="x" />')).toThrow('button has no prop "lable"; did you mean label?; it has: label')
    $('col', { name: 'Screen' }).append('<row w="fill"><instance component="button" label="Help" w="fill" /></row>')
    expect($.save().screens['cart.guix']).toContain('<instance component="button" label="Help" w="fill" />')
  })

  test('a set is placed by one of its variants', () => {
    const $ = open()
    $.component('button').variants({ state: ['default', 'disabled'] })
    $('text', { name: 'Title' }).after('<instance component="button-disabled" label="Wait" />')
    expect($.log()[1]).toMatch(/^inserted → /)
    // A failed change drops everything pending, so this comes last.
    expect(() => $('text', { name: 'Title' }).after('<instance component="button" />')).toThrow('button is a set: place one of its variants (button-default, button-disabled)')
  })
})
