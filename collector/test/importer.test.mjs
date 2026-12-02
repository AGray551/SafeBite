// End-to-end importer tests against a real Postgres (PGlite) with the
// project's migrations applied. Covers the acceptance checks in
// docs/dining-data-import.md and the daily-collection behaviour.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { normalizeMenu } from '../src/normalize.mjs';
import { runImport, validateCollection } from '../src/importer.mjs';
import { addStudent, createTestDatabase } from './helpers/database.mjs';

const seed = JSON.parse(
  await readFile(new URL('../../data/uc-dining/uc-dining-expanded-export.json', import.meta.url), 'utf8'),
);
const rawMenu = JSON.parse(await readFile(new URL('./fixtures/center-court-menu.json', import.meta.url), 'utf8'));
const directory = JSON.parse(await readFile(new URL('./fixtures/locations-directory.json', import.meta.url), 'utf8'));
const { parseDirectory } = await import('../src/directory.mjs');

/** @param {import('@electric-sql/pglite').PGlite} db @param {string} sql */
const one = async (db, sql) => Object.values((await db.query(sql)).rows[0])[0];

/**
 * A collection like collect.mjs writes, for Center Court on 2026-12-05.
 *
 * @param {string} retrievedAt
 * @param {any} [raw]
 * @param {any[]} [errors]
 */
function collection(retrievedAt, raw = rawMenu, errors = []) {
  const locations = parseDirectory(directory, retrievedAt);
  const menu = normalizeMenu({
    raw,
    locationId: 'center-court',
    date: '2026-12-05',
    retrievedAt,
    sourceUrl: 'https://api-prd.sodexomyway.net/v0.2/data/menu/38364002/150665?date=2026-12-05',
  });
  return { schema_version: '1.1', exported_at: retrievedAt, locations, menus: [menu], errors };
}

test('seed import meets the acceptance checks and is idempotent', async () => {
  const db = await createTestDatabase();
  const result = await runImport(db, seed, { source: 'seed' });
  assert.equal(result.status, 'succeeded', JSON.stringify(result.errors));

  assert.equal(await one(db, 'select count(*)::int from dining_locations'), 21);
  assert.equal(await one(db, 'select count(*)::int from menu_snapshots'), 56);
  assert.equal(await one(db, 'select count(*)::int from menu_snapshots where source_item_count > 0'), 22);
  assert.equal(await one(db, 'select count(*)::int from menu_items'), 3022);
  assert.equal(
    await one(db, `select string_agg(distinct location_id, ',' order by location_id) from menu_snapshots where source_item_count > 0`),
    'center-court,marketpointe,on-the-green',
  );
  assert.equal(
    await one(db, `select count(*)::int from menu_snapshots s
                   where source_item_count <> (select count(*) from menu_items i where i.snapshot_id = s.id)`),
    0,
    'source_item_count matches stored items',
  );
  assert.equal(
    await one(db, `select count(*)::int from menu_items where allergen_data_status = 'missing' and allergens is not null`),
    0,
  );
  assert.equal(
    await one(db, `select count(*)::int from menu_items
                   where allergen_data_status = 'reported_empty_not_safety_verified' and allergens <> '[]'::jsonb`),
    0,
  );
  assert.equal(
    await one(db, `select count(*)::int from menu_items where allergen_data_status = 'reported_empty_not_safety_verified'`),
    1545,
  );
  assert.equal(await one(db, `select count(*)::int from collector_runs where status = 'succeeded'`), 1);

  // Running it again adds nothing.
  const again = await runImport(db, seed, { source: 'seed' });
  assert.equal(again.counts?.snapshots_inserted, 0);
  assert.equal(again.counts?.snapshots_unchanged, 56);
  assert.equal(await one(db, 'select count(*)::int from menu_items'), 3022);
});

test('an unchanged menu collected again is not stored twice', async () => {
  const db = await createTestDatabase();
  const first = await runImport(db, collection('2026-12-01T10:00:00.000Z'), { source: 'collector' });
  assert.equal(first.counts?.snapshots_inserted, 1);
  const second = await runImport(db, collection('2026-12-02T10:00:00.000Z'), { source: 'collector' });
  assert.equal(second.counts?.snapshots_inserted, 0);
  assert.equal(second.counts?.snapshots_unchanged, 1);
  assert.equal(await one(db, 'select count(*)::int from menu_snapshots'), 1);
});

