/**
 * @dotgui/kit/rasterize — turn a `.gui` into an image with the dotgui renderer.
 *
 *   rasterize(pkg, { format })   general primitive → image bytes (or a reason)
 *   previewImage(pkg)            preview.webp bytes: lossy, size-capped (or a reason)
 *   renderPreview(pkg)           the packing helper → preview.webp, with a
 *                                placeholder + console warning when it fails
 *
 * Draws with `@dotgui/render` — the Rust renderer compiled to WebAssembly — so
 * no browser is involved: installed fonts are read from disk, Google fonts and
 * remote images are fetched, and the result is the same pixels on every
 * machine (core GOVERNANCE, *One renderer*).
 */
import { pack, type GuiPackage } from '../package'

/**
 * Accepted for compatibility with the headless-browser rasterizer this
 * replaced. Ignored: there is one renderer now.
 * @deprecated
 */
export type Engine = 'puppeteer-core' | 'puppeteer'
export type ImageFormat = 'webp' | 'png' | 'jpeg'

/** A minimal valid 1×1 WebP, embedded so the placeholder needs no encoder. */
const PLACEHOLDER_WEBP = new Uint8Array(
  Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'),
)

/**
 * Always true: rasterizing no longer needs a browser.
 * @deprecated
 */
export async function hasBrowser(_engine?: Engine): Promise<boolean> {
  return true
}

/**
 * Why a rasterize failed. `no-renderer`: `@dotgui/render` could not be loaded.
 * `render-failed`: the document did not draw. `no-browser` is kept for
 * compatibility and is never returned.
 */
export type RasterizeReason = 'no-browser' | 'no-renderer' | 'render-failed'

export interface RasterizeOptions {
  format?: ImageFormat   // default 'webp'
  scale?: number         // device pixels per document pixel, default 2
  /** @deprecated ignored */
  engine?: Engine
  /** Active mode per axis, e.g. `{ theme: 'dark' }` (RFC-0037). */
  mode?: Record<string, string>
  /** Fetch Google fonts and remote images. Default true. */
  network?: boolean
  /**
   * WebP only: encode lossy at this quality, 0–100. Left out, WebP is
   * lossless (the renderer's own encoding), as before.
   */
  quality?: number
  /**
   * Cap the image's width (and `maxHeight` its height) in pixels by drawing at
   * a smaller scale; never larger than `scale`. Left out, no cap.
   */
  maxWidth?: number
  maxHeight?: number
}

/**
 * What a package's preview.webp is drawn with. Lossy at 80 looks like the
 * lossless render at a thumbnail's size and is about a tenth of its bytes
 * (a 402-wide phone screen at 2×: ~600 KB lossless, ~50 KB at 80). Wide pages
 * draw at a smaller scale so the preview stays a thumbnail, not a print, and
 * no edge passes WebP's limit of 16383 px.
 */
export const PREVIEW_DEFAULTS = { format: 'webp', scale: 2, quality: 80, maxWidth: 1600, maxHeight: 16000 } as const satisfies RasterizeOptions

export interface RasterizeResult {
  /** Image bytes, or undefined when `reason` is set. */
  image?: Uint8Array
  reason?: RasterizeReason
  /** Why, when `reason` is `render-failed`. */
  error?: string
}

type Screenshot = typeof import('@dotgui/render/node').screenshot
let loaded: Promise<Screenshot | null> | undefined
/** The renderer, loaded once; null when it cannot be. */
function renderer(): Promise<Screenshot | null> {
  loaded ??= import('@dotgui/render/node').then((m) => m.screenshot).catch(() => null)
  return loaded
}

/**
 * Rasterize a `.gui` package to image bytes — its primary document, as a
 * package's preview shows it. Fails soft — returns a `reason` (never throws,
 * never a placeholder). Use `renderPreview` for the packing thumbnail with
 * placeholder behaviour.
 */
export async function rasterize(pkg: GuiPackage, opts: RasterizeOptions = {}): Promise<RasterizeResult> {
  const screenshot = await renderer()
  if (!screenshot) return { reason: 'no-renderer' }
  // A standalone document draws as itself; a package draws its primary
  // document against its library and assets.
  const input = pkg.standalone ? pkg.xml : pack(pkg)
  const format = opts.format ?? 'webp'
  const draw = (scale: number) => screenshot(input, {
    format,
    scale,
    page: pkg.standalone ? undefined : pkg.primary,
    mode: opts.mode,
    network: opts.network,
  })
  try {
    const scale = opts.scale ?? 2
    let shot = await draw(scale)
    // Too big: draw again at the scale that fits. The renderer reports the
    // document's size (at scale 1), known only once it has drawn.
    // Half a pixel under the cap, since the renderer rounds the image size up.
    const fit = Math.min(scale, ((opts.maxWidth ?? Infinity) - 0.5) / shot.width, ((opts.maxHeight ?? Infinity) - 0.5) / shot.height)
    if (fit < scale) shot = await draw(fit)
    if (format !== 'webp' || opts.quality === undefined) return { image: shot.image }
    return { image: (await toLossyWebp(shot.image, opts.quality)) ?? shot.image }
  } catch (error) {
    return { reason: 'render-failed', error: String((error as Error)?.message ?? error) }
  }
}

