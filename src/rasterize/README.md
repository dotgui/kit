# `@dotgui/kit/rasterize`

Turns a `.gui` into a bitmap — most importantly the `preview.webp` embedded when
packing, but also PNG/JPEG for `gui render`.

## How it works

```
.gui → @dotgui/render (Rust, compiled to WebAssembly) → png / webp / jpeg
```

The kit draws with the dotgui renderer — the same Rust code as the native
renderer, run as WebAssembly in Node or Bun. There is no browser: no Chromium to
find or download, and the same pixels on every machine. Installed system fonts
are read from disk; Google fonts and remote images are fetched over the network
(pass `network: false` to stay offline).

```ts
import { previewImage, rasterize, renderPreview } from '@dotgui/kit/rasterize'

const { image, reason } = await rasterize(pkg, { format: 'png', scale: 2 })
const preview = await previewImage(pkg)                 // preview.webp bytes, or a reason
const { webp, placeholder } = await renderPreview(pkg)   // for packing
```

- **`rasterize(pkg, { format, scale, mode, network })`** — fails soft: returns
  image bytes or a `reason` (`no-renderer`, `render-failed`, with an `error`).
  A package draws its primary document against its library and assets.
  `quality` (WebP only) encodes lossy; `maxWidth`/`maxHeight` cap the image in
  pixels by drawing at a smaller scale.
- **`previewImage(pkg)`** — `preview.webp` as every tool should write it:
  `PREVIEW_DEFAULTS`, lossy at quality 80, 2×, at most 1600 px wide and 16000
  tall. Fails soft like `rasterize`.
- **`renderPreview(pkg)`** — the same preview, always as usable bytes: the
  render, or a 1×1 placeholder with a console warning, so packing never fails.

The renderer's WebP is lossless (about 600 KB for a phone screen at 2×); with
`quality`, the kit re-encodes it lossy with libwebp built for WASM
(`@jsquash/webp`), about a tenth of that. If that encoder can't load, the
lossless bytes come back instead. JPEG is drawn on white, since it has no
transparency.

## Migrating from the headless-browser rasterizer

Up to kit 0.4.0 this module drove a Chromium with `puppeteer`. The `engine`
option, `hasBrowser()`, `DOTGUI_PUPPETEER` and `DOTGUI_RENDER_BUNDLE` are kept
so callers keep compiling, and do nothing: there is one renderer now (core
GOVERNANCE, *One renderer*). `puppeteer-core` is no longer a dependency.
