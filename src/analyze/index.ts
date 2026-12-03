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
 * Deterministic and local: no rendering, no model. Works on a query Workspace
 * (`@dotgui/kit/query`), so it covers every screen the host's storage has.
 */
export { audit, auditCheck, auditText, AUDIT_CATEGORIES, type AuditCategory, type AuditOptions, type AuditResult, type AuditUse, type Finding } from './audit'
export { similar, similarText, type SimilarAxis, type SimilarDrift, type SimilarGroup, type SimilarOptions, type SimilarProp, type SimilarResult, type SimilarUse } from './similar'
