/**
 * calendar-names.js — accent-insensitive name matching for the results
 * calendar navigator (R6 user request: "names that would otherwise match
 * exactly (except for accents) are grouped together").
 *
 * AD DisplayNames drift between systems/encodings: "José Silva" vs
 * "Jose Silva", "Ó Briain" vs "O Briain". Fold a name to a matching key by
 * decomposing to NFD and stripping the combining diacritical marks
 * (U+0300–U+036F). Case is PRESERVED — the ask is accent-insensitivity
 * only, not case-folding ("JOSE" ≠ "Jose" here; they were never different
 * spellings of the same case pattern… and folding case would merge distinct
 * look-alikes the operator may rely on).
 *
 * Kept as a pure module so the jest ESM-probe pattern can pin it (JSX
 * components are not importable from node — same reason as chart-summary.js).
 */

/**
 * Accent-folded matching key for a name/label.
 * @param {string} s raw label (DisplayName / UserName / site·label chip text)
 * @returns {string} NFD-decomposed, combining-diacritics-stripped string
 */
export function foldNameKey(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * True when two labels are "the same name" for calendar grouping: they are
 * equal after accent folding (and non-empty).
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameName(a, b) {
  if (a == null || b == null || a === '' || b === '') return false;
  return foldNameKey(a) === foldNameKey(b);
}