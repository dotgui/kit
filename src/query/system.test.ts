import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

const card = (title: string, price: string) => `<col name="Card" radius="8" fill="$tint" p="12"><text value="${title}" fill="$ink" /><text value="${price}" /></col>`
const SHOP = `<gui version="0.4.4" name="Shop">
  <tokens><color name="tint" value="#F3F4F6" /><color name="ink" value="#111827" /></tokens>
  <col name="Screen" w="390" fill="#FFFFFF">
    ${card('Sneakers', '$120')}
    ${card('Socks', '$12')}
  </col>
</gui>
`
const SALE = `<gui version="0.4.4" name="Sale">
  <tokens><color name="tint" value="#F3F4F6" /><color name="ink" value="#111827" /></tokens>
  <col name="Screen" w="390" fill="#ffffff">
    ${card('Hat', '$30')}
    <text value="#111827 text" fill="#111827" />
  </col>
</gui>
`

function open(withLibrary = false) {
  const library = withLibrary ? `<gui version="0.4.4" name="Library">\n  <tokens><color name="paper" value="#FFFFFF" /></tokens>\n</gui>\n` : undefined
  return query({ xml: SHOP, documents: { 'shop.guix': SHOP, 'sale.guix': SALE }, primary: 'shop.guix', ...(library ? { library } : {}), assets: {} }, { dom })
}

describe('design-system edits', () => {
  test('componentize across screens: the component goes in the library, copies elsewhere are swapped onto it', () => {
    const $ = open()
    const instances = $('col', { name: 'Card', within: 'all' }).componentize('Card')
    expect(instances.handles()).toEqual(['0.0', '0.1', 'sale.guix 0.0'])
    expect($.log()[0]).toContain('promoted card to the library (with $tint, $ink); removed from shop.guix')
    const { screens, library } = $.save()
    expect(library).toContain('<component id="card" name="Card">')
    expect(library).toContain('<color name="tint" value="#F3F4F6"')
    // The tokens left every screen: a screen may not redeclare a library name.
    expect(screens['shop.guix']).not.toContain('<color name="tint"')
    expect(screens['sale.guix']).toContain('<instance component="card" title="Hat" price="$30" />')
    expect(screens['sale.guix']).not.toContain('<color name="tint"')
  })

  test('promote fails on copies that differ, and on a name nobody declares', () => {
    const $ = open()
    $.screen('sale').token('ink', '#000000')
    expect(() => $.promote('$ink')).toThrow('ink is declared differently on shop.guix and sale.guix; make them the same first')
    expect(() => open().promote('nope')).toThrow('nothing named nope is declared on any screen')
  })

  test('swap: a copy onto an existing component, its content as props', () => {
    const $ = open()
    $('col', { name: 'Card' }).first().componentize('Card')
    const swapped = $('col', { name: 'Card' }).swap('card')
    expect(swapped.handles()).toEqual(['2.1'])
    expect($.save().screens['shop.guix']).toContain('<instance component="card" title="Socks" price="$12" />')
  })

  test('swap onto a component another screen declares asks for a promote', () => {
    const $ = open()
    $('col', { name: 'Card' }).first().componentize('Card')
    expect(() => $.screen('sale')('col', { name: 'Card' }).swap('card')).toThrow("card is declared on shop.guix only, which sale.guix can't see: $.promote('card') first")
  })

  test('autoTokenize: raw colours a visible token has become it, whatever their case', () => {
    const $ = open(true)
    $.autoTokenize()
    expect($.log()).toEqual(['tokenized 3 raw colours: $paper ×2, $ink ×1'])
    const { screens } = $.save()
    expect(screens['shop.guix']).toContain('fill="$paper"')
    expect(screens['sale.guix']).toContain('<text value="#111827 text" fill="$ink" />')
  })
})

describe('icons', () => {
  test('library icon components: a masked frame, its colour a prop; re-adding updates in place', () => {
    expect(() => open().addIcons([{ id: 'icon-search', src: 'assets/icons/search.svg' }], { color: '$ink' })).toThrow("$ink isn't in the library, so library icons can't use it: gui promote $ink first (it's on shop.guix)")
    const $ = open(true)
    $.addIcons([{ id: 'icon-search', src: 'assets/icons/search.svg' }], { color: '$paper', size: 20 })
    $.addIcons([{ id: 'icon-search', src: 'assets/icons/search-2.svg' }], { size: 24 })
    expect($.log()).toEqual([
      'added 1 icon component to the library (icon-search); place one with <instance component="icon-search" color="…" />',
      'updated icon-search; place one with <instance component="icon-search" color="…" />',
    ])
    const { library } = $.save()
    expect(library).toContain('<component id="icon-search" name="Icon/Search"><props><prop name="color" type="color" target="icon-search-shape" /></props><frame id="icon-search-shape" w="24" h="24" fill="$paper" mask-src="assets/icons/search-2.svg" /></component>')
  })
})
