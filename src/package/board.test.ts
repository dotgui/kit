import { describe, expect, test } from 'bun:test'
import { BOARD_GAP, boardPosition, resolveBoard, withBoardPosition, withoutBoardPosition, type BoardScreen } from './board'

const at = (name: string, x: number, y: number, w = 390, h = 844): BoardScreen => ({ name, position: { kind: 'placed', x, y }, w, h })
const free = (name: string, w = 390, h = 844): BoardScreen => ({ name, position: { kind: 'unplaced' }, w, h })
const xy = (board: ReturnType<typeof resolveBoard>) => board.boxes.map((b) => [b.x, b.y])

describe('resolveBoard (RFC-0058 test cases)', () => {
  test('no positions: one row, 100 apart', () => {
    expect(BOARD_GAP).toBe(100)
    expect(xy(resolveBoard([free('a'), free('b'), free('c')]))).toEqual([[0, 0], [490, 0], [980, 0]])
  })
  test('same position: the later one slides right', () => {
    const board = resolveBoard([at('a', 0, 0), at('b', 0, 0)])
    expect(xy(board)).toEqual([[0, 0], [490, 0]])
    expect(board.issues.map((i) => [i.code, i.name])).toEqual([['board-overlap', 'b']])
  })
  test('a chain of overlaps', () => {
    expect(xy(resolveBoard([at('a', 0, 0), at('b', 200, 0), at('c', 490, 0)]))).toEqual([[0, 0], [490, 0], [980, 0]])
  })
  test('unplaced join the row after the settled screens, at the top edge', () => {
    const board = resolveBoard([at('a', 0, 0, 390, 844), at('b', 0, 1000, 390, 600), free('c')])
    expect(xy(board)).toEqual([[0, 0], [0, 1000], [490, 0]])
    expect(board.issues).toEqual([])
  })
  test('half position is unplaced, with an issue', () => {
    const board = resolveBoard([at('a', 0, 0), { name: 'b', position: { kind: 'half' }, w: 390, h: 844 }])
    expect(xy(board)).toEqual([[0, 0], [490, 0]])
    expect(board.issues[0].code).toBe('board-half-position')
  })
  test('touching edges are valid', () => {
    const board = resolveBoard([at('a', 0, 0), at('b', 390, 0)])
    expect(xy(board)).toEqual([[0, 0], [390, 0]])
    expect(board.boxes.every((b) => b.kept)).toBe(true)
  })
  test('negative positions are kept', () => {
    expect(xy(resolveBoard([at('a', -500, -200), free('b')]))).toEqual([[-500, -200], [-10, -200]])
  })
})

describe('reading and writing the root position', () => {
  const doc = `<gui version="0.4.5" name="Home">
  <components><component id="c"><col x="5"><text value="x" /></col></component></components>
  <col w="390" gap="8">
    <row x="10" y="10"><text value="hi" /></row>
  </col>
</gui>`
  test('a root without x/y is unplaced; nested x/y is not the root', () => {
    expect(boardPosition(doc)).toEqual({ kind: 'unplaced' })
  })
  test('write keeps every other byte', () => {
    const placed = withBoardPosition(doc, 490, -20)
    expect(placed).toBe(doc.replace('<col w="390" gap="8">', '<col x="490" y="-20" w="390" gap="8">'))
    expect(boardPosition(placed)).toEqual({ kind: 'placed', x: 490, y: -20 })
    const moved = withBoardPosition(placed, 1000, 0)
    expect(boardPosition(moved)).toEqual({ kind: 'placed', x: 1000, y: 0 })
    expect(withoutBoardPosition(moved)).toBe(doc)
  })
  test('one axis is half', () => {
    expect(boardPosition('<gui version="0.4.5"><frame x="300" w="10" h="10" /></gui>')).toEqual({ kind: 'half' })
  })
  test('self-closing declarations before the root are skipped', () => {
    const xml = '<gui version="0.4.5"><fonts><font family="A" /></fonts><!-- <col x="1" y="1"> --><frame x="1" y="2" w="10" h="10" /></gui>'
    expect(boardPosition(xml)).toEqual({ kind: 'placed', x: 1, y: 2 })
  })
})
