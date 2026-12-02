# Menu collector

Collects UC Dining's menus every morning and loads them into SafeBite's Supabase database. It runs on its own in GitHub Actions; this page explains how it works, how to set it up, and how to run or fix it by hand.

- [How it works](#how-it-works)
- [One-time setup](#one-time-setup)
- [Running it on your computer](#running-it-on-your-computer)
- [Running it in GitHub Actions](#running-it-in-github-actions)
- [Checking that it's working](#checking-that-its-working)
- [When it breaks](#when-it-breaks)
- [Data rules it keeps](#data-rules-it-keeps)
- [Files](#files)
- [Limits and open questions](#limits-and-open-questions)

## How it works

```
GitHub Actions, every day at 10:17 UTC (5:17 AM Eastern in winter)
│
├─ 1. Collect  (npm run collect)
│     ├─ Download ucdining.sodexomyway.com/en-us/locations/ ............ one plain request
│     │    → every location: name, address, hours, holiday hours, Sodexo menu ids
│     ├─ For each hall with a menu (Center Court, On The Green, MarketPointe, Stadium View):
│     │    open its page in headless Chromium, choose "Essential Cookies",
│     │    then click today + the next 6 days in the date picker
│     │    → keep each menu response the page receives
│     └─ Write out/collection.json (normalized) and out/raw/*.json (as received)
│
├─ 2. Import   (npm run import)
│     In one database transaction:
│     ├─ update locations and hours
│     ├─ for each menu: skip it if unchanged, otherwise store a new snapshot + its items
│     ├─ compare a changed menu with the previous snapshot of the same hall and date
│     └─ alert students whose dietary profile avoids a newly declared allergen
│     Then log the run in collector_runs (also when it failed)
│
└─ 3. Upload out/ as a downloadable artifact, kept 30 days
```

### Why a browser instead of calling Sodexo's API

The menus come from `api-prd.sodexomyway.net/v0.2/data/menu/{locationId}/{menuId}?date=YYYY-MM-DD`. Called directly, it answers `401 Please provide a valid 'API-Key' HTTP Header`. The UC Dining site's own JavaScript obtains that key while the page runs, and the menu isn't in the page's HTML.

We could dig the key out and call the API ourselves, but the key can change without notice and copying it out of their app is the kind of thing a site owner objects to. Instead the collector opens the page in a real browser, uses the site the way a visitor does, and keeps the responses the page receives. If Sodexo changes how the key works, the collector keeps working.

The location directory, by contrast, *is* in the page's HTML (as `window.__PRELOADED_STATE__`), so that part is one ordinary request with no browser.

### Being a polite visitor

UC Dining's `robots.txt` asks automated visitors not to crawl the site (`Disallow: /`). The team still needs to confirm with UC Dining that this use is OK (see [Limits and open questions](#limits-and-open-questions)). Until then the collector keeps its footprint small:

- **Once a day**: 1 directory request plus 4 page visits and 28 menu responses, about the same as one person checking each hall's week.
- **Slow**: 1.5 s between dates, 3 s between halls (`src/config.mjs`). A full run takes about 4 minutes.
- **Light**: images, fonts and video aren't downloaded.
- **Honest**: the user agent ends in `SafeBiteMenuCollector/0.1 (+https://github.com/AGray551/SafeBite)` so UC Dining can see who is visiting and find us.
- **Privacy**: it declines optional cookies on the consent dialog.

## One-time setup

Someone with access to the Supabase project and the GitHub repository's settings does this once.

1. **Apply the migrations** in `supabase/migrations/` to the team project, in filename order: `20261201195850_dining_data_pipeline.sql`, then `20261201195915_collector_runs.sql` (Supabase dashboard → SQL Editor → paste → Run). Then paste `supabase/tests/rls_check.sql` and run it. It should end with `RLS CHECK PASSED`.
2. **Get the database connection string.** In the Supabase dashboard, click **Connect** (top bar) → **Connection string** → **Session pooler**, and copy it. Replace `[YOUR-PASSWORD]` with the database password (Project Settings → Database; reset it there if nobody knows it).
   - Use the **session pooler** string, not "Direct connection". The direct address only works over IPv6, which GitHub's machines don't have.
   - This string gives full access to the database and skips row level security. Treat it like a password: never commit it, never put it in the web app.
3. **Add it as a GitHub secret.** In the repository: **Settings → Secrets and variables → Actions → New repository secret**, name `SUPABASE_DB_URL`, value the string from step 2.
4. **Load the seed data** (optional but recommended, so older dates have menus): from your computer, run the seed import below.
5. **Merge to `main`.** Scheduled workflows only run from the default branch. Then start the first run by hand ([below](#running-it-in-github-actions)) instead of waiting for tomorrow morning.

## Running it on your computer

Needs Node 20.9 or newer (CI uses 22, from `.nvmrc`).

```bash
cd collector
npm install
npx playwright install chromium   # once; downloads the headless browser (~100 MB)
```

**Collect** (writes `out/`, doesn't touch the database):

```bash
npm run collect                               # today + 6 days, every hall with a menu
npm run collect -- --days 1                   # just today
npm run collect -- --only center-court        # one hall (ids as in the app)
```

**Import** needs the connection string. Copy `.env.example` to `.env` and fill in `SUPABASE_DB_URL` (`.env` is git-ignored), then:

```bash
npm run import -- --dry-run      # does everything inside a transaction, then rolls back
npm run import                   # imports out/collection.json for real
```

**Seed import** (the 2026-10-19 export; safe to run more than once, already-loaded menus are skipped):

```bash
npm run import -- ../data/uc-dining/uc-dining-expanded-export.json --source seed
```

**Tests** (no browser or database needed):

```bash
npm test
```

They run the normalizer and directory parser on saved real responses (`test/fixtures/`), and run the importer against PGlite, an in-process Postgres, with every migration in `supabase/migrations/` applied. That includes the seed import acceptance totals from [docs/dining-data-import.md](../docs/dining-data-import.md) and `supabase/tests/rls_check.sql`. The tests also run in CI (`.github/workflows/collector.yml`) on every change to the collector, the migrations or the seed.

## Running it in GitHub Actions

The workflow is [`.github/workflows/collect-menus.yml`](../.github/workflows/collect-menus.yml).

- **Automatically:** every day at 10:17 UTC. GitHub can start scheduled runs some minutes late.
- **By hand:** repository → **Actions** → **Collect menus** → **Run workflow**. You can set how many days to collect and turn on **dry run** to try an import without saving anything.

Each run's page shows the log of every step. **Artifacts** at the bottom has `menus-<run id>`, a zip of `out/` with `collection.json` and every raw response.

**Cost:** about 4–5 minutes a day, well inside GitHub's free minutes (and free with no limit if the repository is public).

**Keep it alive:** GitHub turns off scheduled workflows in a repository with no activity for 60 days. Any commit turns them back on, or re-enable it on the Actions tab.

## Checking that it's working

In the Supabase SQL Editor:

```sql
-- Recent runs: did they succeed, and what did they do?
select started_at, status, snapshots_inserted, snapshots_unchanged, items_inserted,
       changes_detected, alerts_created, errors, run_url
from collector_runs order by started_at desc limit 10;

-- The newest menu per hall and date
select distinct on (location_id, service_date)
       location_id, service_date, retrieved_at, source_item_count
from menu_snapshots
where service_date >= current_date
order by location_id, service_date, retrieved_at desc;
```

| Run status  | Meaning                                                                                                   |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| `succeeded` | Every hall and date came back and was imported.                                                           |
| `partial`   | What came back was imported, but some halls or dates failed; see `errors`. The workflow run is marked red. |
| `failed`    | Nothing was imported (site down, layout changed, bad file, database error). Existing menus are untouched.  |
| `running`   | Started and never finished, which usually means the job was cancelled or timed out.                        |

`snapshots_unchanged` is normal and usually the biggest number: the collector fetches the coming week every day, and a menu that hasn't changed since yesterday isn't stored again.

## When it breaks

A failed or partial run turns the workflow red, and GitHub emails the person who last changed the workflow's schedule. Students keep seeing the last good menus, with their "last updated" time. Look at the run's log, then:

| Symptom in the log                                                                         | Likely cause and fix                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Directory failed: ... no __PRELOADED_STATE__` / `no location list`                        | UC Dining redesigned the locations page. Save the new page, find where locations live now, and update `src/directory.mjs` and `test/fixtures/locations-directory.json`.                                                                                                     |
| `page.waitForResponse: Timeout` on today's date                                            | The page didn't request a menu. The site may be down, the hall's page moved, or the API path changed (check `MENU_API_PATH` in `src/config.mjs` against the browser's Network tab).                                                                                          |
| `The site does not offer this date`                                                        | The date picker doesn't show that day (it normally shows about two weeks). Harmless if it's only the last days; otherwise lower `--days`.                                                                                                                                    |
| `locator.click: Timeout` on later dates                                                    | Something covers the date picker (a new pop-up) or its markup changed. Run the collector locally with `chromium.launch({ headless: false })` in `src/browser.mjs` to watch it, and update the selector `li.dateDayItem[aria-label$="..."]` or `declineOptionalCookies`.    |
| `HTTP 401` / `403` / `429` on menus                                                        | Sodexo is refusing the collector. Stop and talk to UC Dining; don't try to get around it.                                                                                                                                                                                  |
| `Menu response ... is not a list of meals`                                                 | The menu format changed. Compare a file in the run's `raw/` artifact with `test/fixtures/center-court-menu.json` and update `src/normalize.mjs` and its tests.                                                                                                               |
| `SUPABASE_DB_URL is not set`                                                               | The repository secret is missing or misspelled (step 3 of setup).                                                                                                                                                                                                         |
| `ENOTFOUND` / `ENETUNREACH` / timeout connecting                                           | Wrong connection string, probably "Direct connection" instead of "Session pooler".                                                                                                                                                                                         |
| `password authentication failed`                                                           | The database password in the secret is wrong or was reset.                                                                                                                                                                                                                |
| `relation "public.collector_runs" does not exist`                                          | The migrations aren't applied (step 1 of setup).                                                                                                                                                                                                                          |
| `Invalid import file: ...`                                                                 | The collected data broke a safety rule (for example an allergen list that's both "missing" and present). Nothing was imported. Look at the raw response; it's a normalizer bug or a new Sodexo format.                                                                    |

To re-import an older collection, download its artifact, unzip it, and run `npm run import -- path/to/collection.json`. Snapshots already stored are skipped.

## Data rules it keeps

These come from [data/uc-dining/README.md](../data/uc-dining/README.md) and [docs/dining-data-import.md](../docs/dining-data-import.md). The tests check each one.

- **No allergen list is not an empty list.** If Sodexo sends no allergen list, `allergens` is `null` and `allergen_data_status` is `missing`. An empty list is `[]` with status `reported_empty_not_safety_verified`: Sodexo listed nothing, which is **not** a promise the food is allergen-free. The importer refuses a file that mixes these up.
- **Missing nutrition is `null`, not 0.** Values are parsed from Sodexo's strings (`"8g"`, `"185mg"`, bare `"17"`), and the original string is kept in `raw`.
- **Snapshots are never changed.** Each collection of a hall's date that differs from the last one is a new row. The app shows the newest. Old ones stay for history and change detection.
- **A failed request is not an empty menu.** An HTTP error, timeout or unreadable response is recorded in `errors` and nothing is stored for that date. Only a successful response with no items becomes an empty snapshot (`empty_response_reason_unknown`), and that still doesn't mean the hall is closed.
- **Item ids last for one snapshot only.** Sodexo sends `menuItemId: 0`, so there's no lasting recipe id. Item ids look like `center-court_2026-12-01_20261201T101702Z-14`. Don't use them as permanent favorites.
- **Changes are matched by meal, station and name**, ignoring case and spacing. If a name appears twice at the same station and meal, it's skipped rather than guessed. A change is recorded only for a new item, different ingredients, or a newly declared allergen (`contains: true`). A missing list can never cause an "added allergen".
- **Alerts go to students whose dietary profile lists that allergen** (`dietary_profiles.avoid`). Sodexo codes are mapped to the app's ids in `src/allergens.mjs` (`SESAME_SEEDS` → `sesame`, `SO` → `soy`, `TREE_NUTS` → `tree-nuts`, …).

## Files

| File                          | What it does                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `src/config.mjs`              | Every setting: URLs, time zone, days to collect, delays, timeouts, user agent.                      |
| `src/collect.mjs`             | `npm run collect`: directory → browser → normalize → `out/`.                                        |
| `src/directory.mjs`           | Reads locations, hours and menu ids from the locations page.                                        |
| `src/browser.mjs`             | Drives headless Chromium through each hall's date picker and keeps the menu responses.              |
| `src/normalize.mjs`           | One raw menu response → one snapshot in the seed export's shape; content hashes.                    |
| `src/dates.mjs`               | Eastern-time "today", date ranges, the date picker's labels.                                        |
| `src/import.mjs`              | `npm run import`: connects to Postgres and runs the importer.                                       |
| `src/importer.mjs`            | Validation, the transaction, snapshots, change detection, alerts, the run log.                      |
| `src/compare.mjs`             | Matches items between two snapshots and classifies what changed.                                    |
| `src/allergens.mjs`           | Sodexo allergen codes → the app's allergen ids.                                                     |
| `src/hash.mjs`                | Key-order-independent SHA-256 of JSON.                                                              |
| `test/`                       | `node:test` tests; `fixtures/` holds trimmed real UC Dining responses from 2026-12-01.              |
| `out/`                        | Collector output (git-ignored).                                                                     |

The code is plain JavaScript modules (`.mjs`) with JSDoc types and `// @ts-check`, like `scripts/generate-mock-fixtures.mjs`, so it runs with no build step. Editors still type-check it.

## Limits and open questions

- **Permission.** `robots.txt` asks bots not to crawl. Before relying on this for the final demo, the team should ask UC Dining whether this is acceptable, or whether they can provide a feed. If they say no, turn off the workflow (Actions → Collect menus → ⋯ → Disable workflow).
- **Only 4 locations publish menus.** Cafés and retail spots have no menu on the site, so they stay `no_structured_menu_observed`. Stadium View has a menu id but has returned no items so far.
- **Locations aren't deleted.** A location that disappears from the directory (the seed's `market`, Market on Main, isn't listed as of 2026-12-01) keeps its last row. Nothing in the database removes it.
- **The web app doesn't read this yet.** It still uses the sample data. Reading halls and menus from Supabase is the next step on the [roadmap](../docs/roadmap.md).
- **Alerts for favorited items** (architecture.md mentions them) aren't sent, because favorites store per-snapshot item ids that don't carry over to the next day. That needs a lasting item identity first (for example the meal/station/name key `src/compare.mjs` already uses).