test('a newly declared allergen creates a change and alerts only affected students', async () => {
  const db = await createTestDatabase();
  const avoidsSesame = await addStudent(db, ['sesame']);
  await addStudent(db, ['peanuts']);
  await runImport(db, collection('2026-12-01T10:00:00.000Z'), { source: 'collector' });

  // Next day, the first cookie on the menu now declares sesame.
  const changed = structuredClone(rawMenu);
  const cookie = changed[0].groups[0].items[0];
  cookie.allergens.push({ allergen: 'SESAME_SEEDS', name: 'Sesame', contains: 'true', child: '', parentname: null });
  const result = await runImport(db, collection('2026-12-02T10:00:00.000Z', changed), { source: 'collector' });

  assert.equal(result.status, 'succeeded');
  assert.equal(result.counts?.snapshots_inserted, 1);
  assert.equal(result.counts?.changes_detected, 1);
  assert.equal(result.counts?.alerts_created, 1);

  const { rows: changes } = await db.query('select change_kind, added_allergens from menu_item_changes');
  assert.deepEqual(changes, [{ change_kind: 'allergen_change', added_allergens: ['SESAME_SEEDS'] }]);
  const { rows: alerts } = await db.query('select user_id, allergen, hall_id from safety_alerts');
  assert.deepEqual(alerts, [{ user_id: avoidsSesame, allergen: 'sesame', hall_id: 'center-court' }]);
  // The latest snapshot for the date is the new one; the old one is kept.
  assert.equal(await one(db, 'select count(*)::int from menu_snapshots'), 2);
});

test('collection errors make the run partial but still import what arrived', async () => {
  const db = await createTestDatabase();
  const errors = [{ stage: 'menu', location_id: 'marketpointe', date: '2026-12-01', message: 'HTTP 500' }];
  const result = await runImport(db, collection('2026-12-01T10:00:00.000Z', rawMenu, errors), { source: 'collector' });
  assert.equal(result.status, 'partial');
  assert.equal(result.counts?.snapshots_inserted, 1);
  assert.equal(await one(db, `select status from collector_runs`), 'partial');
  assert.deepEqual(await one(db, `select errors from collector_runs`), errors);
});

test('a collection that got nothing is a failed run, and keeps existing menus', async () => {
  const db = await createTestDatabase();
  await runImport(db, collection('2026-12-01T10:00:00.000Z'), { source: 'collector' });
  const nothing = {
    schema_version: '1.1',
    locations: [],
    menus: [],
    errors: [{ stage: 'directory', location_id: null, date: null, message: 'HTTP 503' }],
  };
  const result = await runImport(db, nothing, { source: 'collector' });
  assert.equal(result.status, 'failed');
  assert.equal(await one(db, 'select count(*)::int from menu_snapshots'), 1, 'old menus stay');
});

test('a bad file fails, saves nothing, and is still logged', async () => {
  const db = await createTestDatabase();
  const bad = collection('2026-12-01T10:00:00.000Z');
  bad.menus[0].location_id = 'nowhere';
  const result = await runImport(db, bad, { source: 'collector' });
  assert.equal(result.status, 'failed');
  assert.match(String(result.errors.at(-1)?.message), /unknown location nowhere/);
  assert.equal(await one(db, 'select count(*)::int from dining_locations'), 0);
  assert.equal(await one(db, `select status from collector_runs`), 'failed');
});

test('a failure halfway through rolls back the whole import', async () => {
  const db = await createTestDatabase();
  const c = collection('2026-12-01T10:00:00.000Z');
  // Two menus whose items collide on id: the second insert fails.
  const clash = structuredClone(c.menus[0]);
  clash.id = 'center-court_2026-12-06_x';
  clash.date = '2026-12-06';
  c.menus.push(clash);
  const result = await runImport(db, c, { source: 'collector' });
  assert.equal(result.status, 'failed');
  assert.equal(await one(db, 'select count(*)::int from menu_snapshots'), 0);
  assert.equal(await one(db, 'select count(*)::int from dining_locations'), 0);
});

test('a dry run rolls back and logs nothing', async () => {
  const db = await createTestDatabase();
  const result = await runImport(db, collection('2026-12-01T10:00:00.000Z'), { source: 'collector', dryRun: true });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.counts?.snapshots_inserted, 1);
  assert.equal(await one(db, 'select count(*)::int from menu_snapshots'), 0);
  assert.equal(await one(db, 'select count(*)::int from collector_runs'), 0);
});

test('validation catches null/[] allergen mix-ups', () => {
  const c = collection('2026-12-01T10:00:00.000Z');
  c.menus[0].items[0].allergen_data_status = 'missing';
  assert.throws(() => validateCollection(c), /"missing" but has an allergen list/);
});

test('the RLS check passes with the new tables', async () => {
  const db = await createTestDatabase();
  const sql = await readFile(new URL('../../supabase/tests/rls_check.sql', import.meta.url), 'utf8');
  await assert.rejects(db.exec(sql), (error) => {
    const message = String(/** @type {Error} */ (error).message);
    assert.match(message, /RLS CHECK PASSED/, message.replaceAll(' | ', '\n'));
    return true;
  });
});
