/**
 * @dotgui/kit/analyze — questions about the whole design, answered as data.
 *
 *   audit(ws)        every screen: raw values, drift, accessibility, unused
 *                    tokens, components a screen can't see; each finding with a
 *                    stable id, where it is, and the fix
 *   auditText(r)     the same as lines for an agent, ending "covered N of N screens"
 *   auditCheck(r,…)  which findings remain (a fix is done when it's gone)
 *
 *   similar(ws)      layers built the same way, grouped, with the component each
 *                    would become: props, variant axes, drift, or an existing match
 *
 *   values(ws)       every colour, type setting and spacing value by how it's used,
 *                    text and icons with what they sit on and the contrast
 *
 *   landmarks(ws)    per screen: status bar, header, back, tab bar, main action, sheet
 *   flows(ws)        top-level screens vs deeper steps, and what doesn't fit
 *
 *   designMap(ws)    the whole design in about 60 lines (gui map --design)
 *
 * Deterministic and local: no rendering, no model. Works on a query Workspace
 * (`@dotgui/kit/query`), so it covers every screen the host's storage has.
 */
export { audit, auditCheck, auditText, AUDIT_CATEGORIES, type AuditCategory, type AuditOptions, type AuditResult, type AuditUse, type Finding } from './audit'
export { similar, similarText, type SimilarAxis, type SimilarBoolean, type SimilarDrift, type SimilarSlot, type SimilarGroup, type SimilarOptions, type SimilarProp, type SimilarResult, type SimilarUse } from './similar'
export { values, valuesText, type ColourRole, type ColourUse, type SpacingUse, type TypeUse, type ValuesPart, type ValuesResult } from './values'
export { flows, flowsText, landmarks, landmarksText, screenLandmarks, type Evidence, type FlowScreen, type FlowsResult, type Landmark, type LandmarkKind, type ScreenLandmarks } from './flows'
export { designMap } from './map'
export { resolve, resolveText, type Resolution, type ResolveCandidate, type ResolveResult } from './resolve'
