# @dotgui/kit

**The dotgui toolkit in one package.** Everything required to take a `.gui` file
through its entire life — parse, validate, lint, score, pack — lives here, behind
one version and one install. Drawing is the one renderer's job,
[`@dotgui/render`](https://www.npmjs.com/package/@dotgui/render) (Rust); the kit
makes images through it.

```bash
bun add @dotgui/kit
```

---

## What it is

A `.gui` file is markup. On its own it's inert: bytes that mean nothing until
something can read them, check them, draw them, and judge them. `@dotgui/kit` is
that something — the **reference engine** for the format.

It is a **pure, deterministic library**. Same input → same output, every time.
There is **zero AI in this package.** The kit doesn't generate designs, guess
intent, or call a model. It executes the format's rules and nothing else. That
separation is deliberate (see *Where the AI lives* below).

If the format's *meaning* depends on it, it's in the kit. If it's a product built
*on top* of the format (exporters, hosted services, editors), it isn't.

---

## The lifecycle of a `.gui` file

The kit is organized around the life of a single file. Two paths:

### Write path — creating a file

```mermaid
flowchart TD
    A(["✍️ Author markup"]) --> V{"Validate · <code>/validate</code><br/><b>the only required step</b>"}
    V -->|"broken / illegal"| A
    V -->|"valid"| W["Write → .gui<br/><i>zip markup + assets</i>"]
    W --> Z(["📦 .gui package"])

    V -.->|"optional"| R["Rasterize · <code>/rasterize</code><br/><i>see it · or make preview.webp</i>"]
    R -.->|"optional preview"| W
    Z -.->|"optional · advisory · consumer decides policy"| S["Score · <code>/score</code><br/><i>quality report — kit takes no action.<br/>A low score is still a valid file.</i>"]

    style R stroke-dasharray: 5 5
    style S stroke-dasharray: 5 5
```

**Only validate is required.** Everything else is à la carte — a tool that just
needs to produce a `.gui` pulls `validate`, then writes valid markup (+ assets) to
a zip. Rasterize and score are capabilities you reach for *if you need them*, not
gates you must pass through.

1. **Validate** — *is this broken?* The one hard check. Illegal/unparseable markup
   can't be saved as a real `.gui` — fix it and retry. The format's equivalent of
   a browser rejecting malformed code.
2. **Write / pack** — bundle valid markup (+ assets) into a `.gui`. Minimal output
   needs nothing but valid markup. *(This package I/O — read/write/pack/unpack,
   asset add/rm, set-preview — is the kit's `package` surface: deterministic file
   operations every tool reuses. It currently lives in the CLI and is the next
   consolidation target; see ARCHITECTURE.md.)*
3. **Rasterize** *(optional)* — *what does it look like?* PNG, WebP or JPEG,
   and the package's `preview.webp`, drawn by the Rust renderer compiled to
   WebAssembly — no browser. See [rasterize](src/rasterize/README.md).

**Score is not a mandatory step in packing.** Packing a valid file never requires
a score. Score is a separate, read-only quality lens you can run on any valid file
— it returns a CCAC report (Clean · Consistent · Accessible · Comprehensible; all
local and zero-AI; Comprehensible scores how AI-ready the file is as semantics by
reach-coverage over its declared `role=` anchors) and **the kit itself takes no
action on it.**
A low score is still a valid, packable file. Think HTML *best-practice standards*
— advisory, not a parser error.

**What happens with the score is entirely the author's call.** The kit only
produces the number; the consuming tool decides the policy. A CLI might fail a
build below a threshold; the app might show a warning badge; a batch job might
auto-discard known-bad output; another tool might just log it and move on. The kit
hands you a measurement and stays out of the way — it never imposes a gate of its
own.

### Read path — consuming a file

```
.gui bytes  →  parse          .gui bytes  →  @dotgui/render
               ─────                         ──────────────
               /parser                       pixels: Node, native, <gui-canvas>
```

Parse resolves tokens, styles, and modes into a normalized model, for tools that
read or transform a design. Showing one is `@dotgui/render`'s: in a page,
`<gui-canvas>` (or `<gui-embed>` from `@dotgui/embed`); as a file, `/rasterize`.

---

## What's inside (subpath exports)

The root exports only the canonical **types**. Behaviour lives in subpaths, so a
consumer only bundles what it imports — import the parser and you don't pull in
the WASM renderer.

Each module has its own README with the full API, examples, and use cases —
linked below.

| Import | What it does | Docs |
|---|---|---|
| `@dotgui/kit` | canonical types for the format | [types](src/schema/README.md) |
| `@dotgui/kit/validate` | `validate(markup)` → schema errors, or clean | [validate](src/schema/README.md) |
| `@dotgui/kit/parser` | `parseXml(markup)` → resolved model (tokens/styles/modes resolved) | [parser](src/parser/README.md) |
| `@dotgui/kit/score` | `score(...)`, `scorePackage(...)` → CCAC report | [score](src/score/README.md) |
| `@dotgui/kit/package` | `unpack`/`pack` + read/edit a `.gui` in memory | [package](src/package/README.md) |
| `@dotgui/kit/lint` | `lintMarkup(...)` → idiom + content findings | [lint](src/lint/README.md) |
| `@dotgui/kit/autofix` | `autofixMarkup(...)` → deterministic repair | [autofix](src/autofix/README.md) |
| `@dotgui/kit/rasterize` | `rasterize`/`renderPreview` → image / `preview.webp`, via `@dotgui/render` | [rasterize](src/rasterize/README.md) |
| `@dotgui/kit/edit` | layer ops (`insertAt`, `duplicateAt`, `moveTo`, `wrapAt`, `unwrapAt`, `removeAt`, `elementAt`/`pathOf`), tokens (`addToken`, `setTokenValue`, `renameToken`, `declareModes`), styles (`renameTextStyle`, `renamePaintStyle`), `createComponent` — on a DOM `Document` with selectors (browser, happy-dom) | [edit](src/edit/index.ts) |
| `@dotgui/kit/query` | jQuery for `.gui`: `const $ = query(pkg)`, then `$('instance', { of: 'button' }).set({ radius: 12 })`, then `$.save()` (lint-checked, all or nothing). Also the pieces it's built on: the read commands, the ops (`runOp`/`runOps`), `pendingSave`, and the semantic diff (`describeSnapshots`). In Node, pass a DOM with selectors (happy-dom) | [spec](src/query/SPEC.md) · [cheat sheet](src/query/CHEATSHEET.md) |
| `@dotgui/kit/diff` | `diffLines`, `diffHunks`, `countChanges` → line diffs of markup | [diff](src/diff/index.ts) |

### Examples

```ts
import { validate } from '@dotgui/kit/validate'
import { unpack } from '@dotgui/kit/package'
import { rasterize } from '@dotgui/kit/rasterize'
import { score } from '@dotgui/kit/score'

const result    = validate(markup)                                // legal?
const { image } = await rasterize(unpack(bytes), { format: 'png' })  // what does it look like?
const report    = score(markup)                                   // how good is it?
```

---

## Optimizer (injected) & rasterizer (default in-kit)

- **`optimize`** (Clean's diff signal) — **injected**. The optimizer is a
  separate, not-yet-stable package, so the kit doesn't depend on it. Pass it into
  `score`:

  ```ts
  import { optimize } from 'gui-optimizer'
  score(markup, { optimize })   // Clean scored fully
  score(markup)                 // Clean reported NA — absent with a reason, never faked
  ```

- **rasterizer** (→ PNG / WebP / JPEG, `preview.webp`) — **shipped**. Drawn by
  `@dotgui/render`, the Rust renderer compiled to WebAssembly: no browser, same
  pixels on every machine. A document the renderer refuses gets a placeholder
  `preview.webp` and a console error, never a hard failure. Full design:
  [rasterize](src/rasterize/README.md).

The kit stays pure and light; heavy or
volatile machinery is the consumer's choice.

---

## Where the AI lives (spoiler: not here)

AI — when it's involved at all — lives at **one place only: authoring the
markup.** And authoring is author-agnostic: the `.gui` can be written by an AI
agent *or* by a human using tools (the CLI, the app, an editor). The kit sits
entirely downstream and never knows, or cares, which one produced the file.

```mermaid
flowchart LR
    AI(["🤖 AI agent<br/>(host + skill)"]) --> M["✍️ .gui markup"]
    H(["🧑 Human<br/>(CLI / app / editor)"]) --> M
    M --> K["@dotgui/kit<br/><i>deterministic · no AI</i><br/>validate → rasterize → pack"]
    K -.->|"advisory"| S["score · quality report"]
```

Everything to the right of the markup is pure and deterministic. Keeping the kit
AI-free means its behaviour is reproducible and testable, and the quality report
means the same thing no matter who — or what — wrote the file. The agent (or
person) generates; the kit just runs the rules.

---

## Who consumes it

Everything that touches `.gui` files is a thin consumer of this one engine:

| Consumer | Uses | Role |
|---|---|---|
| `@dotgui/cli` | parser · validate · score · package · lint · autofix · rasterize | command-line workflow; the AI-free deterministic toolchain |
| `@dotgui/embed` | package · parser | `<gui-embed>` on any page, drawn by `@dotgui/render`'s `<gui-canvas>` |
| `gui-figma` | parser | Figma plugin (import/round-trip) |
| `dotgui-vscode` | (planned) validate | editor diagnostics |

Each one imports the kit and stops reimplementing the rules. A fix to the parser
or validator ships once, atomically, to all of them — no version cascade.

---

## Design principles

- **One package, one version.** The engine pieces are tightly coupled and move
  together. No internal version drift.
- **Subpath exports + tree-shaking.** Use one slice, ship one slice.
- **Sensible defaults.** The rasterizer works out of the box with no browser;
  the optimizer (unstable) is injected.
- **One renderer.** `@dotgui/render` (Rust) is the reference output, natively,
  in Node and in the browser. The kit holds no renderer of its own (see core's
  GOVERNANCE, *One renderer*).

See [`../ARCHITECTURE.md`](../ARCHITECTURE.md) for the full consolidation decision
and rationale.

## Releasing

Bump `version` in `package.json`, publish to npm, then release that same version. Tag that version and push the tag:

```sh
git tag -a vX.Y.Z -m "One-sentence summary of what changed.

Details…" && git push origin vX.Y.Z
```

The tag push runs [`.github/workflows/release.yml`](.github/workflows/release.yml),
which creates a GitHub Release titled `@dotgui/kit X.Y.Z` with the tag message as its notes
(`Co-Authored-By:` lines dropped; a lightweight tag uses the commit message).
Keep the first paragraph to one plain-English sentence: the dotgui.org release
banner shows the Release title plus that sentence. Tags containing `-`
(`v1.0.0-beta.1`) become prereleases, and a tag that already has a Release is
left alone.
