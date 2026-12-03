import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query, type QueryOptions } from './index'
import type { GuiPackage } from '../package/index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

// The CLI's shop fixture: a cart, a settings screen, and a library with a button.
const CART = `<gui version="0.4.4" name="Cart">
  <tokens>
    <color name="surface" value="#FFFFFF" />
    <number name="gap" value="12" />
  </tokens>
  <styles>
    <text-style name="Body" font-size="16" line-height="22" />
  </styles>
  <col name="Screen" w="390" h="844" fill="$surface" gap="$gap" p="16">
    <row name="Header" w="fill" gap="8">
      <text name="Title" value="Your cart" text-style="Title" fill="$ink" />
      <text name="Subtitle" value="2 items" text-style="Body" fill="#6B7280" />
    </row>
    <col name="Card" w="fill" radius="8" fill="#F3F4F6" p="12" gap="4">
      <text value="Sneakers" text-style="Body" fill="$ink" />
      <text value="$120" text-style="Body" fill="#6B7280" />
    </col>
    <col name="Card 2" w="fill" radius="8" fill="#F3F4F6" p="12" gap="4">
      <text value="Socks" text-style="Body" fill="$ink" />
      <text value="$12" text-style="Body" fill="#6B7280" />
    </col>
    <instance component="button" label="Checkout" />
  </col>
</gui>
`
const SETTINGS = `<gui version="0.4.4" name="Settings">
  <col name="Settings" w="390" h="844" fill="#FFFFFF" p="16" gap="8">
    <text name="Heading" value="Settings" text-style="Title" fill="$ink" />
    <instance component="button" label="Save" />
  </col>
</gui>
`
const LIBRARY = `<gui version="0.4.4" name="Library">
  <tokens>
    <color name="primary" value="#2563EB" />
    <color name="ink" value="#111827" />
  </tokens>
  <styles>
    <text-style name="Title" font-size="24" line-height="30" font-weight="700" />
  </styles>
  <components>
    <component id="button" name="Button">
      <props><prop name="label" type="string" target="button-label" /></props>
      <row w="fill" h="48" radius="8" fill="$primary" align="center">
        <text id="button-label" value="Go" fill="#FFFFFF" text-style="Title" />
      </row>
    </component>
  </components>
</gui>
`

function shop(): GuiPackage {
  return { xml: CART, documents: { 'design.guix': CART, 'settings.guix': SETTINGS }, primary: 'design.guix', library: LIBRARY, assets: {} }
}

function open(options: QueryOptions = {}) {
  return query(shop(), { dom, ...options })
}

describe('the benchmark tasks', () => {
  test('1. the checkout label', () => {
    const $ = open()
    $('instance', { props: { label: 'Checkout' } }).set({ label: 'Pay now' })
    expect($.log()).toEqual(['set label=Pay now on 2.3'])
    expect($.save().package!.documents!['design.guix']).toContain('<instance component="button" label="Pay now" />')
  })

  test('2. both cards rounder and white', () => {
    const $ = open()
    $('col', { name: 'Card*' }).set({ radius: 12, fill: '#FFFFFF' })
    const saved = $.save().screens['design.guix']
    expect(saved).toContain('<col name="Card" w="fill" radius="12" fill="#FFFFFF"')
    expect(saved).toContain('<col name="Card 2" w="fill" radius="12" fill="#FFFFFF"')
  })

  test('3. the grey becomes a token', () => {
    const $ = open()
    $.tokenize('#6B7280', 'muted')
    const saved = $.save().screens['design.guix']
    expect(saved).toContain('<color name="muted" value="#6B7280" />')
    expect(saved.match(/fill="\$muted"/g)).toHaveLength(3)
  })

  test('4. every price in the primary colour', () => {
    const $ = open()
    expect($('text', { text: '$*' }).set({ fill: '$primary' }).handles()).toEqual(['2.1.1', '2.2.1'])
    expect($.save().screens['design.guix'].match(/value="\$1\d+" text-style="Body" fill="\$primary"/g)).toHaveLength(2)
  })

  test('5. a third card, edited through the held copy', () => {
    const $ = open()
    const card = $('col', { name: 'Card 2' }).duplicate().set({ name: 'Card 3' })
    card.find('text').eq(0).text('Hat')
    card.find('text').eq(1).text('$30')
    expect(card.handles()).toEqual(['2.3'])
    expect($.log()).toEqual(['duplicated 2.2 → 2.3', 'set name=Card 3 on 2.3', 'text "Hat" on 2.3.0', 'text "$30" on 2.3.1'])
    const saved = $.save().screens['design.guix']
    expect(saved).toContain('<col name="Card 3"')
    expect(saved).toContain('value="Hat"')
    expect(saved).toContain('<instance component="button" label="Checkout" />')
  })

  test('6. the two cards become one component', () => {
    const $ = open()
    const instances = $('col', { name: 'Card*' }).componentize('Card')
    expect(instances.count()).toBe(2)
    const saved = $.save().screens['design.guix']
    expect(saved).toContain('<component id="card" name="Card"')
    expect(saved.match(/<instance component="card"/g)).toHaveLength(2)
  })

  test('7. titles on every screen', () => {
    const $ = open()
    const titles = $('text', { uses: 'Title', screen: 'all' }).set({ fill: '$primary' })
    expect(titles.handles()).toEqual(['2.0.0', 'settings.guix 0.0'])
    const { screens } = $.save()
    expect(screens['design.guix']).toContain('value="Your cart" text-style="Title" fill="$primary"')
    expect(screens['settings.guix']).toContain('value="Settings" text-style="Title" fill="$primary"')
  })

  test('8. restructure: remove one layer, move another to the top', () => {
    const $ = open()
    $('text', { name: 'Subtitle' }).remove()
    $('instance', { of: 'button' }).prependTo($('col', { name: 'Screen' }))
    expect($.log()).toEqual(['removed 2.0.1', 'moved 2.3 → 2.0'])
    const saved = $.save().screens['design.guix']
    expect(saved).not.toContain('Subtitle')
    expect(saved).toMatch(/p="16">\s*<instance component="button"/)
  })
})

