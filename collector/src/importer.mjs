// @ts-check
/**
 * Loads a collection (or the seed export, which has the same shape) into the
 * dining-data tables. Implements docs/dining-data-import.md.
 *
 * In order, inside ONE transaction, so a failed import changes nothing:
 *   1. Validate the file.
 *   2. Upsert locations (names, addresses, hours, menu ids).
 *   3. For each menu: skip it if it's already stored or unchanged since the
 *      previous snapshot of that hall and date; otherwise insert an immutable
 *      snapshot and its items.
 *   4. Compare it with the previous snapshot and record changes.
 *   5. For each newly declared allergen, alert every student whose dietary
 *      profile avoids it.
 *
 * Every run, successful or not, is logged in `collector_runs` (outside the
 * transaction, so a failure is still recorded).
 *
 * `db` is anything with `query(text, params) → { rows }`: a `pg` Client in
 * production, a PGlite instance in tests.
 */
import { appAllergenId } from './allergens.mjs';
import { compareSnapshots } from './compare.mjs';
import { itemContentHash, menuContentHash } from './normalize.mjs';

/**
 * @typedef {{ query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }} Db
 * @typedef {import('./normalize.mjs').MenuSnapshot} MenuSnapshot
 * @typedef {{
 *   locations: any[], menus: MenuSnapshot[], errors?: Array<Record<string, unknown>>,
 *   schema_version?: string, exported_at?: string
 * }} Collection
 * @typedef {{
 *   locations_upserted: number, snapshots_inserted: number, snapshots_unchanged: number,
 *   items_inserted: number, changes_detected: number, alerts_created: number
 * }} Counts
 */

const STRUCTURED_MENU_STATUSES = new Set([
  'observed_with_items',
  'endpoint_discovered_no_items_observed',
  'no_structured_menu_observed',
  'page_unavailable',
]);

/**
 * Step 1: checks the file is something we can safely import. Throws with a
 * list of every problem found.
 *
 * @param {any} collection
 * @param {Set<string>} knownLocationIds location ids already in the database
 * @returns {asserts collection is Collection}
 */
export function validateCollection(collection, knownLocationIds = new Set()) {
  /** @type {string[]} */
  const problems = [];
  if (!collection || typeof collection !== 'object') throw new Error('Import file is not a JSON object');
  if (typeof collection.schema_version !== 'string' || !collection.schema_version.startsWith('1.')) {
    problems.push(`unsupported schema_version ${JSON.stringify(collection.schema_version)}`);
  }
  if (!Array.isArray(collection.locations)) problems.push('locations is not a list');
  if (!Array.isArray(collection.menus)) problems.push('menus is not a list');
  if (problems.length) throw new Error(`Invalid import file: ${problems.join('; ')}`);

  const locationIds = new Set([...knownLocationIds, ...collection.locations.map((/** @type {any} */ l) => l?.id)]);
  for (const l of collection.locations) {
    if (typeof l?.id !== 'string' || !l.id) problems.push('a location has no id');
    else if (!STRUCTURED_MENU_STATUSES.has(l.structured_menu_status)) {
      problems.push(`location ${l.id} has unknown structured_menu_status ${l.structured_menu_status}`);
    }
  }
  const menuIds = new Set();
  for (const m of collection.menus) {
    const where = `menu ${m?.id}`;
    if (typeof m?.id !== 'string') problems.push('a menu has no id');
    if (menuIds.has(m?.id)) problems.push(`${where} appears twice`);
    menuIds.add(m?.id);
    if (!locationIds.has(m?.location_id)) problems.push(`${where} refers to unknown location ${m?.location_id}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(m?.date ?? '')) problems.push(`${where} has bad date ${m?.date}`);
    if (Number.isNaN(Date.parse(m?.retrieved_at))) problems.push(`${where} has bad retrieved_at`);
    if (!Array.isArray(m?.items)) problems.push(`${where} has no items list`);
    else if (m.item_count !== m.items.length) problems.push(`${where} item_count ${m.item_count} ≠ ${m.items.length} items`);
    for (const item of m?.items ?? []) {
      // The one rule that must never break: missing allergen data is null, not [].
      if (item.allergen_data_status === 'missing' && item.allergens !== null) {
        problems.push(`${where} item ${item.id} is "missing" but has an allergen list`);
      }
      if (item.allergen_data_status === 'reported_empty_not_safety_verified' && !(Array.isArray(item.allergens) && item.allergens.length === 0)) {
        problems.push(`${where} item ${item.id} is "reported empty" but its list isn't []`);
      }
    }
    if (problems.length > 20) break;
  }
  if (problems.length) throw new Error(`Invalid import file:\n  - ${problems.slice(0, 20).join('\n  - ')}`);
}

