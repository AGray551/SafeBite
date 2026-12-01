// A throwaway Postgres for tests: PGlite (real Postgres compiled to
// WebAssembly, running in-process) with every migration in
// supabase/migrations applied, in filename order.
//
// Supabase provides an `auth` schema and the anon/authenticated/service_role
// roles; plain Postgres doesn't, so minimal stand-ins are created first. They
// behave like Supabase's for what our migrations use: `auth.users(id)` and
// `auth.uid()` reading the `sub` claim of the current request.
import { readdir, readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';

const migrationsDir = new URL('../../../supabase/migrations/', import.meta.url);

const SUPABASE_STAND_INS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  grant usage on schema auth to anon, authenticated;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true)::json ->> 'sub', '')::uuid
  $$;
  grant execute on function auth.uid() to anon, authenticated;
  grant usage on schema public to anon, authenticated, service_role;
`;

export async function createTestDatabase() {
  const db = new PGlite();
  await db.exec(SUPABASE_STAND_INS);
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    await db.exec(await readFile(new URL(file, migrationsDir), 'utf8'));
  }
  return db;
}

/**
 * Adds a student with a dietary profile that avoids the given allergens.
 *
 * @param {PGlite} db
 * @param {string[]} avoid app allergen ids, e.g. ['sesame']
 */
export async function addStudent(db, avoid) {
  const {
    rows: [{ id }],
  } = await db.query('insert into auth.users (id) values (gen_random_uuid()) returning id');
  await db.query('insert into public.dietary_profiles (user_id, avoid) values ($1, $2::jsonb)', [
    id,
    JSON.stringify(avoid.map((allergen) => ({ allergen, severity: 'allergy' }))),
  ]);
  return /** @type {string} */ (id);
}
