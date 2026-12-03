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

describe('near copies', () => {
  // Trip rows: 3 built the same, 2 with a "Delayed" badge; 1 with another leading component.
  const row = (city: string, extra = '', lead = 'plane-icon') =>
    `<row name="Trip row" h="64" gap="8"><instance component="${lead}" /><col><text value="${city}" /><text value="10:30" /></col>${extra}</row>`
  const badge = '<row name="Badge" fill="$amber"><text value="Delayed" /></row>'
  const TRIPS = `<gui version="0.4.4" name="Trips">
  <components>
    <component id="plane-icon" name="Plane"><row w="20" h="20"><text value="✈" /></row></component>
    <component id="train-icon" name="Train"><row w="20" h="20"><text value="🚆" /></row></component>
  </components>
  <col name="Screen" w="390">
    ${row('Paris')}
    ${row('Rome')}
    ${row('Oslo')}
    ${row('Lima', badge)}
    ${row('Kyiv', badge)}
    ${row('Bern', '', 'train-icon')}
  </col>
</gui>
`
  const open = () => query(TRIPS, { dom })

  test('copies with an optional layer or another component join the group, as options and a slot', () => {
    const group = open().similar().groups.find((item) => item.name === 'Trip row')!
    expect(group.count).toBe(6)
    expect(group.exact).toBe(3)
    expect(group.uses.map((use) => use.exact)).toEqual([true, true, true, false, false, false])
    expect(group.booleans).toEqual([{ name: 'badge', on: 2 }])
    expect(group.slots).toEqual([{ name: 'plane-icon', components: ['plane-icon', 'train-icon'] }])
    expect(group.props.map((prop) => prop.name)).toEqual(['title'])
    expect(group.match).toBeGreaterThanOrEqual(0.8)
  })

  test('the text says how many are built the same, marks near copies, and lists options and the slot', () => {
    const lines = similarText(open().similar())
    expect(lines.find((line) => line.includes('"Trip row"'))).toContain('×6  (5 layers each, 3 built the same, 3 near')
    expect(lines).toContain('  options   badge (on in 2 of 6)')
    expect(lines).toContain('  slot      plane-icon: plane-icon | train-icon')
    expect(lines.some((line) => line.includes('make it   gui componentize repeat:') && line.includes('the 3 built the same'))).toBe(true)
  })

  test('a higher threshold keeps only copies built the same', () => {
    // The badge rows and the plain ones (the train row differs only in its component) stay apart.
    const counts = open().similar({ threshold: 1 }).groups.filter((item) => item.name === 'Trip row').map((item) => item.count)
    expect(counts.sort()).toEqual([2, 4])
  })
})
