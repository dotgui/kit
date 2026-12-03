import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from '../query/index'
import { similarText } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

const card = (city: string, price: string, fill: string, ink: string, h = 80) =>
  `<row name="Flight card" h="${h}" fill="${fill}"><col><text value="${city}" fill="${ink}" /><text value="10:30" /></col><text value="${price}" /></row>`
const RESULTS = `<gui version="0.4.4" name="Results">
  <tokens><color name="amber" value="#D99A32" /><color name="teal" value="#0E625E" /><color name="ink" value="#111111" /><color name="paper" value="#FFFFFF" /></tokens>
  <components><component id="pill" name="Pill"><row h="24"><text value="x" /></row></component></components>
  <col name="Screen" w="390">
    ${card('Paris', '$120', '$amber', '$ink')}
    ${card('Rome', '$90', '$amber', '$ink')}
    ${card('Oslo', '$310', '$teal', '$paper')}
    ${card('Kyiv', '$75', '$amber', '$ink', 82)}
    <row h="24"><text value="hand-built pill" /></row>
    <row h="24"><text value="another" /></row>
  </col>
</gui>
`
const TRIPS = `<gui version="0.4.4" name="Trips">
  <col name="Screen" w="390">${card('Lima', '$500', '$amber', '$ink')}</col>
</gui>
`

function open() {
  return query({ xml: RESULTS, documents: { 'results.guix': RESULTS, 'trips.guix': TRIPS }, primary: 'results.guix', assets: {} }, { dom })
}

describe('similar', () => {
  test('groups copies on every screen and works out the component: props, a variant axis, drift', () => {
    const result = open().similar()
    expect(result.covered).toBe(2)
    const cards = result.groups.find((group) => group.name === 'Flight card')!
    expect(cards.count).toBe(5)
    expect(cards.screens).toEqual(['results.guix', 'trips.guix'])
    expect(cards.props.map((prop) => prop.name)).toEqual(['title', 'price'])
    expect(cards.variants).toEqual([{
      name: 'tone',
      values: [
        { value: 'amber', count: 4, attrs: { fill: '$amber', 'text2.fill': '$ink' } },
        { value: 'teal', count: 1, attrs: { fill: '$teal', 'text2.fill': '$paper' } },
      ],
    }])
    expect(cards.drift).toEqual([{ attr: 'h', values: [{ value: '80', count: 4 }, { value: '82', count: 1 }], suggest: '80' }])
    // The column inside every card is part of the card, not its own group.
    expect(result.groups.some((group) => group.uses.some((use) => use.handle === '2.0.0'))).toBe(false)
  })

  test('a hand-built copy of a component is a swap, and a layer finds its own group', () => {
    const $ = open()
    const pills = $.similar({ minSize: 2 }).groups.find((group) => group.sameAs === 'pill')
    expect(pills?.uses.map((use) => use.handle)).toEqual(['2.4', '2.5'])
    expect($.similar({ like: { screen: 'trips.guix', handle: '0.0' } }).groups.map((group) => group.name)).toEqual(['Flight card'])
  })

  test('the text form names the group, its API, how to make it, and the coverage', () => {
    const lines = similarText(open().similar())
    expect(lines[0]).toBe('repeat:' + lines[0].slice(7, 11) + '  "Flight card"  ×5 on 2 screens  (5 layers each)')
    expect(lines).toContain('  props     title (text), price (text)')
    expect(lines).toContain('  variants  tone: amber ×4 | teal ×1')
    expect(lines).toContain('  drift     h 80 ×4 | 82 ×1 → 80')
    expect(lines.at(-1)).toMatch(/^covered 2 of 2 screens · \d+ groups?$/)
  })
})