describe('finding', () => {
  test('filters: of by component name, has, uses a style, regex and lists', () => {
    const $ = open()
    expect($('instance', { of: 'Button' }).count()).toBe(1)
    expect($('col', { has: ['text', { text: 'Socks' }] }).handles()).toEqual(['2', '2.2'])
    expect($('col', { name: 'Card*', has: ['text', { text: 'Socks' }] }).handles()).toEqual(['2.2'])
    expect($('text', { uses: 'Body' }).count()).toBe(5)
    expect($('text', { text: /^\$\d+$/ }).count()).toBe(2)
    expect($('any', { name: ['Title', 'Subtitle'] }).count()).toBe(2)
    expect($('row > text').count()).toBe(2)
  })

  test('moving around and back', () => {
    const $ = open()
    const header = $('text', { name: 'Subtitle' }).closest('row')
    expect(header.handles()).toEqual(['2.0'])
    expect(header.children().count()).toBe(2)
    expect($('#button-label').count()).toBe(0)
    expect($('col', { name: 'Card' }).next().attr('name')).toBe('Card 2')
    expect($('col', { name: 'Card' }).find('text').end().handles()).toEqual(['2.1'])
  })

  test('reading', () => {
    const $ = open()
    expect($('col', { name: 'Screen' }).value('fill')).toBe('#FFFFFF')
    expect($('text', { name: 'Title' }).text()).toBe('Your cart')
    expect($('col', { name: 'Card' }).text()).toBe('Sneakers $120')
    expect($('instance').info()[0]).toMatchObject({ handle: '2.3', screen: 'design.guix', tag: 'instance', attrs: { label: 'Checkout' } })
    expect($('instance').inspect()).toContain('prop label:string = "Checkout"')
    expect($('component', { name: 'Button' }).count()).toBe(1)
  })

  test('selecting nothing is a warning; changing nothing fails and says what is there', () => {
    const $ = open()
    expect($('text', { name: 'Subtitel' }).count()).toBe(0)
    expect($.warnings()).toEqual(["$('text', { name: 'Subtitel' }) matched nothing"])
    expect(() => $('text', { name: 'Subtitel' }).set({ fill: '$ink' })).toThrow(
      /nothing changed: \.set\(\) on \$\('text', \{ name: 'Subtitel' \}\), which matched nothing on design\.guix\n  text names here: Title, Subtitle/,
    )
    expect(() => $('any', { role: 'chip', screen: 'all' }).remove()).toThrow(/matched nothing on 2 screens\n  no roles here/)
  })

  test('within: a screen, all, or inside a layer', () => {
    const $ = open()
    expect($('text', { within: 'settings' }).handles()).toEqual(['settings.guix 0.0'])
    expect($('instance', { within: 'all' }).count()).toBe(2)
    expect($('text', { within: '2.1' }).handles()).toEqual(['2.1.0', '2.1.1'])
    expect($('text', { within: 'design.guix' }).count()).toBe(6)
    expect(() => $('text', { within: 'all', screen: 'settings' })).toThrow(/not both/)
  })

  test('attribute typos fail with the real names', () => {
    const $ = open()
    expect(() => $('instance').set({ lable: 'Bags' })).toThrow('no attribute "lable" on <instance> of button: did you mean label?; its props: label')
    expect(() => $('col', { name: 'Card' }).set({ radiuss: 4 })).toThrow(/did you mean radius\?/)
    expect(() => $('instance').set({ size: 'l' })).toThrow('no prop "size" on <instance> of button; it has: label')
    $('col', { name: 'Card' }).set({ 'data-test': 'x', gap: 2 })
    expect($.warnings()).toEqual([])
  })

  test('attr() reads the first and warns when they differ', () => {
    const $ = open()
    expect($('text', { uses: 'Body' }).attr('fill')).toBe('#6B7280')
    expect($.warnings()[0]).toMatch(/differs across the 5 selected layers/)
  })

  test('typos fail', () => {
    const $ = open()
    expect(() => $('text', { nmae: 'Title' } as never)).toThrow(/unknown filter "nmae"/)
    expect(() => $('text[')).toThrow(/not a valid selector/)
  })
})