/**
 * Step 2.
 *
 * @param {Db} db
 * @param {any[]} locations
 */
async function upsertLocations(db, locations) {
  if (locations.length === 0) return 0;
  const rows = locations.map((l) => ({
    id: l.id,
    name: l.name,
    categories: l.categories ?? [],
    address: l.address ?? null,
    latitude: l.coordinates?.latitude ?? null,
    longitude: l.coordinates?.longitude ?? null,
    description: l.description ?? null,
    telephone: l.telephone ?? null,
    opening_hours: l.opening_hours ?? null,
    source_page: l.source_page ?? null,
    directory_source: l.directory_source ?? null,
    source_location_id: l.source_location_id ?? null,
    source_menu_id: l.source_menu_id ?? null,
    structured_menu_status: l.structured_menu_status,
    source_retrieved_at: l.retrieved_at ?? null,
    source_http_status: l.page_http_status ?? null,
    source_error: l.page_error ?? null,
  }));
  await db.query(
    `insert into public.dining_locations (
       id, name, categories, address, latitude, longitude, description, telephone, opening_hours,
       source_page, directory_source, source_location_id, source_menu_id, structured_menu_status,
       source_retrieved_at, source_http_status, source_error, imported_at)
     select id, name, categories, address, latitude, longitude, description, telephone, opening_hours,
       source_page, directory_source, source_location_id, source_menu_id, structured_menu_status,
       source_retrieved_at, source_http_status, source_error, now()
     from jsonb_to_recordset($1::jsonb) as x(
       id text, name text, categories jsonb, address jsonb, latitude double precision,
       longitude double precision, description text, telephone text, opening_hours jsonb,
       source_page text, directory_source text, source_location_id text, source_menu_id text,
       structured_menu_status text, source_retrieved_at timestamptz, source_http_status integer,
       source_error text)
     on conflict (id) do update set
       name = excluded.name, categories = excluded.categories, address = excluded.address,
       latitude = excluded.latitude, longitude = excluded.longitude,
       description = excluded.description, telephone = excluded.telephone,
       opening_hours = excluded.opening_hours, source_page = excluded.source_page,
       directory_source = excluded.directory_source,
       source_location_id = excluded.source_location_id, source_menu_id = excluded.source_menu_id,
       -- A hall that served food before keeps that status on a day it publishes nothing
       -- (weekends, breaks); an empty day doesn't mean the hall stopped publishing menus.
       structured_menu_status = case
         when excluded.structured_menu_status = 'endpoint_discovered_no_items_observed'
          and public.dining_locations.structured_menu_status = 'observed_with_items'
         then public.dining_locations.structured_menu_status
         else excluded.structured_menu_status end,
       source_retrieved_at = excluded.source_retrieved_at,
       source_http_status = excluded.source_http_status, source_error = excluded.source_error,
       imported_at = now()`,
    [JSON.stringify(rows)],
  );
  return rows.length;
}

/**
 * Step 3: inserts one snapshot and its items. Returns how many items.
 *
 * @param {Db} db
 * @param {MenuSnapshot} menu
 * @param {string} importHash
 */
