# Database

SafeBite's database is Supabase Postgres. The schema is defined by the migrations in [`supabase/migrations/`](../supabase/migrations/); this page explains what's there and how to change it.

## Tables

Accounts live in `auth.users`, managed by Supabase Auth. Every SafeBite table below references it.

### `dietary_profiles`

One row per student who saved a profile.

| Column                       | Type          | Notes                                                                                        |
| ---------------------------- | ------------- | -------------------------------------------------------------------------------------------- |
| `user_id`                    | `uuid` (PK)   | → `auth.users.id`; deleted with the account                                                  |
| `avoid`                      | `jsonb`       | Array of `{ "allergen": "peanuts", "severity": "allergy" \| "intolerance" \| "preference" }` |
| `preferences`                | `text[]`      | Dietary tags, e.g. `vegan`, `halal`                                                          |
| `other_preference`           | `text`        | Free text, at most 200 characters                                                            |
| `acknowledged_safety_notice` | `boolean`     | The student saw the "confirm with dining staff" notice                                       |
| `created_at`, `updated_at`   | `timestamptz` | `updated_at` is set automatically on every change                                            |

### `favorites`

| Column       | Type          | Notes                                          |
| ------------ | ------------- | ---------------------------------------------- |
| `user_id`    | `uuid`        | → `auth.users.id`; deleted with the account    |
| `kind`       | `text`        | `item` (menu item) or `hall` (dining location) |
| `target_id`  | `text`        | The item or hall id                            |
| `created_at` | `timestamptz` |                                                |

Primary key: `(user_id, kind, target_id)`, so saving the same thing twice is a no-op.

### `reports`

Incorrect-information reports for the SafeBite team to review (in the dashboard's Table Editor for now).

| Column          | Type          | Notes                                                                                                  |
| --------------- | ------------- | ------------------------------------------------------------------------------------------------------ |
| `id`            | `uuid` (PK)   |                                                                                                        |
| `user_id`       | `uuid`        | The student who sent it; null for guests, and set to null if the account is deleted (the report stays) |
| `item_id`       | `text`        | The menu item reported                                                                                 |
| `reason`        | `text`        | `incorrect-allergen`, `incorrect-ingredient`, `item-unavailable`, `wrong-nutrition` or `other`         |
| `notes`         | `text`        | At most 1000 characters                                                                                |
| `allow_contact` | `boolean`     | The team may email the student (look up the email from `user_id`)                                      |
| `created_at`    | `timestamptz` |                                                                                                        |

### Dining data and safety alerts

`dining_locations`, `menu_snapshots`, `menu_items`, `menu_item_changes` and `safety_alerts` are created by the `dining_data_pipeline` migration, which is **not yet applied to the team project** (see [roadmap.md](roadmap.md)). Dining snapshots are append-only, source provenance is retained, and only the server-side importer can write them. Students may read public dining data and only their own safety alerts. The full seed-import and live-collector contract is in [dining-data-import.md](dining-data-import.md); the collector that implements it is in [`collector/`](../collector/README.md).

### `collector_runs`

One row per collection/import run, written by the importer (migration `collector_runs`, also not yet applied). Anyone can read it, so the app can show when menus were last refreshed; nobody can write it through the API.

| Column                                                           | Type          | Notes                                                                                  |
| ---------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------- |
| `id`                                                             | `uuid`        |                                                                                        |
| `started_at`, `finished_at`                                      | `timestamptz` | `finished_at` is null while running                                                    |
| `status`                                                         | `text`        | `running`, `succeeded`, `partial` (some halls/dates failed) or `failed` (nothing saved) |
| `source`                                                         | `text`        | `collector` or `seed`                                                                  |
| `collected_at`                                                   | `timestamptz` | When the data was fetched from UC Dining                                               |
| `service_dates`                                                  | `jsonb`       | Menu dates the run covered                                                             |
| `snapshots_inserted`, `snapshots_unchanged`, `items_inserted`, … | `integer`     | What the run did; unchanged menus aren't stored again                                  |
| `errors`                                                         | `jsonb`       | `[{ stage, location_id, date, message }]`                                              |
| `run_url`                                                        | `text`        | The GitHub Actions run, when there is one                                              |

## Who can access what

Every table has row level security (RLS) on. In short:

| Table              | Signed-in student                    | Guest (not signed in)          |
| ------------------ | ------------------------------------ | ------------------------------ |
| `dietary_profiles` | Read, create, update, delete own row | Nothing                        |
| `favorites`        | Read, add, remove own rows           | Nothing                        |
| `reports`          | Send as themselves; read own reports | Send anonymously; read nothing |
| Dining tables      | Read                                 | Read                           |
| `safety_alerts`    | Read own; mark own as read           | Nothing                        |
| `collector_runs`   | Read                                 | Read                           |

The exact policies, why they're written that way, and how to test them are in [rls.md](rls.md).

## Changing the schema

1. From the repo root: `npx supabase migration new <short_name>`. This creates `supabase/migrations/<timestamp>_<short_name>.sql`.
2. Write the SQL. **Every new table needs RLS and policies**; start from the template in [rls.md](rls.md#adding-a-table).
3. Update the zod schemas in `web/src/api/schemas.ts` and the row mapping in `web/src/api/supabase/rows.ts` to match.
4. Apply it: `npx supabase db push` (after `npx supabase link`, see [supabase-setup.md](supabase-setup.md)), or paste it into the dashboard's SQL Editor.
5. Add the new table to [`supabase/tests/rls_check.sql`](../supabase/tests/rls_check.sql) and run it.
6. Commit the migration file. Never edit a migration that has already been applied; add a new one instead.
