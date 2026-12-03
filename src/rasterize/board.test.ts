import { describe, expect, test } from 'bun:test'
import { layoutBoard, lintBoard } from './index'

const screen = (name: string, root: string) => `<gui version="0.4.4" name="${name}">${root}</gui>`

describe('layoutBoard / lintBoard (RFC-0058)', () => {
  test('measures hugging screens and finds overlap', async () => {
    const pkg = {
      xml: screen('A', '<col x="0" y="0" w="390" h="600" fill="#FFFFFF"><text value="A" /></col>'),
      primary: '01-a.guix',
      documents: {
        '01-a.guix': screen('A', '<col x="0" y="0" w="390" h="600" fill="#FFFFFF"><text value="A" /></col>'),
        // Hugs its content: shorter than 600, so placing it at y=500 overlaps A.
        '02-b.guix': screen('B', '<col x="0" y="500" w="390" p="24"><text value="B" /></col>'),
        '03-c.guix': screen('C', '<col w="200" h="100"><text value="C" /></col>'),
      },
      library: '<gui version="0.4.4"><col x="0" y="0" w="10"><text value="L" /></col></gui>',
      assets: {},
    }
    const board = await layoutBoard(pkg as any)
    expect(board).not.toBeNull()
    const [a, b, c] = board!.boxes
    expect([a.x, a.y, a.w, a.h]).toEqual([0, 0, 390, 600])
    expect(b.h).toBeLessThan(200)
    expect([b.x, b.y]).toEqual([490, 500])
    expect([c.x, c.y]).toEqual([980, 0])
    const issues = await lintBoard(pkg as any)
    expect(issues.map((i) => [i.code, i.file, i.level])).toEqual([
      ['board-position-on-library', 'library.guix', 'warn'],
      ['board-overlap', '02-b.guix', 'error'],
    ])
  })
  test('one document: no board issues', async () => {
    expect(await lintBoard({ xml: screen('A', '<col x="5" w="10"><text value="A" /></col>'), assets: {} } as any)).toEqual([])
  })
})
