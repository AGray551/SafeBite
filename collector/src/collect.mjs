#!/usr/bin/env node
// @ts-check
/**
 * Collects UC Dining locations and menus and writes them to disk.
 *
 *   npm run collect                     # today + 6 days, all halls with menus
 *   npm run collect -- --days 1         # today only
 *   npm run collect -- --only center-court,marketpointe
 *   npm run collect -- --out ./somewhere
 *
 * Writes:
 *   out/collection.json   locations + normalized menus, in the seed export's shape
 *   out/raw/*.json        every menu response exactly as received, for debugging
 *                         and for re-normalizing later without collecting again
 *
 * Nothing here touches the database; `npm run import` does that.
 *
 * Exit code: 0 if at least one menu was collected (problems with some dates
 * are listed in collection.json's `errors`), 1 if nothing usable came back.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { collectMenus, errorMessage } from './browser.mjs';
import { COLLECTOR_ID, DEFAULT_DAYS, TIME_ZONE } from './config.mjs';
import { dateRange, todayIn } from './dates.mjs';
import { fetchDirectory } from './directory.mjs';
import { normalizeMenu } from './normalize.mjs';

const { values: args } = parseArgs({
  options: {
    days: { type: 'string', default: String(DEFAULT_DAYS) },
    only: { type: 'string' },
    out: { type: 'string', default: 'out' },
  },
});

const days = Number(args.days);
if (!Number.isInteger(days) || days < 1 || days > 14) {
  console.error('--days must be a whole number from 1 to 14 (the site shows about two weeks)');
  process.exit(2);
}
const outDir = resolve(args.out ?? 'out');
const only = args.only ? new Set(args.only.split(',').map((s) => s.trim())) : null;

const startedAt = new Date().toISOString();
const dates = dateRange(todayIn(TIME_ZONE), days);
/** @type {import('./browser.mjs').CollectError[]} */
const errors = [];

console.log(`Collecting ${dates[0]} to ${dates.at(-1)} (${TIME_ZONE})`);

// 1. Locations, hours and menu ids: one plain request.
/** @type {import('./directory.mjs').Location[]} */
let locations = [];
try {
  locations = await fetchDirectory();
  console.log(`Directory: ${locations.length} locations, ${locations.filter((l) => l.source_menu_id).length} with menus`);
} catch (error) {
  errors.push({ location_id: null, date: null, stage: 'directory', message: errorMessage(error) });
  console.error(`Directory failed: ${errorMessage(error)}`);
}

// 2. Menus: a headless browser visits each hall that publishes one.
const targets = only ? locations.filter((l) => only.has(l.id)) : locations;
const collected = locations.length
  ? await collectMenus(targets, dates)
  : { responses: [], errors: [] };
errors.push(...collected.errors);

// 3. Normalize. A non-200 or unreadable response is a failure for that date,
//    never an empty menu.
/** @type {import('./normalize.mjs').MenuSnapshot[]} */
const menus = [];
await mkdir(join(outDir, 'raw'), { recursive: true });
for (const response of collected.responses) {
  await writeFile(
    join(outDir, 'raw', `${response.location_id}_${response.date}.json`),
    JSON.stringify(response, null, 2),
  );
  if (response.status !== 200) {
    errors.push({ location_id: response.location_id, date: response.date, stage: 'menu', message: `HTTP ${response.status}` });
    continue;
  }
  try {
    menus.push(
      normalizeMenu({
        raw: JSON.parse(response.body),
        locationId: response.location_id,
        date: response.date,
        retrievedAt: response.retrieved_at,
        sourceUrl: response.url,
      }),
    );
  } catch (error) {
    errors.push({ location_id: response.location_id, date: response.date, stage: 'normalize', message: errorMessage(error) });
  }
}

for (const location of locations) {
  if (menus.some((m) => m.location_id === location.id && m.item_count > 0)) {
    location.structured_menu_status = 'observed_with_items';
  }
}

const collection = {
  schema_version: '1.1',
  dataset_type: 'live_collection',
  synthetic: false,
  live: true,
  exported_at: new Date().toISOString(),
  collector: { id: COLLECTOR_ID, started_at: startedAt, time_zone: TIME_ZONE, dates, only: only ? [...only] : null },
  description:
    'UC Dining locations and menus collected from ucdining.sodexomyway.com. Empty menus do not establish closure; failed requests are listed in errors and are not empty menus.',
  warning:
    'Missing or empty allergen information does not establish allergen absence. Shared equipment and surfaces can cause cross-contact. Menus and recipes can change; confirm dietary needs with UC Dining.',
  location_count: locations.length,
  locations_with_menu_items: locations.filter((l) => l.structured_menu_status === 'observed_with_items').length,
  locations,
  menu_count: menus.length,
  populated_menu_count: menus.filter((m) => m.item_count > 0).length,
  item_count: menus.reduce((sum, m) => sum + m.item_count, 0),
  menus,
  errors,
};

const outFile = join(outDir, 'collection.json');
await writeFile(outFile, `${JSON.stringify(collection, null, 2)}\n`);

console.log(
  `\nWrote ${outFile}: ${collection.location_count} locations, ${collection.menu_count} menus ` +
    `(${collection.populated_menu_count} with items), ${collection.item_count} items, ${errors.length} errors`,
);
for (const e of errors) console.log(`  ! ${e.stage} ${e.location_id ?? ''} ${e.date ?? ''}: ${e.message}`);

process.exit(menus.length > 0 && locations.length > 0 ? 0 : 1);
