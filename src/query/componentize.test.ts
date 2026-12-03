import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

// A tab bar on each screen: the same four tabs, one lit, a little drift between screens.
const tab = (label: string, lit: boolean, gap = '4') => `<col w="92" gap="${gap}"><frame w="20" h="20" fill="${lit ? '$brand' : '$muted'}" /><text value="${label}" fill="${lit ? '$brand' : '$muted'}" /></col>`
const bar = (lit: number, options: { gap?: string; p?: string; caps?: boolean } = {}) =>
  `<row name="Tabs" w="390" p="${options.p ?? '8 12'}">${['Home', 'Search', 'Trips', 'Account'].map((label, n) => tab(options.caps ? label.toUpperCase() : label, n === lit, options.gap)).join('')}</row>`
const screen = (name: string, lit: number, options: { gap?: string; p?: string; caps?: boolean } = {}) => `<gui version="0.4.4" name="${name}">
  <tokens><color name="brand" value="#0E5C52" /><color name="muted" value="#5A4A30" /></tokens>
  <col name="Screen" w="390">
    <text value="${name}" />
    ${bar(lit, options)}
  </col>
</gui>
`

function open() {
  const documents = {
    'home.guix': screen('Home', 0),
    'search.guix': screen('Search', 1, { gap: '2', caps: true }),
    'trips.guix': screen('Trips', 2),
    'account.guix': screen('Account', 3, { p: '6 12' }),
    'settings.guix': screen('Settings', 3),
  }
  return query({ xml: documents['home.guix'], documents, primary: 'home.guix', assets: {} }, { dom })
}

describe('componentize: a component a designer would build', () => {
  test('one tab lit per screen becomes an `active` option; drift is evened; nothing becomes a prop', () => {
    const $ = open()
    const instances = $('row', { name: 'Tabs', within: 'all' }).componentize('Tab bar')
    expect(instances.count()).toBe(5)
    const log = $.log()[0]
    expect(log).toContain('(0 props)')
    expect(log).toContain('evened out')
    expect(log).toContain('made tab-bar a set of 4 variants (active: home | search | trips | account)')
    const { screens, library } = $.save()
    expect(screens['search.guix']).toContain('<instance component="tab-bar-search"')
    expect(screens['account.guix']).toContain('<instance component="tab-bar-account"')
    expect(screens['settings.guix']).toContain('<instance component="tab-bar-account"')
    // The usual gap, padding and words; each variant lights only its own tab.
    expect(library).not.toContain('gap="2"')
    expect(library).not.toContain('p="6 12"')
    expect(library).not.toContain('SEARCH')
    const search = library!.slice(library!.indexOf('id="tab-bar-search"'), library!.indexOf('</variant>', library!.indexOf('id="tab-bar-search"')))
    expect(search.match(/fill="\$brand"/g)).toHaveLength(2)
    expect(search).toMatch(/value="Search" fill="\$brand"/)
    expect($.warnings()).toEqual([])
  })

  test('texts that differ between copies are props; texts that are the same stay fixed', () => {
    const card = (title: string) => `<col name="Card" p="12"><text value="${title}" /><text value="Free returns" /></col>`
    const xml = `<gui version="0.4.4" name="Shop">\n  <col name="Screen" w="390">${card('Sneakers')}${card('Socks')}${card('Hat')}</col>\n</gui>\n`
    const $ = query({ xml, documents: { 'shop.guix': xml }, primary: 'shop.guix', assets: {} }, { dom })
    $('col', { name: 'Card' }).componentize('Card')
    expect($.log()[0]).toContain('(1 prop)')
    const saved = $.save().screens['shop.guix']
    expect(saved).toContain('<instance component="card" title="Socks" />')
    expect(saved).toContain('<text value="Free returns" />')
  })
})
