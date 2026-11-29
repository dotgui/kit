import { describe, expect, test } from 'bun:test'
import { countChanges, diffHunks, diffLines } from './index'

describe('diff', () => {
  test('line diff with line numbers', () => {
    const lines = diffLines('a\nb\nc', 'a\nB\nc\nd')
    expect(lines.map((line) => `${line.type[0]}${line.text}`)).toEqual(['sa', 'rb', 'aB', 'sc', 'ad'])
    expect(lines[2]).toMatchObject({ newLine: 2, oldLine: undefined })
    expect(countChanges(lines)).toEqual({ added: 2, removed: 1 })
  })

  test('identical text has no hunks', () => {
    expect(diffHunks(diffLines('x\ny', 'x\ny'))).toEqual([])
  })

  test('hunks carry context and merge when close', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')
    const after = before.replace('line 3', 'LINE 3').replace('line 5', 'LINE 5').replace('line 17', 'LINE 17')
    const hunks = diffHunks(diffLines(before, after), 1)
    expect(hunks.length).toBe(2)
    expect(hunks[0].lines.map((line) => line.text)).toEqual(['line 2', 'line 3', 'LINE 3', 'line 4', 'line 5', 'LINE 5', 'line 6'])
  })
})
