# `@dotgui/kit/query` — spec

**Status: Built (first version)** · 2026-12-03 · code: [query.ts](query.ts), tests: [query.test.ts](query.test.ts). The CLI runs it: `gui run`, and filters on the simple commands.

jQuery for `.gui`. Select layers with one call, `$(selector, filters)`, then change every match with short, chainable methods. Finding, reading, changing, checking and saving all happen through one `$`.

It's the one API that every host uses:
- **Apps** (Popover, Pixelog) import it.
- **The `gui` CLI** wraps it: simple commands for one-shot edits, and `gui run` for a few lines.
- **AI agents** learn it from [CHEATSHEET.md](CHEATSHEET.md), about 1,000 tokens.

## Contents

- [Why](#why)
- [The model](#the-model)
- [Opening a design](#opening-a-design)
- [Selecting](#selecting)
- [Moving around](#moving-around)
- [Reading](#reading)
- [Changing](#changing)
- [Design-wide](#design-wide)
- [Checking and saving](#checking-and-saving)
- [Errors and warnings](#errors-and-warnings)
- [What each answer looks like](#what-each-answer-looks-like)
- [How the CLI uses it](#how-the-cli-uses-it)
- [Coverage: today's ops → query](#coverage-todays-ops--query)
- [Module layout](#module-layout)
- [Not in this version](#not-in-this-version)
- [Open questions](#open-questions)

## Why

The same 8 everyday edits, measured on the shop fixture, comparing today's CLI with query (benchmark of 2026-12-03, query side projected):

| | Today | Query |
|---|---|---|
| Calls (round trips to the model) | 18 | 13 (−28%) |
| Cross-screen edit ("titles on every screen") | 3 calls | 1 line |
| Add a card, then edit the copy | 3 calls (must look up the new handle) | 1 script |
| Tokens written | 264 | 264 |

The gains:
- **Fewer round trips.** Query finds by name, text, component or token, so it doesn't need a handle lookup first.
- **No wrong-layer edits.** A selection holds the layers themselves, not position numbers.
- **Edits across screens in one line.**
- **One API for every host.**

For a simple one-off edit, it's about the same as today.

## The model

Kept from jQuery (and from fiquery):
- **Collections.** `$(…)` returns a collection. Setters change every layer in it and return it, so calls chain. Getters read the first layer, or all of them where noted.
- **Callbacks.** `.each((layer, i) => …)`. A function given as a value receives `(old, i)` and returns the new value.
- **The stack.** Moving around returns a new collection, and `.end()` steps back to the one before.
- **Selecting nothing is a warning; changing nothing fails.** A change on an empty selection fails, naming the search and what the searched screens do have, so a script never reports work that didn't happen.

Different from jQuery, because a `.gui` is a file and not a live page:
- **Nothing is written until `$.save()`.** Every change happens on an in-memory copy. `save` lint-checks the whole result and writes all of it, or none of it.
- **Synchronous.** No fonts or network to wait for, so there's no `await` (unlike fiquery).
- **Selections hold the layers themselves.** An insert or a removal elsewhere never moves them. Handles (`2.1.0`) are only computed when shown, so they're always current.
- **The format's own words.** Attribute names are `.gui`'s (`fill`, `radius`, `gap`, `p`, `w`). There are no aliases to learn, because the format is already short.

## Opening a design

```ts
import { query } from '@dotgui/kit/query'

const $ = query(input, options?)
```

| `input` | |
|---|---|
| `GuiPackage` | a package from `@dotgui/kit/package` (`unpack(bytes)`) |
| `string` | the markup of one `.guix` |
| `DesignSource` | the host's own storage: `{ screens(), markupOf(name), library?() }` |

| `options` | |
|---|---|
| `screen` | the screen `$` starts on. Default: the package's first (primary) document |
| `dom` | `{ DOMParser, XMLSerializer }` with CSS selectors. Needed in Node (happy-dom); a browser's own DOM is used otherwise |

`$` is bound to one screen. `$.screen('cart')` returns a `$` for another screen of the same design, sharing the same pending changes and the same `save`.

## Selecting

```ts
$(selector?, filters?)
```

**`selector`** is one of these:

| Form | Selects |
|---|---|
| a tag: `'text'`, `'row'`, `'instance'`, … | layers of that kind |
| `'any'` | every layer |
| a CSS selector: `'instance[component=button]'`, `'row > text'`, `'[fill="$primary"]'` | as in CSS. Tags are the kinds; attributes are the markup's |
| `'#id'` | the layer with that `id` (RFC-0046) |
| a handle: `'2.1.0'` | the layer at that path right now (from `outline` / `find`) |
| a layer or a collection | itself |

Only layers are searched: the screen's layout root and everything inside it. Declarations (tokens, styles, components) are reached through [design-wide](#design-wide) methods, and component bodies through `$('component', …)`.

**`filters`** answer what CSS can't say. Every one is optional:

| Filter | Matches |
|---|---|
| `name` | the layer's `name` |
| `text` | its words: a text layer's `value`, or the text anywhere inside a layer |
| `of` | instances of this component (id or name) |
| `props` | instance prop values: `{ label: 'Checkout', state: 'disabled' }` |
| `uses` | uses this token or style anywhere in its attributes: `'$primary'`, `'Body'` |
| `fill`, `stroke` | painted with this value: `'#6B7280'`, `'$surface'` |
| `role` | its `role` (RFC-0041) |
| `has` | contains a match: `['instance', { of: 'icon' }]` |
| `screen` | where to look: a screen name, or `'all'` for every screen |
| `where` | any test: `(layer) => boolean` |

Values match the same way for every filter:
- a plain value must match exactly, and names and text ignore case
- `'Card*'` uses wildcards
- `/regex/` is a regular expression
- `['a', 'b']` matches any of them

```ts
$('instance', { of: 'button', props: { label: 'Checkout' } })
$('text', { text: '$*' })                        // every price
$('col', { name: 'Card*' })
$('any', { fill: '#6B7280' })
$('text', { uses: 'Title', screen: 'all' })
$('row', { has: ['instance', { of: 'icon' }] })
$('component', { name: 'Button' })               // a component's body (screen, then library)
```

**Typos fail.** An unknown filter fails with the list of filters. An invalid CSS selector fails with the selector quoted back.

## Moving around

Each of these returns a new collection, and takes the same `(selector?, filters?)` to narrow it:

```
.find  .children  .parent  .parents  .closest  .siblings  .next  .prev
.filter  .not  .has  .is  .first()  .last()  .eq(i)  .slice(a, b)  .add(…)  .end()
```

```ts
$('row', { name: 'Header' }).find('text')
$('#price').closest('col', { name: 'Card*' })
$('col', { name: 'Card*' }).filter({ has: ['text', { text: 'Socks' }] })
```

## Reading

| Method | Returns |
|---|---|
| `.count()` | how many layers are selected |
| `.attr(name)` | the first layer's raw attribute (`'$surface'`, `'8'`) |
| `.value(name)` | the same, with its tokens resolved (`'#FFFFFF'`) |
| `.text()` | the first layer's words (a text layer's value; for a container, the words inside it) |
| `.handles()` | each layer's current handle: `['2.1', '2.2']` |
| `.info()` | data for each layer: `{ handle, screen, tag, name, text, attrs }` |
| `.markup({ depth?, full? })` | compact markup, one element per line (today's `show`) |
| `.inspect()` | the first layer with its values resolved (today's `inspect`) |
| `.outline({ depth? })` | the layer tree under each layer (today's `outline`) |
| `.toArray()` / `.each(fn)` / `.map(fn)` | the DOM elements |

Getters return data, and the text forms (`markup`, `inspect`, `outline`, and `$.outline()`, `$.map()`, `$.context()`, `$.refs()`, …) are strings written for an agent to read.

## Changing

Every change applies to each selected layer and returns the collection, so calls chain.

| Method | Does |
|---|---|
| `.set({ key: value })` | sets attributes. `null` removes one. A function value receives `(old, i)` |
| `.text(value)` | a text layer's words. On an instance it fails, pointing to its text prop |
| `.remove()` | deletes the layers |
| `.duplicate()` | copies each layer right after itself; **returns the copies** |
| `.append(x)` / `.prepend(x)` | puts `x` inside, last or first. `x` is markup or a collection, which moves |
| `.before(x)` / `.after(x)` | puts `x` beside |
| `.appendTo(t)` / `.prependTo(t)` | moves these layers into `t` |
| `.replaceWith(markup)` | swaps each layer for new markup; **returns the new layers** |
| `.wrap(tag?)` | wraps the layers together in a `col` (or `row`, `stack`); **returns the wrapper**. They must share a parent |
| `.unwrap()` | replaces each layer with its children; **returns the children** |
| `.tokenize(value, name)` | the raw value (`'#6B7280'`) becomes `$name` wherever it appears in these layers. The token is added if it's new |
| `.componentize(name)` | the first layer becomes a component, and the rest become its instances. Their differences become props, named by what they hold (title, price…); **returns the instances**. Copies on other screens: the component goes in the library and they're swapped onto it |
| `.swap(componentId)` | each layer becomes an instance of a component built the same way, its texts and images passed as props; what no prop carries is a warning. **Returns the instances** |

```ts
$('instance', { props: { label: 'Checkout' } }).set({ label: 'Pay now' })
$('col', { name: 'Card*' }).set({ radius: 12, fill: '#FFFFFF' })
$('text', { name: 'Subtitle' }).remove()
$('instance', { of: 'button' }).prependTo($('col', { name: 'Screen' }))
$('#list').append('<text value="Empty" text-style="Body" />')
$('col', { name: 'Card*' }).tokenize('#6B7280', 'muted')
$('col', { name: 'Card*' }).componentize('Card')
$('text', { text: '$*' }).set({ value: (old) => old.replace('$', '€') })

const card = $('col', { name: 'Card 2' }).duplicate().set({ name: 'Card 3' })
card.find('text').eq(0).text('Hat')
card.find('text').eq(1).text('$30')
```

Markup given to `append`, `replaceWith` and the like is parsed as a fragment. Text shortened by `.markup()` (`‹N chars›`) is refused, as it is today.

## Design-wide

| Method | Does |
|---|---|
| `$.tokenize(value, name)` | the same, across the whole screen |
| `$.token(name, value)` | adds or changes a colour, number or string token. A library token changes in the library, for every screen. Mode values: `$.token('surface', { 'theme-dark': '#000' })` |
| `$.rename(old, new)` | a token (`'$surface'`), component or style, and every use of it, in every screen |
| `$.tokens(filter?)` / `$.styles(filter?)` / `$.components(filter?)` | what's declared, with their uses |
| `$.refs(name)` | where a token, style or component is used, in every screen |
| `$.hardcoded()` | raw colours that could be tokens |
| `$.screens()` | the design's screens |
| `$.screen(name)` | a `$` for another screen (same changes, same save) |
| `$.promote(name)` | moves a component, token or style from the screens into the library, with the tokens, styles and components it uses; every screen's copy goes. Copies that differ fail |
| `$.autoTokenize({ near? })` | every raw colour a token visible on its screen already has becomes the token; `near` (0–441) takes close ones too |
| `$.audit(options)` · `$.similar(options)` · `$.values(options)` · `$.flows()` · `$.landmarks()` | `@dotgui/kit/analyze` on this design, as data |
| `$.outline({ depth? })` / `$.map()` | the screen at a glance |
| `$.context(request, { target?, allScreens? })` | what one request needs, in one answer, within a budget |

## Checking and saving

| Method | Does |
|---|---|
| `$.check()` | lint issues the pending changes **add**, across every screen they touch: `{ level, where, message, screen }` |
| `$.diff()` | the pending changes in plain words: `Card: radius 8→12 · 2.1` |
| `$.log()` | one line per change made so far: `set radius on 2 layers: 2.1, 2.2` |
| `$.save({ force? })` | lint-checks everything and writes all of it, or nothing. Returns `{ screens, library?, package?, markup?, log, warnings }`: the changed screens' markup, and the new package (for a package input) or markup (for a markup input). What was saved becomes the new starting point |
| `$.reset()` | drops the pending changes. Selections made before it are refused; select again |

`save` refuses when a change adds lint errors, and the errors are the answer. `force` writes anyway. A multi-screen design is saved together: the screens and the library, all or nothing. `query(input)` never changes `input` itself, so the host decides where the result goes.

A dry run is `$.diff()` plus `$.check()` without `$.save()`.

## Errors and warnings

- **Errors** are one line with a hint, never a stack trace. Examples: `.text() on instance 2.3: set its text prop with .set({ label: … })`, `unknown filter "nmae"; filters: name, text, of, …`.
- **A failed change stops the script, and nothing pending is kept.** The whole script is one unit, like `apply` today.
- **Warnings** don't stop anything. They cover a selection that matched nothing, an attribute this kit doesn't know, and a change that set a value to what it already was. `$.warnings()` lists them, and the CLI prints them.

## What each answer looks like

Written for an agent's context: short, with handles, and one line per change.

```
set label on 1 layer: 2.3
duplicated 2.2 → 2.3; set name on 2.3; text on 2.3.0; text on 2.3.1
warning: $('text', { name: 'Subtitel' }) matched nothing
saved; lint-checked, no new errors
```

## How the CLI uses it

Two ways in, with one engine underneath. Both give the same selectors, filters, answers and lint check.

**Simple commands** for one-shot edits. Each maps to one query call:

| CLI | Query |
|---|---|
| `gui find app.gui 'instance' --of button` | `$('instance', { of: 'button' }).info()` |
| `gui set app.gui 'col' --name 'Card*' radius=12` | `$('col', { name: 'Card*' }).set({ radius: 12 })` |
| `gui text app.gui '#title' "Hi"` | `$('#title').text('Hi')` |
| `gui remove app.gui 'text' --name Subtitle` | `$('text', { name: 'Subtitle' }).remove()` |
| `gui outline app.gui` | `$.outline()` |

Any filter can be given as a flag (`--name`, `--text`, `--of`, `--uses`, `--screen`).

**`gui run`** for anything longer, with the script as an argument or on stdin:

```bash
gui run app.gui <<'EOF'
const card = $('col', { name: 'Card 2' }).duplicate().set({ name: 'Card 3' })
card.find('text').eq(0).text('Hat')
EOF
```

`gui run` runs the script with only `$` in scope: no files, no network, no `require`. It prints the log and warnings, then saves.

## Coverage: today's ops → query

| Today (`gui …` / `apply` op) | Query |
|---|---|
| `outline`, `map`, `screens`, `context` | `$.outline()`, `$.map()`, `$.screens()`, `$.context()` |
| `find '<css>'`, `find -t`, `find -v` | `$(css)`, `$(…, { text })`, `$('any', { where })` / `{ fill }` |
| `show`, `inspect` | `.markup()`, `.inspect()` |
| `refs`, `tokens`, `styles`, `components`, `hardcoded` | `$.refs()`, `$.tokens()`, `$.styles()`, `$.components()`, `$.hardcoded()` |
| `set`, `text` | `.set()`, `.text()` |
| `replace` | `.replaceWith()` |
| `insert <parent> --at N`, `--after`, `--before` | `.append()` / `.prepend()` / `.children().eq(n).before()`, `.after()`, `.before()` |
| `delete`, `duplicate`, `move` | `.remove()`, `.duplicate()`, `.appendTo()` / `.prependTo()` |
| `wrap`, `unwrap` | `.wrap()`, `.unwrap()` |
| `tokenize <#hex> <name> [--in h]` | `$.tokenize(hex, name)`, or `$(…).tokenize(hex, name)` |
| `rename`, `token` | `$.rename()`, `$.token()` |
| `componentize --also` | `$(…).componentize(name)` |
| `apply [ops]` (all or nothing) | a script, saved once |
| `diff` (pending), `lint` | `$.diff()`, `$.check()` |

Every op today maps to a method, so nothing is lost. `gui diff <git ref>`, `undo` and the zip/folder handling stay in the CLI: they're storage, not query.

## Module layout

When this is built:
- **`@dotgui/kit/query`** holds `query()` and everything above. It's built on the pieces moved in today:
  - the op code in `edit/ops.ts` becomes the methods
  - `pendingSave` becomes `save`
  - `describeSnapshots` becomes `diff`
  - the read commands become `outline`, `markup`, `inspect`, `refs` and the rest
- **`@dotgui/kit/edit`** goes back to the low-level DOM helpers (layers, tokens, styles, components).
- **`@dotgui/kit/diff`** goes back to line diffs.

The `…Command` functions stay as internal helpers behind the text answers.

## Not in this version

- Layout checks (overflow, clipping, overlap) and before/after image comparison: they come with the renderer work, likely as `$.check({ layout: true })` and `$.render()`.
- `description` on screens, sections and props: the spec has to allow it first (an RFC).
- Finding repeated structures (`$.repeats()`, `.like()`).
- Editing library layers. The library stays read-only apart from token values, as today.
- An undo history. That belongs to the host; `$.reset()` covers the pending changes.

## Decisions

1. **The entry function is `query(design)`.**
2. **Component bodies are read-only for now.** `$('component', …)` finds them, and a change on one fails with a clear message.
3. **Handles work as selectors until the first change on that screen.** After that they're refused: "handles go stale after a change; select by name, text or component, or keep the selection in a variable".
4. **`.attr()` reads the first layer,** and adds a warning when the selected layers differ.
