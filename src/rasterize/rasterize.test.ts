import { describe, expect, test } from 'bun:test'
import { zipSync, strToU8 } from 'fflate'
import { PREVIEW_DEFAULTS, previewImage, rasterize, renderPreview } from './index'
import { unpack } from '../package'

const MAGIC: Record<string, number[]> = { png: [0x89, 0x50, 0x4e, 0x47], jpeg: [0xff, 0xd8, 0xff], webp: [0x52, 0x49, 0x46, 0x46] }

describe('rasterize with the Rust renderer', () => {
  test('a package draws to each format, with no browser', async () => {
    const pkg = unpack(zipSync({ 'design.guix': strToU8('<gui version="0.4.4"><col w="120" h="40" fill="#3B5BFD" /></gui>') }))
    for (const format of ['png', 'webp', 'jpeg'] as const) {
      const { image, reason } = await rasterize(pkg, { format, network: false })
      expect(reason).toBeUndefined()
      expect([...image!.slice(0, MAGIC[format].length)]).toEqual(MAGIC[format])
    }
  })

  test('a multi-document package draws its primary document against its library', async () => {
    const pkg = unpack(zipSync({
      '01-home.guix': strToU8('<gui version="0.4.4"><col w="80" h="80" fill="$primary" /></gui>'),
      'library.guix': strToU8('<gui version="0.4.4"><tokens><color name="primary" value="#FF0000" /></tokens></gui>'),
    }))
    const { image, reason } = await rasterize(pkg, { format: 'png', network: false })
    expect(reason).toBeUndefined()
    expect(image!.length).toBeGreaterThan(100)
  })

  test('a standalone document draws too', async () => {
    const pkg = unpack(strToU8('<gui version="0.4.4"><col w="40" h="40" fill="#00FF00" /></gui>'))
    expect((await rasterize(pkg, { format: 'png', network: false })).image).toBeDefined()
  })

  test('a document that does not draw fails soft, and the preview falls back', async () => {
    const pkg = unpack(strToU8('<gui version="9.9"><col /></gui>'))
    const r = await rasterize(pkg, { network: false })
    expect(r.reason).toBe('render-failed')
    const preview = await renderPreview(pkg, { silent: true })
    expect(preview.placeholder).toBe(true)
  })
})

/** A WebP's chunk kind (VP8 lossy, VP8L lossless, VP8X extended) and its size in pixels. */
function webpInfo(bytes: Uint8Array): { kind: string; width: number; height: number } {
  const kind = String.fromCharCode(...bytes.slice(12, 16)).trim()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (kind === 'VP8X') return { kind, width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) }
  if (kind === 'VP8L') {
    const bits = view.getUint32(21, true)
    return { kind, width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
  }
  return { kind, width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
}

/** A busy phone screen: gradients, text and many shapes, like a real preview. */
function busyScreen(width: number): string {
  const rows = Array.from({ length: 24 }, (_, i) =>
    `<row w="fill" h="56" gap="12" p="8" radius="12" fill="linear-gradient(${i * 15}deg, #${(0x3b5bfd + i * 0x0a1f3).toString(16).slice(-6)}, #F5F0E8)">` +
    `<ellipse w="40" h="40" fill="#${(0xff8800 + i * 0x1111).toString(16).slice(-6)}" /><text value="Row ${i} — a line of copy to draw" font-size="16" fill="#111827" /></row>`).join('')
  return `<gui version="0.4.4"><col w="${width}" h="1500" p="16" gap="8" fill="#FFFFFF">${rows}</col></gui>`
}

describe('preview.webp', () => {
  test('is lossy and a fraction of the lossless render', async () => {
    const pkg = unpack(zipSync({ 'design.guix': strToU8(busyScreen(402)) }))
    const lossless = (await rasterize(pkg, { format: 'webp', network: false })).image!
    const preview = (await previewImage(pkg, { network: false })).image!
    expect(webpInfo(lossless).kind).toBe('VP8L')
    expect(webpInfo(preview).kind).toBe('VP8')
    expect(webpInfo(preview)).toMatchObject({ width: 804, height: 3000 })
    expect(preview.length).toBeLessThan(lossless.length / 4)
    expect(preview.length).toBeLessThan(150_000)
  }, 60_000)

  test('a wide page draws at a smaller scale, within the cap', async () => {
    const pkg = unpack(zipSync({ 'design.guix': strToU8(busyScreen(1440)) }))
    const { width, height } = webpInfo((await previewImage(pkg, { network: false })).image!)
    expect(width).toBeLessThanOrEqual(PREVIEW_DEFAULTS.maxWidth)
    expect(width).toBeGreaterThan(PREVIEW_DEFAULTS.maxWidth - 10)
    expect(height).toBeLessThan(1700)
  }, 60_000)

  test('renderPreview packs the small preview too', async () => {
    const pkg = unpack(zipSync({ 'design.guix': strToU8(busyScreen(402)) }))
    const { webp, placeholder } = await renderPreview(pkg, { silent: true })
    expect(placeholder).toBe(false)
    expect(webpInfo(webp).kind).toBe('VP8')
  }, 60_000)
})