async function insertSnapshot(db, menu, importHash) {
  await db.query(
    `insert into public.menu_snapshots (
       id, location_id, service_date, retrieved_at, source_updated_at, source_url, date_evidence,
       source_meal_periods, availability, source_item_count, import_hash)
     values ($1, $2, $3::date, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)`,
    [
      menu.id,
      menu.location_id,
      menu.date,
      menu.retrieved_at,
      menu.source_updated_at ?? null,
      menu.source_url ?? null,
      menu.date_evidence ?? null,
      JSON.stringify(menu.meal_periods ?? []),
      menu.availability,
      menu.items.length,
      importHash,
    ],
  );
  if (menu.items.length === 0) return 0;

  const rows = menu.items.map((item, position) => ({
    id: item.id,
    snapshot_id: menu.id,
    source_position: position,
    source_item_id: item.source_item_id === null || item.source_item_id === undefined ? null : String(item.source_item_id),
    usable_item_id: item.usable_item_id ?? null,
    source_meal_period: item.meal_period ?? null,
    station: item.station ?? null,
    name: item.name ?? null,
    description: item.description ?? null,
    ingredients: item.ingredients ?? null,
    serving_size: item.serving_size ?? null,
    // null (no list from Sodexo) and [] (empty list) must stay different; see the select below.
    allergens: item.allergens,
    allergen_data_status: item.allergen_data_status,
    diets: item.diets ?? {},
    nutrition: item.nutrition ?? null,
    suspected_placeholder: item.suspected_placeholder === true,
    content_hash: itemContentHash(item),
  }));
  await db.query(
    `insert into public.menu_items (
       id, snapshot_id, source_position, source_item_id, usable_item_id, source_meal_period,
       station, name, description, ingredients, serving_size, allergens, allergen_data_status,
       diets, nutrition, suspected_placeholder, content_hash)
     select id, snapshot_id, source_position, source_item_id, usable_item_id, source_meal_period,
       station, name, description, ingredients, serving_size,
       -- jsonb_to_recordset turns a JSON null into a jsonb 'null' value; store SQL NULL instead.
       case when jsonb_typeof(allergens) = 'null' then null else allergens end,
       allergen_data_status, diets,
       case when jsonb_typeof(nutrition) = 'null' then null else nutrition end,
       suspected_placeholder, content_hash
     from jsonb_to_recordset($1::jsonb) as x(
       id text, snapshot_id text, source_position integer, source_item_id text,
       usable_item_id text, source_meal_period text, station text, name text, description text,
       ingredients text, serving_size text, allergens jsonb, allergen_data_status text,
       diets jsonb, nutrition jsonb, suspected_placeholder boolean, content_hash text)`,
    [JSON.stringify(rows)],
  );
  return rows.length;
}

/**
 * Steps 4 and 5 for one new snapshot.
 *
 * @param {Db} db
 * @param {MenuSnapshot} menu
 * @param {string} previousSnapshotId
 */
async function recordChanges(db, menu, previousSnapshotId) {
  const { rows: previousItems } = await db.query(
    `select id, source_meal_period as meal_period, station, name, ingredients, allergens,
            content_hash, suspected_placeholder
       from public.menu_items where snapshot_id = $1`,
    [previousSnapshotId],
  );
  const current = menu.items.map((item) => ({ ...item, content_hash: itemContentHash(item) }));
  const changes = compareSnapshots(previousItems, current);

  let alerts = 0;
  for (const change of changes) {
    const {
      rows: [{ id: changeId }],
    } = await db.query(
      `insert into public.menu_item_changes (
         location_id, previous_item_id, current_item_id, change_kind, added_allergens,
         before_content_hash, after_content_hash)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7)
       returning id`,
      [
        menu.location_id,
        change.previous_item_id,
        change.current_item_id,
        change.change_kind,
        JSON.stringify(change.added_allergens),
        change.before_content_hash,
        change.after_content_hash,
      ],
    );

    // Alert every student whose profile avoids a newly declared allergen.
    const currentItem = menu.items.find((i) => i.id === change.current_item_id);
    const appIds = new Set(
      change.added_allergens
        .map((code) => appAllergenId(currentItem?.allergens?.find((a) => a.code === code) ?? { code }))
        .filter(Boolean),
    );
    for (const allergen of appIds) {
      const { rows } = await db.query(
        `insert into public.safety_alerts (user_id, menu_item_change_id, item_id, hall_id, allergen)
         select p.user_id, $1, $2, $3, $4
           from public.dietary_profiles p
          where p.avoid @> jsonb_build_array(jsonb_build_object('allergen', $4::text))
         on conflict (user_id, menu_item_change_id, allergen) do nothing
         returning 1`,
        [changeId, change.current_item_id, menu.location_id, allergen],
      );
      alerts += rows.length;
    }
  }
  return { changes: changes.length, alerts };
}

/**
 * Imports a validated collection inside the caller's transaction.
 *
 * @param {Db} db
 * @param {Collection} collection
 * @param {{ log?: (msg: string) => void }} [options]
 * @returns {Promise<Counts>}
 */
