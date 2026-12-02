// @ts-check
/**
 * Finds what changed between two snapshots of the same hall's menu for the
 * same date (for example, the menu for Friday as collected on Monday, then
 * again on Tuesday).
 *
 * Sodexo gives menu items no lasting id (menuItemId is 0), so an item in the
 * new snapshot is matched to the old one by meal period + station + name.
 * That is a heuristic: it can tell us "the Grill's Cheeseburger at lunch now
 * lists sesame", but not that the kitchen officially changed a recipe. When a
 * key appears more than once in either snapshot it is ambiguous, and those
 * items are skipped rather than guessed at.
 */

/**
 * The fields the comparison needs, from either a normalized item or a
 * `menu_items` row.
 *
 * @typedef {{
 *   id: string, meal_period: string | null, station: string | null, name: string | null,
 *   ingredients: string | null, allergens: Array<{ code: string | null, contains: boolean }> | null,
 *   content_hash: string, suspected_placeholder?: boolean
 * }} ComparableItem
 * @typedef {{
 *   change_kind: 'new_item' | 'ingredient_change' | 'allergen_change',
 *   previous_item_id: string | null, current_item_id: string,
 *   added_allergens: string[], before_content_hash: string | null, after_content_hash: string
 * }} ItemChange
 */

/** @param {string | null} s */
const norm = (s) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** @param {ComparableItem} item */
export function matchKey(item) {
  return `${norm(item.meal_period)}|${norm(item.station)}|${norm(item.name)}`;
}

/**
 * Allergen codes the item positively declares (contains === true). A missing
 * or empty list declares nothing, so it can never produce an "added allergen".
 *
 * @param {ComparableItem} item
 */
function declaredAllergens(item) {
  return new Set((item.allergens ?? []).filter((a) => a.contains === true && a.code).map((a) => /** @type {string} */ (a.code)));
}

/**
 * Groups items by match key, dropping placeholders and nameless rows.
 *
 * @param {ComparableItem[]} items
 */
function index(items) {
  /** @type {Map<string, ComparableItem[]>} */
  const byKey = new Map();
  for (const item of items) {
    if (item.suspected_placeholder || !norm(item.name)) continue;
    const key = matchKey(item);
    byKey.set(key, [...(byKey.get(key) ?? []), item]);
  }
  return byKey;
}

/**
 * @param {ComparableItem[]} previous items of the earlier snapshot
 * @param {ComparableItem[]} current items of the new snapshot
 * @returns {ItemChange[]}
 */
export function compareSnapshots(previous, current) {
  const before = index(previous);
  const after = index(current);
  /** @type {ItemChange[]} */
  const changes = [];

  for (const [key, currentMatches] of after) {
    if (currentMatches.length !== 1) continue; // ambiguous
    const [now] = currentMatches;
    const previousMatches = before.get(key);

    if (!previousMatches) {
      changes.push({
        change_kind: 'new_item',
        previous_item_id: null,
        current_item_id: now.id,
        added_allergens: [],
        before_content_hash: null,
        after_content_hash: now.content_hash,
      });
      continue;
    }
    if (previousMatches.length !== 1) continue; // ambiguous
    const [then] = previousMatches;
    if (then.content_hash === now.content_hash) continue;

    const had = declaredAllergens(then);
    const added = [...declaredAllergens(now)].filter((code) => !had.has(code)).sort();
    const base = {
      previous_item_id: then.id,
      current_item_id: now.id,
      before_content_hash: then.content_hash,
      after_content_hash: now.content_hash,
    };
    if (added.length > 0) {
      changes.push({ change_kind: 'allergen_change', added_allergens: added, ...base });
    } else if (norm(then.ingredients) !== norm(now.ingredients)) {
      changes.push({ change_kind: 'ingredient_change', added_allergens: [], ...base });
    }
    // Other differences (nutrition, description, serving size) are stored in
    // the new snapshot but aren't safety-relevant changes.
  }
  return changes;
}
