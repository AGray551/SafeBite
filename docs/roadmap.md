# Roadmap

Where SafeBite stands and what comes next. **Status as of 2026-11-02**, checked against `main`, the team's Supabase project and the test suite. Owners and dates live on the [GitHub Project](https://github.com/users/AGray551/projects/4); this page links the relevant issues.

## Status by phase

| Phase                      | Status               | Where it stands                                                                                                                                                |
| -------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Planning & Architecture | Mostly done          | Architecture and data model are documented ([architecture.md](architecture.md), [database.md](database.md)). Hosting is still open; scraping uses a headless browser on GitHub Actions ([collector/README.md](../collector/README.md)). |
| 2. UX & Prototype          | Done                 | The web app implements the designs, including accessible light/dark themes.                                                                                    |
| 3. Backend Foundation      | In progress          | Supabase accounts and the student tables are **live**. The daily collector and importer are **built and tested** (2026-12-01); the dining-data migrations are **not applied** yet. |
| 4. Student Web App         | Built on sample data | Every must-have screen works. Menus come from the 2026-10-19 UC Dining export (a snapshot), not live data.                                                     |
| 5. Crowd, Orders & Admin   | Deferred             | Out of scope for v1; see the [project README](../README.md#later-needs-data-or-access-we-dont-have-yet).                                                       |
| 6. Integration & Testing   | In progress          | 210 automated tests pass; the live database check blocks 11 of 11 unauthorized actions; sign-up and sign-in work against the live project.                     |
| 7. Final Delivery          | Not started          | A test build runs on Vercel; the final host isn't chosen.                                                                                                      |

## What's live in Supabase

| Piece                                                                                    | Live?  | Notes                                                                                                     |
| ---------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------- |
| Accounts (email + password, email confirmation)                                          | Yes    | Three accounts created, confirmed and signed in.                                                          |
| `dietary_profiles`, `favorites`, `reports` + RLS                                         | Yes    | Migration `20261019215226_student_accounts`. Profile saving verified live; favorites and reports not yet. |
| `dining_locations`, `menu_snapshots`, `menu_items`, `menu_item_changes`, `safety_alerts` | **No** | Migration `20261021234529_dining_data_pipeline` is in the repo but not applied.                           |
| `collector_runs`                                                                          | **No** | Migration `20261201150000_collector_runs`; logs each collection.                                          |
| Importer for the UC Dining export                                                        | **No** | Built in [`collector/`](../collector/README.md); runs once the migrations are applied.                    |
| Daily menu collector                                                                     | **No** | Built (`.github/workflows/collect-menus.yml`); needs the `SUPABASE_DB_URL` secret and a merge to `main`.  |

## Done since the last update (Oct 19 – Nov 2)

- Supabase project with the student account tables, row level security and a rerunnable check ([rls.md](rls.md)).
- Email + password sign-in, with email confirmation for new accounts ([authentication.md](authentication.md)).
- Real UC Dining seed export turned into the app's sample data (`data/uc-dining/`, `scripts/generate-mock-fixtures.mjs`).
- Dining-data schema and import contract ([dining-data-import.md](dining-data-import.md)).
- New screens: separate sign-up and sign-in, For You, nutrition scores, location logos.
- Documentation for setup, security and the data model (this folder).

## Next up, in order

Each step unblocks the next. Issue links point at the closest existing ticket.

1. **Apply the dining-data migrations** (`dining_data_pipeline`, then `collector_runs`) to the team project, rerun the Security Advisor, and run [`supabase/tests/rls_check.sql`](../supabase/tests/rls_check.sql), which now covers the new tables. ([#23](https://github.com/AGray551/SafeBite/issues/23))
2. **Turn on the collector:** add the `SUPABASE_DB_URL` repository secret, run the seed import, and start the first collection by hand ([collector/README.md](../collector/README.md#one-time-setup)). The importer itself is built. ([#28](https://github.com/AGray551/SafeBite/issues/28))
3. **Read dining data from Supabase** in the web app: a `SafeBiteApi` implementation for halls, menus, items and alerts that replaces the sample data. ([#27](https://github.com/AGray551/SafeBite/issues/27))
4. **Show safety alerts from `safety_alerts`.** The importer already creates them for students whose profile avoids a newly declared allergen. ([#50](https://github.com/AGray551/SafeBite/issues/50))
5. **Test the student flows live:** save and remove favorites, send a report, edit and delete a profile. ([#63](https://github.com/AGray551/SafeBite/issues/63), [#71](https://github.com/AGray551/SafeBite/issues/71))
6. **Settle email delivery before the demo** (see [Decisions needed](#decisions-needed)).
7. **Add password reset:** a "Forgot password?" flow and a "set a new password" screen. Supabase supports it. ([#24](https://github.com/AGray551/SafeBite/issues/24))
8. **Choose hosting**, then set its environment variables and add its address to Supabase's Site URL and Redirect URLs ([supabase-setup.md](supabase-setup.md#hosting-the-app-later)). ([#77](https://github.com/AGray551/SafeBite/issues/77))
9. **Accessibility, browsers and usability:** keyboard and screen-reader testing, cross-browser testing, and a student usability study. ([#65](https://github.com/AGray551/SafeBite/issues/65), [#75](https://github.com/AGray551/SafeBite/issues/75), [#67](https://github.com/AGray551/SafeBite/issues/67))
10. **Ask UC Dining about the collector** (see Scraping below), and give menu items a lasting identity so favorites carry across days and can trigger alerts.

## Decisions needed

| Decision                   | Options                                                                                                | Why it matters                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Email delivery for sign-up | Custom SMTP through a free service such as Resend or Brevo **or** turn off **Confirm email** for the demo | Supabase's built-in sender allows only about 2 emails an hour for the whole project, so a demo with several sign-ups will hit the limit. |
| Hosting                    | Keep Vercel or move                                                                                    | Decides where environment variables and redirect URLs are set.                                                                             |
| Scraping                   | Confirm with UC Dining that the daily collector is OK; its `robots.txt` says `Disallow: /`              | The collector is built and runs once a day at a low rate ([collector/README.md](../collector/README.md#being-a-polite-visitor)). If UC Dining says no, disable the workflow. |
| Applying migrations        | Name one person who applies merged migrations to the shared project                                    | Avoids applying one twice or forgetting one.                                                                                               |

## Known limits

Tracked in [security.md](security.md#known-limits): report spam, guest data in the browser, allergen-data accuracy, and leaked-password protection, which needs Supabase's Pro plan.