describe('safety', () => {
  test('handles work until a change, then they are refused', () => {
    const $ = open()
    expect($('2.0.1').attr('name')).toBe('Subtitle')
    $('text', { name: 'Subtitle' }).remove()
    expect(() => $('2.0.1')).toThrow(/handles go stale after a change/)
  })

  test('a held selection still points at its layer after an earlier insert', () => {
    const $ = open()
    const socks = $('col', { name: 'Card 2' })
    $('col', { name: 'Card' }).before('<text value="Promo" />')
    expect(socks.handles()).toEqual(['2.3'])
    socks.set({ radius: 4 })
    expect($.save().screens['design.guix']).toContain('<col name="Card 2" w="fill" radius="4"')
  })

  test('a failing change drops every pending change', () => {
    const $ = open()
    $('col', { name: 'Card' }).set({ radius: 20 })
    expect(() => $('instance').text('Pay')).toThrow(/an instance's text is a prop: \.set\(\{ label: … \}\)/)
    expect($.diff()).toEqual([])
    expect($.log()).toEqual([])
  })

  test('save refuses a change that adds a lint error, and force writes it', () => {
    const $ = open()
    $('text', { name: 'Title' }).set({ fill: '$missing' })
    expect($.check().some((issue) => issue.level === 'error')).toBe(true)
    expect(() => $.save()).toThrow(/not saved: the changes add 1 lint error/)
    expect($.save({ force: true }).screens['design.guix']).toContain('fill="$missing"')
  })

  test('the input is never changed', () => {
    const pkg = shop()
    const $ = query(pkg, { dom })
    $('instance').set({ label: 'Pay now' })
    const { package: next } = $.save()
    expect(pkg.documents!['design.guix']).toBe(CART)
    expect(next!.documents!['design.guix']).not.toBe(CART)
    expect(next!.xml).toBe(next!.documents!['design.guix'])
  })

  test('component bodies are edited like layers (in the library too); token declarations are not', () => {
    const $ = open()
    $('component', { name: 'Button' }).set({ name: 'Primary button' })
    expect($.save().library).toContain('<component id="button" name="Primary button">')
    // Token declarations aren't layers: $.token changes them.
    expect(() => $('color').set({ value: '#000' })).toThrow(/nothing changed/)
  })

  test('a removed layer cannot be changed', () => {
    const $ = open()
    const subtitle = $('text', { name: 'Subtitle' })
    subtitle.remove()
    expect(() => subtitle.set({ fill: '$ink' })).toThrow(/was removed/)
  })
})

describe('design-wide', () => {
  test('a library token changes in the library', () => {
    const $ = open()
    $.token('primary', '#1D4ED8')
    const { library, screens } = $.save()
    expect(library).toContain('<color name="primary" value="#1D4ED8" />')
    expect(Object.keys(screens)).toEqual([])
  })

  test('rename a token and every use', () => {
    const $ = open()
    $.rename('$surface', '$canvas')
    expect($.save().screens['design.guix']).toContain('fill="$canvas"')
  })

  test('diff says what changed; reset drops it', () => {
    const $ = open()
    $('col', { name: 'Card' }).set({ radius: 12 })
    expect($.diff()).toEqual(['Card: radius 8→12 · 2.1'])
    $.reset()
    expect($.diff()).toEqual([])
    expect($('col', { name: 'Card' }).attr('radius')).toBe('8')
    expect($.save().screens).toEqual({})
  })

  test('a selection from before a reset says so', () => {
    const $ = open()
    const card = $('col', { name: 'Card' }).set({ radius: 12 })
    $.reset()
    expect(() => card.set({ radius: 4 })).toThrow(/before \$\.reset\(\); select again/)
  })

  test('another screen through $.screen(); one save covers both', () => {
    const $ = open()
    $.screen('settings')('instance').set({ label: 'Done' })
    $('instance').set({ label: 'Pay' })
    expect(Object.keys($.save().screens).sort()).toEqual(['design.guix', 'settings.guix'])
  })

  test('markup input gives markup back', () => {
    const $ = query(CART, { dom })
    $('text', { name: 'Title' }).text('Bag')
    expect($.save().markup).toContain('value="Bag"')
  })

  test('saved changes become the new starting point', () => {
    const $ = open()
    $('col', { name: 'Card' }).set({ radius: 12 })
    $.save()
    expect($.diff()).toEqual([])
    $('col', { name: 'Card' }).set({ radius: 16 })
    expect($.diff()).toEqual(['Card: radius 12→16 · 2.1'])
  })
})
