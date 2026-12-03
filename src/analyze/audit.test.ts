import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from '../query/index'
import { auditCheck, auditText } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

const LIBRARY = `<gui version="0.4.4" name="Library">
  <tokens><color name="ink" value="#111827" /><color name="surface" value="#FFFFFF" /><color name="unused" value="#123456" /></tokens>
  <components><component id="chip" name="Chip"><row h="32"><text id="chip-label" value="x" fill="$ink" /></row></component></components>
</gui>
`
const screen = (name: string, body: string) => `<gui version="0.4.4" name="${name}" platform="ios">\n  <col name="Screen" w="390" fill="$surface" gap="8">\n${body}\n  </col>\n</gui>\n`
const HOME = screen('Home', `
    <row name="Buy" role="button" h="54" fill="#2563EB"><text value="Buy" fill="#FFFFFF" font-size="16" /></row>
    <row name="Save" role="button" h="54" fill="#2563EB"><text value="Save" fill="#FFFFFF" font-size="16" /></row>
    <row name="Go" role="button" h="54" fill="#2563EB"><text value="Go" fill="#FFFFFF" font-size="16" /></row>
    <row name="Next" role="button" h="50" fill="#2563EB"><text value="Next" fill="#FFFFFF" font-size="16" /></row>
    <text value="fine print" fill="#9CA3AF" font-size="10" />
    <row name="Close" role="button" w="24" h="24" />`)
const TRIPS = screen('Trips', `
    <instance component="trip-row" />
    <text value="Trips" fill="#111827" font-size="20" />`)
const DETAIL = `<gui version="0.4.4" name="Detail">
  <components><component id="trip-row" name="Trip row"><row h="40"><text value="Paris" fill="$ink" /></row></component></components>
  <col name="Screen" w="390" fill="$surface"><instance component="trip-row" /></col>
</gui>
`

function open() {
  return query({ xml: HOME, documents: { '01-home.guix': HOME, '02-trips.guix': TRIPS, '03-detail.guix': DETAIL }, primary: '01-home.guix', library: LIBRARY, assets: {} }, { dom })
}

describe('audit', () => {
  test('covers every screen and finds each kind of problem, with ids and handles', () => {
    const result = open().audit()
    expect(result.covered).toBe(3)
    const titles = result.findings.map((item) => item.title)
    expect(titles).toContain('trip-row is used on 02-trips.guix but declared only on 03-detail.guix')
    expect(titles).toContain('text at 10px ×1: below the 11px floor')
    expect(titles.some((title) => title.startsWith('text #9ca3af on #ffffff: 2.5:1'))).toBe(true)
    expect(titles).toContain('h 50 ×1 next to h 54 ×3 (row button): likely drift')
    expect(titles).toContain('tap target 24×24 ×1: under the minimum size')
    expect(titles).toContain('raw #ffffff ×4 on 1 screen = $surface')
    expect(titles).toContain('$unused is declared in the library and never used')
    const drift = result.findings.find((item) => item.category === 'drift')!
    expect(drift.uses).toEqual([{ screen: '01-home.guix', handle: '0.3' }])
    // Errors first.
    expect(result.findings[0].level).toBe('error')
  })

  test('ids are stable, --only narrows, and check says what remains', () => {
    const $ = open()
    const first = $.audit()
    expect($.audit().findings.map((item) => item.id)).toEqual(first.findings.map((item) => item.id))
    expect(new Set($.audit({ only: ['drift'] }).findings.map((item) => item.category))).toEqual(new Set(['drift']))
    const drift = first.findings.find((item) => item.category === 'drift')!
    $('row', { name: 'Next' }).set({ h: 54 })
    const after = auditCheck($.audit(), [drift.id])
    expect(after).toEqual({ remaining: [], resolved: [drift.id] })
    expect(auditCheck($.audit()).remaining.every((item) => item.level === 'error')).toBe(true)
  })

  test('the text form ends with the coverage line', () => {
    const lines = auditText(open().audit())
    expect(lines.at(-1)).toMatch(/^covered 3 of 3 screens · \d+ findings \(/)
  })
})

describe('audit repeats', () => {
  const card = (title: string, price: string) => `<col name="Card" radius="8" p="12"><text value="${title}" /><text value="${price}" /></col>`
  const SHOP = `<gui version="0.4.4" name="Shop">\n  <col name="Screen" w="390">\n    ${card('Sneakers', '$120')}\n    ${card('Socks', '$12')}\n    ${card('Hat', '$30')}\n  </col>\n</gui>\n`

  test('a repeated layout is a finding with the similar group id, and componentizing it resolves it', () => {
    const $ = query(SHOP, { dom })
    const group = $.similar().groups[0]
    const found = $.audit({ only: ['repeats'] }).findings
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      id: group.id.replace('repeat:', 'repeats:'),
      level: 'warn',
      title: '"Card" ×3 on 1 screen could be one component',
      fix: `gui componentize ${group.id} --name "Card" (gui similar 0.0 for its props and variants)`,
    })
    $('col', { name: 'Card' }).componentize('Card')
    expect(auditCheck($.audit({ only: ['repeats'] }), [found[0].id])).toEqual({ remaining: [], resolved: [found[0].id] })
  })
})
