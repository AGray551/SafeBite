// Tests for the menu normalizer, run against a trimmed copy of a real
// Center Court response (test/fixtures/center-court-menu.json, 2026-12-01).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { appAllergenId } from '../src/allergens.mjs';
import {
  itemContentHash,
  menuContentHash,
  normalizeAllergens,
  normalizeMenu,
  parseNutrient,
} from '../src/normalize.mjs';

const raw = JSON.parse(await readFile(new URL('./fixtures/center-court-menu.json', import.meta.url), 'utf8'));
const input = {
  raw,
  locationId: 'center-court',
  date: '2026-12-01',
  retrievedAt: '2026-12-01T10:00:05.123Z',
  sourceUrl: 'https://api-prd.sodexomyway.net/v0.2/data/menu/38364002/150665?date=2026-12-01',
};

test('builds a snapshot in the seed export shape', () => {
  const menu = normalizeMenu(input);
  assert.equal(menu.id, 'center-court_2026-12-01_20261201T100005Z');
  assert.equal(menu.location_id, 'center-court');
  assert.equal(menu.date, '2026-12-01');
  assert.deepEqual(menu.meal_periods, ['Lunch', 'Dinner']);
  assert.equal(menu.availability, 'menu_entries_returned');
  assert.equal(menu.item_count, menu.items.length);
  assert.ok(menu.items.length > 0);
  // Same keys, same order, as the 2026-10-19 export so one importer handles both.
  assert.deepEqual(Object.keys(menu.items[0]), [
    'meal_period', 'station', 'name', 'source_item_id', 'usable_item_id', 'description',
    'ingredients', 'serving_size', 'allergens', 'allergen_data_status', 'diets', 'nutrition',
    'id', 'id_scope', 'suspected_placeholder',
  ]);
});

test('item ids are unique and scoped to the snapshot', () => {
  const menu = normalizeMenu(input);
  const ids = menu.items.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id.startsWith(`${menu.id}-`)));
});

test('maps a real item field by field', () => {
  const cookie = normalizeMenu(input).items.find((i) => i.name === 'Two White Chocolate Macadamia Cookies');
  assert.ok(cookie);
  assert.equal(cookie.meal_period, 'Lunch');
  assert.equal(cookie.station, 'Bliss');
  assert.equal(cookie.source_item_id, 0);
  assert.equal(cookie.usable_item_id, null, 'Sodexo id 0 means "no id"');
  assert.equal(cookie.serving_size, '2 cookies, 1.33 oz each');
  assert.equal(cookie.allergen_data_status, 'reported');
  assert.deepEqual(
    cookie.allergens?.find((a) => a.code === 'TREE_NUTS'),
    { name: 'Tree Nut', code: 'TREE_NUTS', contains: true, parent: null, child: 'Macadamia Nut' },
  );
  assert.deepEqual(cookie.diets, { vegan: false, vegetarian: true, plant_based: false, mindful: false, swell: false });
  assert.deepEqual(cookie.nutrition?.calories, { value: 337, unit: 'kcal', raw: '337' });
  assert.deepEqual(cookie.nutrition?.saturatedFat, { value: 8, unit: 'g', raw: '8g' });
  assert.equal(cookie.nutrition?.addedSugar, null, 'an empty string is missing, not zero');
});

test('keeps missing allergen data distinct from an empty list', () => {
  assert.deepEqual(normalizeAllergens(null), { allergens: null, status: 'missing' });
  assert.deepEqual(normalizeAllergens(undefined), { allergens: null, status: 'missing' });
  assert.deepEqual(normalizeAllergens([]), { allergens: [], status: 'reported_empty_not_safety_verified' });
  const reported = normalizeAllergens([{ allergen: 'MILK', name: 'Milk', contains: 'false' }]);
  assert.equal(reported.status, 'reported');
  assert.equal(reported.allergens?.[0].contains, false, 'the string "false" is not true');
});

test('parses nutrient strings without turning missing into zero', () => {
  assert.deepEqual(parseNutrient('185mg', 'mg'), { value: 185, unit: 'mg', raw: '185mg' });
  assert.deepEqual(parseNutrient('17', 'g'), { value: 17, unit: 'g', raw: '17' });
  assert.deepEqual(parseNutrient('0', 'g'), { value: 0, unit: 'g', raw: '0' });
  assert.deepEqual(parseNutrient('2.5g', 'g'), { value: 2.5, unit: 'g', raw: '2.5g' });
  assert.deepEqual(parseNutrient('<1g', 'g'), { value: 1, unit: 'g', raw: '<1g' });
  assert.deepEqual(parseNutrient('n/a', 'g'), { value: null, unit: null, raw: 'n/a' });
  assert.equal(parseNutrient('', 'g'), null);
  assert.equal(parseNutrient(null, 'g'), null);
});

test('an empty response is an empty snapshot, not an error', () => {
  const menu = normalizeMenu({ ...input, raw: [] });
  assert.equal(menu.availability, 'empty_response_reason_unknown');
  assert.equal(menu.item_count, 0);
  assert.deepEqual(menu.meal_periods, []);
});

test('rejects a response that is not a menu', () => {
  assert.throws(() => normalizeMenu({ ...input, raw: { message: 'Unauthorized' } }), /not a list of meals/);
});

test('flags filler rows as suspected placeholders', () => {
  const filler = [{ name: 'Lunch', groups: [{ name: 'Grill', items: [{ meal: 'Lunch', course: 'Grill', formalName: 'Have a Nice Day', allergens: [] }] }] }];
  assert.equal(normalizeMenu({ ...input, raw: filler }).items[0].suspected_placeholder, true);
});

test('content hashes ignore ids and fetch time, but not content', () => {
  const a = normalizeMenu(input);
  const b = normalizeMenu({ ...input, retrievedAt: '2026-12-02T10:00:00.000Z' });
  assert.notEqual(a.id, b.id);
  assert.equal(menuContentHash(a), menuContentHash(b));
  assert.equal(itemContentHash(a.items[0]), itemContentHash(b.items[0]));

  const changed = structuredClone(raw);
  changed[0].groups[0].items[0].ingredients = 'Peanuts';
  assert.notEqual(menuContentHash(normalizeMenu({ ...input, raw: changed })), menuContentHash(a));
});

test('maps Sodexo allergen codes to the app ids', () => {
  assert.equal(appAllergenId({ code: 'SO', name: 'Soy' }), 'soy');
  assert.equal(appAllergenId({ code: 'SESAME_SEEDS', name: 'Sesame' }), 'sesame');
  assert.equal(appAllergenId({ code: 'TREE_NUTS', name: 'Tree Nut' }), 'tree-nuts');
  assert.equal(appAllergenId({ code: 'EGGS', name: 'Egg' }), 'eggs');
  assert.equal(appAllergenId({ code: 'MUSTARD', name: 'Mustard Seed' }), 'mustard-seed');
});
