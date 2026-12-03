// One layer, drawn on its own: an agent checks just what it changed, at a
// small scale, instead of a whole screen. The renderer draws the screen as
// usual (assets, library, fonts) and crops to the layer's box; `layerBounds`
// gives that box without drawing. The layer is marked by a data attribute on
// a copy of the screen's markup, so any element can be named by its handle.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pack, type GuiPackage } from '../package/index'

type EngineModule = typeof import('@dotgui/render/pkg/dotgui_renderer_wasm.js')

let loading: Promise<EngineModule | null> | null = null

/** The renderer's engine, loaded once; null when it isn't installed. */
async function engineModule(): Promise<EngineModule | null> {
  loading ??= (async () => {
    try {
      const module = await import('@dotgui/render/pkg/dotgui_renderer_wasm.js')
      const wasm = createRequire(import.meta.url).resolve('@dotgui/render/pkg/dotgui_renderer_wasm_bg.wasm')
      await module.default({ module_or_path: readFileSync(wasm) })
      return module
    } catch {
      return null
    }
  })()
  return loading
}

/** Installed font files, as the renderer's own Node entry finds them. */
function installedFonts(): string[] {
  const home = os.homedir()
  const dirs = process.platform === 'darwin'
    ? ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts']
    : process.platform === 'win32' ? ['C:\\Windows\\Fonts'] : ['/usr/share/fonts', '/usr/local/share/fonts', '/usr/share/fonts/truetype']
  return [...dirs, path.join(home, 'Library/Fonts'), path.join(home, '.local/share/fonts'), path.join(home, '.fonts')].flatMap((dir) => {
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter((name) => /\.(ttf|otf|ttc)$/i.test(name)).map((name) => path.join(dir, name)).filter((file) => {
      try { return statSync(file).isFile() } catch { return false }
    })
  })
}

const fetched = new Map<string, Promise<Uint8Array>>()
function fetchBytes(url: string): Promise<Uint8Array> {
  if (!fetched.has(url)) {
    // Google answers this user agent with TrueType, which the renderer reads.
    fetched.set(url, fetch(url, { headers: { 'User-Agent': 'ureq/3' } })
      .then(async (response) => (response.ok ? new Uint8Array(await response.arrayBuffer()) : new Uint8Array(0)))
      .catch(() => new Uint8Array(0)))
  }
  return fetched.get(url)!
}

export interface LayerOptions {
  /** The screen's markup with the layer marked `data-gui-target="1"` (the host marks it: it knows handles). */
  markup: string
  /** Device pixels per document pixel. Default 1: small, cheap for a model to read. */
  scale?: number
  /** Document pixels around the layer. Default 8. */
  padding?: number
  mode?: Record<string, string>
  network?: boolean
}

export interface LayerResult {
  image: Uint8Array | null
  /** The layer's box in the screen, in document pixels. */
  bounds: { x: number; y: number; w: number; h: number } | null
  reason?: 'no-renderer' | 'not-found' | 'render-failed'
  error?: string
}

/** Draws the marked layer of one screen of `pkg` (PNG), with its box. */
export async function renderLayer(pkg: GuiPackage, options: LayerOptions): Promise<LayerResult> {
  const module = await engineModule()
  if (!module) return { image: null, bounds: null, reason: 'no-renderer' }
  const engine = new module.Engine()
  try {
    engine.set_host_font_files(installedFonts())
    for (const [axis, value] of Object.entries(options.mode ?? {})) engine.set_mode(axis, value)
    // The package's assets and library, so the screen draws as it does whole.
    engine.load_package(pack(pkg))
    const xml = options.markup
    const network = options.network ?? true
    for (let round = 0; round < 8; round += 1) {
      const urls = network ? engine.missing_font_urls(xml, false) : []
      const files = engine.missing_font_files(xml, false)
      if (!urls.length && !files.length) break
      const got = await Promise.all(urls.map(fetchBytes))
      urls.forEach((url, index) => engine.set_asset(url, got[index]))
      for (const file of files) engine.set_asset(file, (() => { try { return new Uint8Array(readFileSync(file)) } catch { return new Uint8Array(0) } })())
    }
    if (network) {
      const urls = engine.missing_image_urls(xml, false)
      const got = await Promise.all(urls.map(fetchBytes))
      urls.forEach((url, index) => engine.set_asset(url, got[index]))
    }
    const box = engine.element_bounds(xml, 'data-gui-target', '1', false)
    if (!box) return { image: null, bounds: null, reason: 'not-found' }
    const bounds = { x: Math.round(box[0]), y: Math.round(box[1]), w: Math.round(box[2]), h: Math.round(box[3]) }
    const image = engine.screenshot_element_png(xml, 'data-gui-target', '1', options.scale ?? 1, options.padding ?? 8, false)
    return { image, bounds }
  } catch (error) {
    return { image: null, bounds: null, reason: 'render-failed', error: error instanceof Error ? error.message : String(error) }
  } finally {
    engine.free()
  }
}
