import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from '../query/index'
import { resolveText } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

const LIBRARY = `<gui version="0.4.5" name="Library">
  <components>
    <component id="primary-button" name="Primary button" description="The one main action on a screen">
      <props><prop name="label" type="string" target="primary-button-label" /></props>
      <row role="button" h="48" fill="#2563EB" align="middle-center"><text id="primary-button-label" value="Go" /></row>
    </component>
    <component id="product-card" name="Product card">
      <props><prop name="title" type="string" target="product-card-title" /></props>
      <col role="card" p="12" gap="4"><text id="product-card-title" value="Shoes" /><text value="$10" /></col>
    </component>
  </components>
</gui>
`
const HOME = `<gui version="0.4.5" name="Home">
  <col name="Screen" w="390">
    <row name="Tabs" role="tab-bar"><col><text value="Home" /></col><col><text value="Search" /></col><col><text value="Trips" /></col></row>
    <col role="card" p="12" gap="4"><text value="Hat" /><text value="$30" /></col>
  </col>
</gui>
`
const TRIPS = `<gui version="0.4.5" name="Trips">
  <col name="Screen" w="390">
    <row name="Tabs" role="tab-bar"><col><text value="Home" /></col><col><text value="Search" /></col><col><text value="Trips" /></col></row>
  </col>
</gui>
`

function open() {
  return query({ xml: HOME, documents: { 'home.guix': HOME, 'trips.guix': TRIPS }, primary: 'home.guix', library: LIBRARY, assets: {} }, { dom })
}

describe('resolve and adherence', () => {
  test('needs → matched, possible, missing (and built by hand)', () => {
    const result = open().resolve('primary button, card, tab bar, date picker')
    expect(result.results.map((item) => `${item.need}: ${item.status} ${item.candidates.map((candidate) => candidate.id).join(',')}`)).toEqual([
      'primary button: matched primary-button',
      'card: matched product-card',
      'tab bar: missing ',
      'date picker: missing ',
    ])
    expect(result.results[2].handBuilt).toMatchObject({ name: 'Tabs', count: 2, screens: 2 })
    expect(result.results[3].role).toBe('date-picker')
    const lines = resolveText(result, 'home.guix')
    expect(lines[0]).toBe('"primary button"  matched   primary-button (library) · role button · props label')
    expect(lines[2]).toContain('not a component, but built by hand ×2 on 2 screens: gui componentize repeat:')
    expect(lines.at(-1)).toBe('2 matched · 0 possible · 2 missing · covered 2 of 2 screens')
  })

  test('a hand-built copy of a component is flagged, with the swap', () => {
    const { findings } = open().audit({ only: ['components'] })
    expect(findings.map((item) => item.title)).toEqual(['1 hand-built copy of component product-card'])
    expect(findings[0].fix).toBe('gui swap --screen home.guix 0.1 --component product-card')
  })

  test('one screen: only what is on it, the coverage says so', () => {
    const result = open().audit({ only: ['repeats'], screens: ['trips.guix'] })
    expect(result.covered).toBe(1)
    expect(result.findings.every((item) => item.uses.every((use) => use.screen === 'trips.guix'))).toBe(true)
  })
})
