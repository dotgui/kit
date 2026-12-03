import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { query } from '../query/index'
import { flowsText } from './index'

const window = new Window()
const dom = {
  DOMParser: window.DOMParser as unknown as typeof globalThis.DOMParser,
  XMLSerializer: window.XMLSerializer as unknown as typeof globalThis.XMLSerializer,
}

const tabBar = (active: string) => `<row role="tab-bar" h="72">${['Home', 'Search', 'Trips'].map((tab) =>
  `<col><img src="https://x.test/${tab}.svg" w="20" h="20" /><text value="${tab}" fill="${tab === active ? '$teal' : '$grey'}" /></col>`).join('')}</row>`
const screen = (title: string, body: string) => `<gui version="0.4.4" name="${title}">
  <col name="${title}" w="390" h="844">
    <row h="47"><text value="9:41" /></row>
    ${body}
  </col>
</gui>
`
const HEADER = (title: string, back = false) => `<row role="top-navigation-bar" h="52">${back ? '<img src="https://x.test/lucide/arrow-left.svg" w="22" h="22" />' : ''}<text value="${title}" /></row>`
const DESIGN = {
  '01-home.guix': screen('Home', `${HEADER('HOME')}<row role="button"><text value="Search flights" /></row>${tabBar('Home')}`),
  '02-search.guix': screen('Search', `${HEADER('SEARCH')}${tabBar('Search')}`),
  '03-results.guix': screen('Results', `${HEADER('RESULTS', true)}${tabBar('Search')}`),
  '04-seats.guix': screen('Seats', `${HEADER('SEATS', true)}${tabBar('Trips')}`),
  '05-trips.guix': screen('My Trips', `${HEADER('MY TRIPS')}`),
}

function open() {
  return query({ xml: DESIGN['01-home.guix'], documents: DESIGN, primary: '01-home.guix', assets: {} }, { dom })
}

describe('landmarks and flows', () => {
  test('landmarks: declared roles, the back icon, the active tab, the main action, the status bar by position', () => {
    const home = open().landmarks().screens[0]
    expect(home.landmarks.map((item) => `${item.kind} ${item.handle} ${item.how}`)).toEqual([
      'status-bar 0.0 position', 'header 0.1 role', 'primary-action 0.2 role', 'tab-bar 0.3 role',
    ])
    expect(home.landmarks.find((item) => item.kind === 'tab-bar')).toMatchObject({ tabs: ['Home', 'Search', 'Trips'], active: 'Home' })
    expect(open().landmarks().screens[2].landmarks.find((item) => item.kind === 'back')).toMatchObject({ handle: '0.1.0', how: 'icon' })
  })

  test('flows: top-level and deeper screens, and what does not fit', () => {
    const result = open().flows()
    expect(result.screens.map((item) => `${item.screen} ${item.kind} ${item.section ?? ''}`)).toEqual([
      '01-home.guix primary Home', '02-search.guix primary Search', '03-results.guix deep Search', '04-seats.guix deep Trips', '05-trips.guix primary Trips',
    ])
    expect(result.screens[2]).toMatchObject({ from: '02-search.guix', fromHow: 'same section, earlier in order' })
    expect(result.issues.map((issue) => `${issue.screen} ${issue.what}`)).toEqual([
      '03-results.guix a deeper step (it has a back control) shows the tab bar',
      '04-seats.guix a deeper step (it has a back control) shows the tab bar',
      '04-seats.guix shows Trips as the active tab, but follows 03-results.guix (Search)',
    ])
    expect(flowsText(result).at(-1)).toBe('covered 5 of 5 screens')
  })

  test('the audit reports navigation; the design map fits the whole design', () => {
    const $ = open()
    expect($.audit({ only: ['nav'] }).findings).toHaveLength(3)
    const map = $.map({ design: true }).split('\n')
    expect(map[0]).toBe('design    5 screens · 0 components · 0 tokens · 0 styles')
    expect(map).toContain('nav       top-level 01-home, 02-search, 05-trips · deeper 03-results, 04-seats · 3 issues (gui flows)')
    expect(map).toContain('  03-results  390×844 · "RESULTS" · back · tab Search')
    expect(map.at(-1)).toBe('covered 5 of 5 screens')
  })
})