/** A package's preview.webp: lossy and size-capped (PREVIEW_DEFAULTS). Fails soft, like `rasterize`. */
export async function previewImage(pkg: GuiPackage, opts: Pick<RasterizeOptions, 'scale' | 'mode' | 'network' | 'quality'> = {}): Promise<RasterizeResult> {
  return rasterize(pkg, { ...PREVIEW_DEFAULTS, ...opts })
}

// ── Lossy WebP ──
// The renderer's WebP is lossless (the Rust image crate has no lossy
// encoder), so lossy WebP is re-encoded here with libwebp built for WASM
// (@jsquash/webp): decode the renderer's lossless image, encode at `quality`.

interface Codec {
  decode: (bytes: ArrayBuffer) => Promise<{ data: Uint8ClampedArray; width: number; height: number }>
  encode: (image: { data: Uint8ClampedArray; width: number; height: number }, options: { quality: number }) => Promise<ArrayBuffer>
}
let codec: Promise<Codec | null> | undefined

/** libwebp, loaded once from the package's own .wasm files (no fetch, which Node can't do for files); null when it can't be. */
function webpCodec(): Promise<Codec | null> {
  codec ??= (async () => {
    const [{ readFileSync }, { createRequire }, path] = await Promise.all([import('node:fs'), import('node:module'), import('node:path')])
    const dir = path.dirname(createRequire(import.meta.url).resolve('@jsquash/webp/package.json'))
    const [encoder, decoder] = await Promise.all([import('@jsquash/webp/encode.js'), import('@jsquash/webp/decode.js')])
    // The encoder picks its SIMD build when the runtime has SIMD; hand it the matching module.
    const simd = readFileSync(path.join(dir, 'codec/enc/webp_enc_simd.wasm'))
    const encWasm = WebAssembly.validate(simd) ? simd : readFileSync(path.join(dir, 'codec/enc/webp_enc.wasm'))
    await encoder.init(await WebAssembly.compile(encWasm))
    await decoder.init(await WebAssembly.compile(readFileSync(path.join(dir, 'codec/dec/webp_dec.wasm'))))
    return { decode: decoder.default, encode: encoder.default } as unknown as Codec
  })().catch(() => null)
  return codec
}

/** Lossless WebP bytes re-encoded lossy; null when the encoder isn't available (the caller keeps the lossless bytes). */
async function toLossyWebp(lossless: Uint8Array, quality: number): Promise<Uint8Array | null> {
  const webp = await webpCodec()
  if (!webp) return null
  try {
    const pixels = await webp.decode(lossless.slice().buffer)
    const lossy = new Uint8Array(await webp.encode(pixels, { quality: Math.max(0, Math.min(100, quality)) }))
    return lossy.length < lossless.length ? lossy : lossless
  } catch {
    return null
  }
}

export interface PreviewResult {
  /** Real webp bytes, or the embedded placeholder on failure. */
  webp: Uint8Array
  /** True when `webp` is the placeholder rather than a real render. */
  placeholder: boolean
  reason?: RasterizeReason
}

export interface PreviewOptions {
  /** @deprecated ignored */
  engine?: Engine
  scale?: number
  /** Suppress the console warning emitted on fallback. */
  silent?: boolean
}

const ADVICE: Record<RasterizeReason, string> = {
  'no-browser': 'rasterizing failed — embedded a placeholder preview.webp.',
  'no-renderer':
    '@dotgui/render could not be loaded — embedded a placeholder preview.webp.\n' +
    '     • install it (`npm i @dotgui/render`); it is a dependency of the kit.',
  'render-failed': 'the document did not render — embedded a placeholder preview.webp.',
}

/**
 * The packing helper: render a `.gui` to `preview.webp` bytes. Always resolves to
 * usable bytes — the embedded placeholder (with a console warning) when the
 * document cannot be drawn, so packing never hard-fails.
 */
export async function renderPreview(pkg: GuiPackage, opts: PreviewOptions = {}): Promise<PreviewResult> {
  const { image, reason, error } = await previewImage(pkg, { scale: opts.scale })
  if (image) return { webp: image, placeholder: false }
  if (!opts.silent) console.warn(`⚠  dotgui: ${ADVICE[reason!]}${error ? `\n     ${error}` : ''}`)
  return { webp: PLACEHOLDER_WEBP, placeholder: true, reason }
}
