// @ts-check
/**
 * Maps Sodexo allergen codes to the allergen ids the web app and the
 * `dietary_profiles.avoid` column use (see web/src/lib/labels.ts).
 *
 * Sodexo is not consistent about codes (both EGG and EGGS, SESAME and
 * SESAME_SEEDS appear), so every spelling seen so far is listed. A code that
 * isn't listed falls back to the allergen's display name in kebab-case, which
 * is the same rule the app uses for allergens a student types in themselves.
 */

/** @type {Record<string, string>} */
const CODE_TO_APP_ID = {
  EGG: 'eggs',
  EGGS: 'eggs',
  FISH: 'fish',
  GLUTEN: 'gluten',
  MILK: 'milk',
  PEANUT: 'peanuts',
  PEANUTS: 'peanuts',
  SESAME: 'sesame',
  SESAME_SEEDS: 'sesame',
  SHELLFISH: 'shellfish',
  SO: 'soy',
  SOY: 'soy',
  TREE_NUT: 'tree-nuts',
  TREE_NUTS: 'tree-nuts',
  WHEAT: 'wheat',
};

/**
 * @param {{ code?: string | null, name?: string | null }} allergen
 * @returns {string | null} the app's allergen id, or null if there is nothing to go on
 */
export function appAllergenId(allergen) {
  const code = allergen.code?.trim().toUpperCase();
  if (code && CODE_TO_APP_ID[code]) return CODE_TO_APP_ID[code];
  const name = allergen.name?.trim().toLowerCase();
  if (name) return name.replace(/\s+/g, '-');
  return code ? code.toLowerCase().replace(/_/g, '-') : null;
}