export async function importCollection(db, collection, { log = () => {} } = {}) {
  /** @type {Counts} */
  const counts = {
    locations_upserted: 0,
    snapshots_inserted: 0,
    snapshots_unchanged: 0,
    items_inserted: 0,
    changes_detected: 0,
    alerts_created: 0,
  };

  counts.locations_upserted = await upsertLocations(db, collection.locations);

  // Oldest first, so each snapshot is compared with the one just before it.
  const menus = [...collection.menus].sort(
    (a, b) =>
      a.location_id.localeCompare(b.location_id) || a.date.localeCompare(b.date) || a.retrieved_at.localeCompare(b.retrieved_at),
  );

  for (const menu of menus) {
    const importHash = menuContentHash(menu);

    const { rows: existing } = await db.query('select 1 from public.menu_snapshots where id = $1', [menu.id]);
    if (existing.length) {
      counts.snapshots_unchanged++;
      continue; // already imported (e.g. the seed loaded twice)
    }

    const {
      rows: [previous],
    } = await db.query(
      `select id, import_hash from public.menu_snapshots
        where location_id = $1 and service_date = $2::date and retrieved_at < $3
        order by retrieved_at desc limit 1`,
      [menu.location_id, menu.date, menu.retrieved_at],
    );
    if (previous?.import_hash === importHash) {
      counts.snapshots_unchanged++;
      continue; // collected again, nothing changed
    }

    counts.items_inserted += await insertSnapshot(db, menu, importHash);
    counts.snapshots_inserted++;

    if (previous) {
      const { changes, alerts } = await recordChanges(db, menu, previous.id);
      counts.changes_detected += changes;
      counts.alerts_created += alerts;
      if (changes) log(`  ${menu.location_id} ${menu.date}: ${changes} change(s), ${alerts} alert(s)`);
    }
  }
  return counts;
}

/**
 * Validates, imports in a transaction, and logs the run in collector_runs.
 * Never throws for a failed import: the failure is recorded and returned.
 *
 * @param {Db} db
 * @param {unknown} collection parsed import file
 * @param {{
 *   source: 'collector' | 'seed', runUrl?: string | null, dryRun?: boolean,
 *   log?: (msg: string) => void
 * }} options
 * @returns {Promise<{ status: 'succeeded' | 'partial' | 'failed', counts: Counts | null, errors: Array<Record<string, unknown>> }>}
 */
export async function runImport(db, collection, { source, runUrl = null, dryRun = false, log = () => {} }) {
  const anyCollection = /** @type {any} */ (collection);
  /** @type {Array<Record<string, unknown>>} */
  const errors = Array.isArray(anyCollection?.errors) ? [...anyCollection.errors] : [];
  const serviceDates = [...new Set((anyCollection?.menus ?? []).map((/** @type {any} */ m) => m?.date))].sort();
  const collectedAt = anyCollection?.exported_at ?? null;

  /** @type {string | null} */
  let runId = null;
  if (!dryRun) {
    const { rows } = await db.query(
      `insert into public.collector_runs (source, collected_at, service_dates, run_url)
       values ($1, $2, $3::jsonb, $4) returning id`,
      [source, collectedAt, JSON.stringify(serviceDates), runUrl],
    );
    runId = rows[0].id;
  }

  /** @type {Counts | null} */
  let counts = null;
  try {
    const { rows: known } = await db.query('select id from public.dining_locations');
    validateCollection(collection, new Set(known.map((r) => r.id)));
    await db.query('begin');
    try {
      counts = await importCollection(db, collection, { log });
      await db.query(dryRun ? 'rollback' : 'commit');
    } catch (error) {
      await db.query('rollback');
      throw error;
    }
  } catch (error) {
    errors.push({ stage: 'import', message: error instanceof Error ? error.message : String(error) });
    counts = null;
  }

  const menuCount = Array.isArray(anyCollection?.menus) ? anyCollection.menus.length : 0;
  const status =
    counts === null
      ? 'failed'
      : errors.length === 0
        ? 'succeeded'
        : menuCount === 0
          ? 'failed' // the collector got nothing at all (site down, layout changed)
          : 'partial';
  if (runId) {
    await db.query(
      `update public.collector_runs set
         finished_at = now(), status = $2, errors = $3::jsonb,
         locations_upserted = $4, snapshots_inserted = $5, snapshots_unchanged = $6,
         items_inserted = $7, changes_detected = $8, alerts_created = $9
       where id = $1`,
      [
        runId,
        status,
        JSON.stringify(errors),
        counts?.locations_upserted ?? 0,
        counts?.snapshots_inserted ?? 0,
        counts?.snapshots_unchanged ?? 0,
        counts?.items_inserted ?? 0,
        counts?.changes_detected ?? 0,
        counts?.alerts_created ?? 0,
      ],
    );
  }
  return { status, counts, errors };
}
