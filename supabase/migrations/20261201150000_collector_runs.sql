-- A log of every menu collection and import.
--
-- The daily collector (collector/ in the repo) writes one row per run. The web
-- app can read the latest successful run to tell students how fresh the menus
-- are, and the team can see at a glance when and why a run failed.
--
-- A failed run never deletes or empties menus: the previous snapshots stay
-- in place, and this table is where the failure is recorded.
--
-- Depends on 20261021234529_dining_data_pipeline.

create table public.collector_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  -- running:   the importer has started and not finished
  -- succeeded: every location and date that was attempted was collected and imported
  -- partial:   something was imported, but some locations or dates failed (see errors)
  -- failed:    nothing was imported
  status text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed')),
  -- 'collector' for a live collection, 'seed' for the one-time export in data/uc-dining/.
  source text not null check (source in ('collector', 'seed')),
  -- When the collected data was fetched from UC Dining (not when it was imported).
  collected_at timestamptz,
  service_dates jsonb not null default '[]'::jsonb check (jsonb_typeof(service_dates) = 'array'),
  locations_upserted integer not null default 0 check (locations_upserted >= 0),
  snapshots_inserted integer not null default 0 check (snapshots_inserted >= 0),
  -- Menus that were collected again but had not changed, so no new snapshot was stored.
  snapshots_unchanged integer not null default 0 check (snapshots_unchanged >= 0),
  items_inserted integer not null default 0 check (items_inserted >= 0),
  changes_detected integer not null default 0 check (changes_detected >= 0),
  alerts_created integer not null default 0 check (alerts_created >= 0),
  -- [{ "stage": "menu", "location_id": "center-court", "date": "2026-12-01", "message": "HTTP 500" }, ...]
  errors jsonb not null default '[]'::jsonb check (jsonb_typeof(errors) = 'array'),
  -- Link to the GitHub Actions run that did the work, when there is one.
  run_url text
);

comment on table public.collector_runs is
  'One row per menu collection/import run. Written only by the importer; read by the app for data freshness.';

create index collector_runs_finished_idx on public.collector_runs (finished_at desc);

-- Anyone can see when menus were last refreshed; nobody but the importer
-- (which connects as the database owner, bypassing RLS) can write.
alter table public.collector_runs enable row level security;

create policy "Anyone can read collector runs"
  on public.collector_runs for select to anon, authenticated using (true);

revoke all on public.collector_runs from anon, authenticated;
grant select on public.collector_runs to anon, authenticated;
