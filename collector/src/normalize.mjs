// @ts-check
/**
 * Turns one raw Sodexo menu response into a SafeBite menu snapshot.
 *
 * The output has exactly the shape of a `menus[]` entry in
 * data/uc-dining/uc-dining-expanded-export.json, so the importer treats the
 * seed export and a live collection the same way.
 *
 * Safety rules this file must keep (see data/uc-dining/README.md):
 * - `allergens: null` means Sodexo sent no allergen list. It is never turned into `[]`.
 * - `allergens: []` is "reported empty", which is NOT a promise the item is allergen-free.
 * - A missing nutrition value is `null`, never 0.
 * - Item ids identify one entry in one snapshot, not a recipe that lasts across days.
 */
import { sha256 } from './hash.mjs';

/**
 * The raw response, as the UC Dining site receives it from
 * api-prd.sodexomyway.net/v0.2/data/menu/{locationId}/{menuId}?date=YYYY-MM-DD
 *
 * @typedef {{ name?: string, groups?: RawGroup[] }} RawMeal
 * @typedef {{ name?: string, sortOrder?: number, items?: RawItem[] }} RawGroup
 * @typedef {Record<string, any>} RawItem
 */

/**
 * @typedef {{ value: number | null, unit: string | null, raw: string }} Nutrient
 * @typedef {{
 *   name: string | null, code: string | null, contains: boolean,
 *   parent: string | null, child: string | null
 * }} Allergen
 * @typedef {{
 *   meal_period: string | null, station: string | null, name: string | null,
 *   source_item_id: number | null, usable_item_id: string | null,
 *   description: string | null, ingredients: string | null, serving_size: string | null,
 *   allergens: Allergen[] | null,
 *   allergen_data_status: 'missing' | 'reported' | 'reported_empty_not_safety_verified',
 *   diets: Record<string, boolean>, nutrition: Record<string, Nutrient | null> | null,
 *   id: string, id_scope: string, suspected_placeholder: boolean
 * }} MenuItem
 * @typedef {{
 *   id: string, location_id: string, date: string, retrieved_at: string,
 *   source_updated_at: string | null, source_url: string, date_evidence: string,
 *   meal_periods: string[], item_count: number,
 *   availability: 'menu_entries_returned' | 'empty_response_reason_unknown',
 *   items: MenuItem[]
 * }} MenuSnapshot
 */

export const ITEM_ID_SCOPE = 'local snapshot entry; not an official recipe ID';
export const DATE_EVIDENCE = 'request_parameter; response does not repeat menu date';

/**
 * Nutrient name in the Sodexo response → [name in SafeBite, unit to assume
 * when the raw value has none]. Sodexo writes some values as "8g" and others
 * as a bare "17"; the bare ones get the conventional unit.
 *
 * @type {Array<[string, string, string]>}
 */
const NUTRIENTS = [
  ['calories', 'calories', 'kcal'],
  ['protein', 'protein', 'g'],
  ['carbohydrates', 'carbohydrates', 'g'],
  ['fat', 'fat', 'g'],
  ['saturatedFat', 'saturatedFat', 'g'],
  ['transFat', 'transFat', 'g'],
  ['sodium', 'sodium', 'mg'],
  ['cholesterol', 'cholesterol', 'mg'],
  ['dietaryFiber', 'dietaryFiber', 'g'],
  ['sugar', 'sugar', 'g'],
  ['addedSugar', 'addedSugar', 'g'],
  ['potassium', 'potassium', 'mg'],
  ['calcium', 'calcium', 'mg'],
  ['iron', 'iron', 'mg'],
  ['vitaminD', 'vitaminD', 'mcg'],
];

/**
 * Names Sodexo uses for filler rows that aren't food (for example a
 * "Have a Nice Day" line on a closed station). They are kept, but flagged so
 * the app can hide them.
 */
const PLACEHOLDER_NAMES = [/^have a nice day!?$/i, /^closed$/i, /^no service$/i, /^coming soon$/i];

/**
 * @param {unknown} value
 * @returns {string | null} trimmed text, or null for missing/blank values
 */
