# dotgui query — cheat sheet

jQuery for `.gui` files. Find layers, change every match, save once. Full spec: [SPEC.md](SPEC.md).

## Find

`$(selector, filters)`: either part may be left out.

- **selector:** a tag (`text` `row` `col` `frame` `grid` `stack` `group` `instance` `img` `rect` …), `'any'`, CSS (`'instance[component=button]'`, `'row > text'`), `'#id'`, or a handle from an outline (`'2.1.0'`)
- **filters:**
  - `name` `text` `role`
  - `of` (component)
  - `props: { label: 'Go' }` (instance props)
  - `uses` (a token like `'$primary'`, or a style like `'Body'`)
  - `fill` `stroke`
  - `has: ['instance', { of: 'icon' }]`
  - `screen` (a name, or `'all'`)
  - `where: (el) => bool`
- **values:** exact (names and text ignore case), `'Card*'`, `/re/`, `['a', 'b']`

```js
$('instance', { of: 'button', props: { label: 'Checkout' } })
$('text', { text: '$*' })
$('col', { name: 'Card*' })
$('text', { uses: 'Title', screen: 'all' })
```

**Moving around:** `.find` `.children` `.parent` `.closest` `.siblings` `.next` `.prev` `.filter` `.not` `.first()` `.last()` `.eq(i)` `.end()`

## Read

- `.count()`
- `.attr('fill')` gives the raw value; `.value('fill')` gives it resolved
- `.text()`, `.handles()`, `.info()`
- `.markup({ depth })`, `.inspect()`, `.outline({ depth })`
- Design-wide: `$.outline()` `$.map()` `$.screens()` `$.tokens()` `$.styles()` `$.components()` `$.refs('$primary')` `$.hardcoded()` `$.context('make the cards rounder')`

## Change (every match; chains)

```js
.set({ radius: 12, fill: '$surface' })     // .gui attribute names; null removes one
.set({ value: (old) => old.toUpperCase() }) // a function gets (old, i)
.text('Pay now')                            // text layers; an instance's text is a prop: .set({ label })
.remove()
.duplicate()                                // returns the copies
.append(markup | $sel)   .prepend(…)   .before(…)   .after(…)
.appendTo(target)   .prependTo(target)      // moves
.replaceWith(markup)                        // returns the new layers
.wrap('row')   .unwrap()                   // return the wrapper / the children
.tokenize('#6B7280', 'muted')               // raw value → $muted in these layers
.componentize('Card')                       // the first becomes a component, the rest its instances; returns them
```

Design-wide:

```js
$.token('primary', '#1D4ED8')       // add or change one (a library token changes everywhere)
$.rename('$surface', '$canvas')     // a token, style or component, and every use
$.tokenize('#6B7280', 'muted')      // across the screen
$.screen('settings')                // a $ for another screen; same save
$.promote('card')                   // a component, $token or style → the library, with what it uses
$.autoTokenize({ near: 24 })        // raw colours → the tokens that have them, every screen
```

Design system on a selection:

```js
$('col', { name: 'Card*', within: 'all' }).componentize('Card')   // across screens → the library
$('row', { name: 'Promo*' }).swap('banner')                       // hand-built copies → instances, content as props
```

Components:

```js
$.component('button').find('row').set({ radius: 12 })        // edit the body: every instance follows
$.component('card').addProp('badge', '#card-badge', { bind: 'visible' })
$.component('card').renameProp('title', 'heading')            // instances on every screen follow
$.component('button').variants({ state: ['default', 'disabled'] }, { 'state=disabled': { fill: '$grey' } })
$('instance', { of: 'button' }).variant({ state: 'disabled' }).props({ label: 'Wait' })   // real names only
$.addIcons([{ id: 'icon-search', src: 'assets/icons/search.svg' }], { color: '$ink' })
```

Markup you insert is checked: a wrong component or prop name fails with the real ones.

Questions about the whole design (data, every screen):

```js
$.audit({ only: ['a11y', 'drift'] })   // findings with ids, where, and the fix
$.similar()                            // repeated layouts → props, variants, drift
$.values()                             // colours, type, spacing by how they're used
$.flows()  ·  $.landmarks()            // top-level vs deeper screens; header, back, tab bar
$.map({ design: true })                // the whole design in ~60 lines
$.resolve('header, card, tab bar')     // needs → matched · possible · missing (with the role)
```

## Check and save

- `$.diff()` lists the pending changes in plain words.
- `$.check()` lists the lint errors they add.
- `$.save()` lint-checks everything and writes all of it, or nothing.

Nothing is written before `save`.

## Rules

- **A selection holds the layers themselves.** Earlier edits never make it point somewhere else.
- **Selecting nothing is a warning; changing nothing fails,** and says what's there.
- **Handles (`'2.1'`) work only until the first change.** After that, select by name, text or component, or keep the selection in a variable.
- **If a change fails, nothing is kept.** Fix the line and run again.
- **Name layers by what the request says** (text, name, component). Look (`$.outline()`) only when you can't.

## Examples

```js
// Rename a button's label
$('instance', { props: { label: 'Checkout' } }).set({ label: 'Pay now' })

// Every price in the brand colour, then make it a token
$('text', { text: '$*' }).set({ fill: '#2563EB' }).tokenize('#2563EB', 'price')

// Add a card from an existing one
const card = $('col', { name: 'Card 2' }).duplicate().set({ name: 'Card 3' })
card.find('text').eq(0).text('Hat')
card.find('text').eq(1).text('$30')

// Same change on every screen
$('text', { uses: 'Title', screen: 'all' }).set({ fill: '$primary' })

// Restructure
$('text', { name: 'Subtitle' }).remove()
$('instance', { of: 'button' }).prependTo($('col', { name: 'Screen' }))

// Repeated layers become one component
$('col', { name: 'Card*' }).componentize('Card')

$.save()
```
