// Tests for the directory parser, run against a trimmed copy of the real
// UC Dining locations page state (test/fixtures/locations-directory.json).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { addDays, datePickerLabel, dateRange, todayIn } from '../src/dates.mjs';
import { extractPreloadedState, locationIdFromSlug, parseDirectory } from '../src/directory.mjs';

const state = JSON.parse(await readFile(new URL('./fixtures/locations-directory.json', import.meta.url), 'utf8'));
const locations = parseDirectory(state, '2026-12-01T10:00:00.000Z');
const byId = Object.fromEntries(locations.map((l) => [l.id, l]));

test('finds every location in the fixture', () => {
  assert.deepEqual(Object.keys(byId).sort(), ['bearcats-social', 'center-court', 'pei-wei']);
});

test('reads menu ids for a hall that publishes a menu', () => {
  const cc = byId['center-court'];
  assert.equal(cc.source_location_id, '38364002');
  assert.equal(cc.source_menu_id, '150665');
  assert.equal(cc.structured_menu_status, 'endpoint_discovered_no_items_observed');
  assert.equal(cc.source_page, 'https://ucdining.sodexomyway.com/en-us/locations/center-court');
  assert.deepEqual(cc.categories, ['Resident Dining Halls']);
  assert.ok(cc.coordinates && cc.coordinates.latitude > 39 && cc.coordinates.longitude < -84, 'lat/lng not swapped');
  assert.ok(Array.isArray(cc.opening_hours?.standardHours), 'keeps opening hours');
});

test('a location without a menu has no menu ids', () => {
  const pw = byId['pei-wei'];
  assert.equal(pw.source_location_id, null);
  assert.equal(pw.structured_menu_status, 'no_structured_menu_observed');
  assert.equal(pw.telephone, '5135562835');
});

test('turns odd slugs into ids the seed export already uses', () => {
  assert.equal(locationIdFromSlug('Bearcats Social'), 'bearcats-social');
  assert.equal(locationIdFromSlug('center-court'), 'center-court');
});

test('extracts the embedded page state', () => {
  const html = '<html><script>window.__PRELOADED_STATE__ = {"a":{"b":1}};</script></html>';
  assert.deepEqual(extractPreloadedState(html), { a: { b: 1 } });
  assert.throws(() => extractPreloadedState('<html></html>'), /layout may have changed/);
});

test('fails loudly if the page layout changes', () => {
  assert.throws(() => parseDirectory({}, ''), /no location list/);
  assert.throws(() => parseDirectory({ composition: { subject: { regions: [] } } }, ''), /no locations/);
});

test('date helpers use Eastern time and plain dates', () => {
  // 03:30 UTC on Dec 2 is still Dec 1 in Cincinnati.
  assert.equal(todayIn('America/New_York', new Date('2026-12-02T03:30:00Z')), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.deepEqual(dateRange('2026-11-29', 3), ['2026-11-29', '2026-11-30', '2026-12-01']);
  assert.equal(datePickerLabel('2026-12-02'), 'Wednesday, December 02');
});