function text(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

/**
 * "8g" → { value: 8, unit: "g", raw: "8g" }; "17" → { value: 17, unit: <default> };
 * "" or missing → null (missing is not zero).
 *
 * @param {unknown} raw
 * @param {string} defaultUnit
 * @returns {Nutrient | null}
 */
export function parseNutrient(raw, defaultUnit) {
  const s = text(raw);
  if (s === null) return null;
  const match = s.match(/^(<\s*)?(\d+(?:\.\d+)?)\s*([a-zA-Zµ]+)?$/);
  if (!match) return { value: null, unit: null, raw: s };
  return { value: Number(match[2]), unit: match[3]?.toLowerCase() ?? defaultUnit, raw: s };
}

/**
 * Sodexo sends `contains` as the string "true"/"false"; older responses used booleans.
 *
 * @param {unknown} value
 */
function truthy(value) {
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

/**
 * @param {unknown} raw
 * @returns {{ allergens: Allergen[] | null, status: MenuItem['allergen_data_status'] }}
 */
export function normalizeAllergens(raw) {
  if (!Array.isArray(raw)) return { allergens: null, status: 'missing' };
  if (raw.length === 0) return { allergens: [], status: 'reported_empty_not_safety_verified' };
  const allergens = raw.map((a) => ({
    name: text(a?.name),
    code: text(a?.allergen ?? a?.code),
    contains: truthy(a?.contains),
    parent: text(a?.parentname ?? a?.parent),
    child: text(a?.child),
  }));
  return { allergens, status: 'reported' };
}

/**
 * @param {RawItem} raw
 * @returns {Record<string, Nutrient | null>}
 */
function normalizeNutrition(raw) {
  /** @type {Record<string, Nutrient | null>} */
  const nutrition = {};
  for (const [source, target, unit] of NUTRIENTS) nutrition[target] = parseNutrient(raw[source], unit);
  return nutrition;
}

/**
 * "2026-12-01T14:05:12.345Z" → "20261201T140512Z", for use inside ids.
 *
 * @param {string} iso
 */
export function compactTimestamp(iso) {
  return iso.replace(/[-:]/g, '').replace(/\.\d+/, '');
}

/**
 * @param {string} locationId SafeBite location id, e.g. "center-court"
 * @param {string} date service date, YYYY-MM-DD
 * @param {string} retrievedAt ISO timestamp of the response
 */
export function snapshotId(locationId, date, retrievedAt) {
  return `${locationId}_${date}_${compactTimestamp(retrievedAt)}`;
}

/**
 * @param {object} input
 * @param {unknown} input.raw parsed JSON body of the menu response
 * @param {string} input.locationId SafeBite location id
 * @param {string} input.date service date, YYYY-MM-DD
 * @param {string} input.retrievedAt ISO timestamp the response arrived
 * @param {string} input.sourceUrl the API URL the response came from
 * @returns {MenuSnapshot}
 */
export function normalizeMenu({ raw, locationId, date, retrievedAt, sourceUrl }) {
  if (!Array.isArray(raw)) {
    throw new Error(`Menu response for ${locationId} on ${date} is not a list of meals`);
  }
  const id = snapshotId(locationId, date, retrievedAt);
  /** @type {MenuItem[]} */
  const items = [];
  /** @type {string[]} */
  const mealPeriods = [];

  for (const meal of /** @type {RawMeal[]} */ (raw)) {
    const mealName = text(meal?.name);
    const groups = Array.isArray(meal?.groups) ? meal.groups : [];
    if (mealName && groups.some((g) => (g?.items?.length ?? 0) > 0) && !mealPeriods.includes(mealName)) {
      mealPeriods.push(mealName);
    }
    for (const group of groups) {
      for (const rawItem of group?.items ?? []) {
        const { allergens, status } = normalizeAllergens(rawItem.allergens);
        const name = text(rawItem.formalName);
        const sourceItemId = typeof rawItem.menuItemId === 'number' ? rawItem.menuItemId : null;
        items.push({
          meal_period: text(rawItem.meal) ?? mealName,
          station: text(rawItem.course) ?? text(group?.name),
          name,
          source_item_id: sourceItemId,
          // Sodexo sends 0 when it has no real id for the item.
          usable_item_id: sourceItemId && sourceItemId > 0 ? String(sourceItemId) : null,
          description: text(rawItem.description),
          ingredients: text(rawItem.ingredients),
          serving_size: text(rawItem.portionSize) ?? text(rawItem.portion),
          allergens,
          allergen_data_status: status,
          diets: {
            vegan: rawItem.isVegan === true,
            vegetarian: rawItem.isVegetarian === true,
            plant_based: rawItem.isPlantBased === true,
            mindful: rawItem.isMindful === true,
            swell: rawItem.isSwell === true,
          },
          nutrition: normalizeNutrition(rawItem),
          id: `${id}-${items.length}`,
          id_scope: ITEM_ID_SCOPE,
          suspected_placeholder: name !== null && PLACEHOLDER_NAMES.some((re) => re.test(name)),
        });
      }
    }
  }

  return {
    id,
    location_id: locationId,
    date,
    retrieved_at: retrievedAt,
    source_updated_at: null,
    source_url: sourceUrl,
    date_evidence: DATE_EVIDENCE,
    meal_periods: mealPeriods,
    item_count: items.length,
    availability: items.length > 0 ? 'menu_entries_returned' : 'empty_response_reason_unknown',
    items,
  };
}

/**
 * The parts of an item that describe the food, without the per-snapshot id.
 * Two items with the same content hash are the same food, as far as we can tell.
 *
 * @param {MenuItem} item
 */
export function itemContentHash(item) {
  const { id: _id, id_scope: _scope, ...content } = item;
  return sha256(content);
}

/**
 * Hash of everything that describes a menu's content: not its id, not when it
 * was fetched, and not the per-snapshot item ids. If today's collection of a
 * date hashes the same as the last one, nothing on that menu changed.
 *
 * @param {Pick<MenuSnapshot, 'location_id' | 'date' | 'meal_periods' | 'availability' | 'items'>} menu
 */
export function menuContentHash(menu) {
  return sha256({
    location_id: menu.location_id,
    date: menu.date,
    meal_periods: menu.meal_periods,
    availability: menu.availability,
    items: menu.items.map(itemContentHash),
  });
}
