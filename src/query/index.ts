/**
 * @dotgui/kit/query — jQuery for .gui. Find layers, change every match, save once:
 *
 *   const $ = query(pkg)
 *   $('instance', { of: 'button' }).set({ radius: 12 })
 *   const { package: next } = $.save()      // lint-checked; all of it or nothing
 *
 * See SPEC.md (and CHEATSHEET.md, what an agent reads). Below `query()` are the
 * pieces it's built on, which hosts may use directly: a screen parsed with its
 * library (`Workspace`), handles ("4.0.2"), the read commands (text answers
 * sized for an agent), the ops (`runOp`/`runOps`), the lint check before a write
 * (`pendingSave`) and the semantic diff (`describeSnapshots`).
 *
 * Storage is the host's. Queries use CSS selectors, so in Node give a DOM that
 * has them (happy-dom) with `query(input, { dom })` or `configure({ dom })`; a
 * browser's own is used otherwise.
 */
export {
  Collection, query,
  type AttrValue, type Filters, type LayerInfo, type Pattern, type Query, type QueryInput, type QueryIssue,
  type QueryOptions, type QuerySource, type SaveResult, type Selector,
} from './query'
export {
  addedIssues, BOOLEAN_ATTRS, cmd, compactMarkup, configure, declarationBlocks, DECLARATION_TAGS, describe, DesignError,
  ELIDED, fail, findScreen, handleOf, inStyleOf, isDeclaration, LAYOUT_TAGS, layoutRoot, lint, newErrors, openScreen,
  openWorkspace, otherScreens, parse, parseFragment, pendingSave, prettyDocument, resolve, screenName, serialize, short,
  type DesignSource, type Pending, type Workspace,
} from './doc'
export {
  allTokens, componentsCommand, findCommand, hardcodedCommand, inspectCommand, mapCommand, outlineCommand, refsCommand,
  screensCommand, showCommand, stylesCommand, tokensCommand,
} from './read'
export { contextCommand } from './context'
export { componentsAcross, coverage, refsAcross, screensOf, tokensAcross } from './design'
export { normalizeOp, runOp, runOps, targets, type Op } from './ops'
export { componentize } from './componentize'
export { compareDocuments, describeSnapshots, screenLabel, type Snapshot } from './changes'
export { addProp, axesOf, componentIds, declaredComponent, makeVariants, propOwner, propsOf, removeProp, renameProp, switchVariant, type PropInfo, type PropType, type VariantLooks } from './components'
export { addIcons, type IconSource } from './system'
