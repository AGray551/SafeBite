#!/usr/bin/env node
// @ts-check
/**
 * Imports a collection (or the seed export) into the Supabase database.
 *
 *   npm run import                                  # out/collection.json
 *   npm run import -- ../data/uc-dining/uc-dining-expanded-export.json --source seed
 *   npm run import -- --dry-run                     # do everything, then roll back
 *
 * Needs SUPABASE_DB_URL: the Postgres connection string from Supabase
 * (Project Settings → Database → Connection string → "Session pooler").
 * See collector/README.md. This is a server-side secret; never put it in
 * the web app or commit it.
 *
 * Exit code: 0 when the run succeeded, 1 when it was partial or failed
 * (so a scheduled run that only half worked still shows up as a red X).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import pg from 'pg';

import { runImport } from './importer.mjs';

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    source: { type: 'string', default: 'collector' },
    'dry-run': { type: 'boolean', default: false },
  },
});

const file = positionals[0] ?? 'out/collection.json';
const source = args.source;
if (source !== 'collector' && source !== 'seed') {
  console.error('--source must be "collector" or "seed"');
  process.exit(2);
}

// Locally, settings can live in collector/.env (git-ignored; copy .env.example).
// In GitHub Actions they come from repository secrets instead.
if (existsSync('.env')) process.loadEnvFile('.env');

const connectionString = process.env.SUPABASE_DB_URL;
if (!connectionString) {
  console.error('SUPABASE_DB_URL is not set. Put it in collector/.env or the environment; see collector/README.md.');
  process.exit(2);
}

/** @type {unknown} */
let collection;
try {
  collection = JSON.parse(await readFile(file, 'utf8'));
} catch (error) {
  console.error(`Could not read ${file}: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

// GitHub Actions sets these; locally there's no run to link to.
const runUrl =
  process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null;

const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(connectionString);
const client = new pg.Client({
  connectionString,
  // Supabase requires TLS. Its certificate is signed by Supabase's own CA, so
  // set PGSSLROOTCERT to the CA file from the dashboard to verify it too;
  // without it the connection is still encrypted, just not pinned.
  ssl: isLocal
    ? false
    : process.env.PGSSLROOTCERT
      ? { ca: await readFile(process.env.PGSSLROOTCERT, 'utf8') }
      : { rejectUnauthorized: false },
});

await client.connect();
try {
  console.log(`Importing ${file} (${source}${args['dry-run'] ? ', dry run' : ''})`);
  const { status, counts, errors } = await runImport(client, collection, {
    source,
    runUrl,
    dryRun: args['dry-run'],
    log: console.log,
  });
  console.log(`\nStatus: ${status}${args['dry-run'] ? ' (dry run: rolled back, nothing saved)' : ''}`);
  if (counts) {
    console.log(
      `  ${counts.locations_upserted} locations updated, ${counts.snapshots_inserted} new snapshots ` +
        `(${counts.items_inserted} items), ${counts.snapshots_unchanged} unchanged, ` +
        `${counts.changes_detected} changes, ${counts.alerts_created} alerts`,
    );
  }
  for (const e of errors) console.log(`  ! ${e.stage ?? ''} ${e.location_id ?? ''} ${e.date ?? ''}: ${e.message}`);
  process.exitCode = status === 'succeeded' ? 0 : 1;
} finally {
  await client.end();
}
