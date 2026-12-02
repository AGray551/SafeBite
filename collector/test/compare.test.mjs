import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compareSnapshots } from '../src/compare.mjs';

/** @param {Partial<import('../src/compare.mjs').ComparableItem>} over */
const item = (over) => ({
  id: 'x',
  meal_period: 'Lunch',
  station: 'Grill',
  name: 'Cheeseburger',
  ingredients: 'Beef, Cheese, Bun',
  allergens: [{ code: 'MILK', contains: true }],
  content_hash: 'h1',
  ...over,
});

test('an unchanged item produces nothing', () => {
  assert.deepEqual(compareSnapshots([item({ id: 'a' })], [item({ id: 'b' })]), []);
});

test('a positively declared new allergen is an allergen change', () => {
  const changes = compareSnapshots(
    [item({ id: 'a' })],
    [item({ id: 'b', content_hash: 'h2', allergens: [{ code: 'MILK', contains: true }, { code: 'SESAME_SEEDS', contains: true }] })],
  );
  assert.deepEqual(changes, [
    {
      change_kind: 'allergen_change',
      added_allergens: ['SESAME_SEEDS'],
      previous_item_id: 'a',
      current_item_id: 'b',
      before_content_hash: 'h1',
      after_content_hash: 'h2',
    },
  ]);
});

test('missing or "contains: false" allergen data never counts as added', () => {
  const fromMissing = compareSnapshots(
    [item({ id: 'a', allergens: null })],
    [item({ id: 'b', content_hash: 'h2', allergens: [{ code: 'PEANUTS', contains: false }] })],
  );
  assert.equal(fromMissing.length, 0);
});

test('an allergen going from missing to declared is reported', () => {
  const changes = compareSnapshots(
    [item({ id: 'a', allergens: null })],
    [item({ id: 'b', content_hash: 'h2', allergens: [{ code: 'PEANUTS', contains: true }] })],
  );
  assert.deepEqual(changes.map((c) => [c.change_kind, c.added_allergens]), [['allergen_change', ['PEANUTS']]]);
});

test('new ingredients without new allergens are an ingredient change', () => {
  const changes = compareSnapshots([item({ id: 'a' })], [item({ id: 'b', content_hash: 'h2', ingredients: 'Beef, Cheese, Brioche Bun' })]);
  assert.deepEqual(changes.map((c) => c.change_kind), ['ingredient_change']);
});

test('nutrition-only differences are not safety changes', () => {
  assert.deepEqual(compareSnapshots([item({ id: 'a' })], [item({ id: 'b', content_hash: 'h2' })]), []);
});

test('an item added to an already-published menu is a new item', () => {
  const changes = compareSnapshots([item({ id: 'a' })], [item({ id: 'b' }), item({ id: 'c', name: 'Veggie Burger', content_hash: 'h3' })]);
  assert.deepEqual(changes.map((c) => [c.change_kind, c.current_item_id]), [['new_item', 'c']]);
});

test('matching ignores case and spacing', () => {
  assert.deepEqual(compareSnapshots([item({ id: 'a' })], [item({ id: 'b', name: ' cheeseburger ', station: 'GRILL' })]), []);
});

test('ambiguous matches are skipped, not guessed', () => {
  const before = [item({ id: 'a1' }), item({ id: 'a2' })];
  const after = [item({ id: 'b', content_hash: 'h2', allergens: [{ code: 'PEANUTS', contains: true }] })];
  assert.deepEqual(compareSnapshots(before, after), []);
});

test('placeholder rows are ignored', () => {
  assert.deepEqual(compareSnapshots([], [item({ id: 'b', name: 'Have a Nice Day', suspected_placeholder: true })]), []);
});
