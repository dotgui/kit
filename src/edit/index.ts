/**
 * @dotgui/kit/edit — small, structural edits to a parsed design: layers
 * (insert, duplicate, move, wrap, unwrap, remove), tokens (add, set, rename,
 * declare modes), styles (rename) and components (make one from a layer).
 *
 * Every function takes a standards DOM `Document` (or its elements) and
 * changes it in place; parsing and serializing are the caller's. Some use
 * `querySelector`, so use a DOM with selectors (a browser, happy-dom).
 * Shared by Popover's editor and `gui`'s edit commands.
 */
export {
  CONTAINER_TAGS, documentOrder, duplicateAt, elementAt, freshIds, insertAt, isAbsoluteParent, isContainer,
  moveTo, pathOf, positionOf, removeAt, topmostPaths, unwrapAt, wrapAt,
  type LayerPath, type WrapTag,
} from './layers'
export { addToken, declareModes, freshTokenName, renameToken, setTokenValue, tokenUses, TOKEN_NAME, type TokenType } from './tokens'
export { renamePaintStyle, renameTextStyle, type PaintStyleTag } from './styles'
export { createComponent } from './components'
