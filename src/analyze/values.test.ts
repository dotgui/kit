import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from '../query/index'
import { valuesText } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

const HOME = `<gui version="0.4.4" name="Home">
  <tokens><color name="paper" value="#FFFFFF" /><color name="ink" value="#111111" /><color name="brand" value="#2563EB" /><color name="pale" value="#F3F4F6" /></tokens>
  <styles><text-style name="Body" font-size="16" font-weight="400" /></styles>
  <col name="Screen" w="390" fill="$paper" gap="8" p="16">
    <text value="Hello" fill="$ink" font-size="28" font-weight="700" />
    <col name="Card" fill="$pale" gap="6" p="12"><text value="On pale" fill="$paper" text-style="Body" /><text value="a" fill="$paper" text-style="Body" /><text value="b" fill="$paper" text-style="Body" /></col>
    <row name="Buy" role="button" fill="$brand" p="10"><text value="Buy" fill="$paper" text-style="Body" /></row>
    <rect w="2" h="40" fill="$ink" />
    <text value="fine" fill="#999999" font-size="11" />
    <text value="fine too" fill="#999999" font-size="11" />
  </col>
</gui>
`

describe('values', () => {
  test('colours by role, with what text sits on, and the notes worth acting on', () => {
    const { colours } = query(HOME, { dom }).values()
    const paper = colours.find((colour) => colour.colour === '$paper')!
    expect(paper.roles).toEqual({ body: 3, 'screen-bg': 1, 'on-action': 1 })
    expect(paper.on[0]).toMatchObject({ background: '#f3f4f6', ratio: 1.1, uses: 3 })
    expect(paper.notes.some((note) => note.startsWith('on #f3f4f6 1.1:1 ✗ unreadable'))).toBe(true)
    expect(colours.find((colour) => colour.colour === '$ink')!.roles).toEqual({ heading: 1, graphic: 1 })
    expect(colours.find((colour) => colour.colour === '$brand')!.roles).toEqual({ action: 1 })
    expect(colours.find((colour) => colour.colour === '#999999')).toMatchObject({ raw: true, notes: ['raw: make it a token', 'on #ffffff 2.8:1 ✗ unreadable (2.4, 2.5)'] })
  })

  test('type by role and style; spacing on and off the 4px scale', () => {
    const { type, spacing } = query(HOME, { dom }).values()
    expect(type.map((row) => [row.role, row.setting, row.uses, row.styles])).toEqual([
      ['heading', '28/700', 1, []],
      ['body', '16/400', 4, ['Body']],
      ['caption', '11/400', 2, []],
    ])
    expect(spacing.filter((item) => !item.onScale).map((item) => `${item.attr} ${item.value}`)).toEqual(['gap 6', 'p 10'])
  })

  test('the text form', () => {
    const lines = valuesText(query(HOME, { dom }).values())
    expect(lines[0]).toBe('colours')
    expect(lines).toContain('  gap     6* ×1  8 ×1')
    expect(lines.at(-1)).toBe('covered 1 of 1 screens')
  })
})
