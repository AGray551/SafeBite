# SafeBite web app

The student-facing SafeBite frontend: a responsive React app for finding UC dining locations, browsing menus and checking every item against your allergies and dietary preferences.

It runs **without a backend** today: an in-browser mock API serves sample data. Student accounts can use [Supabase](../docs/supabase-setup.md) (set two environment variables), and as soon as the real dining API exists, one more variable switches menus over to it.

## Getting started

Requires Node 20.9+ (Node 22 LTS recommended, see `.nvmrc`).

```bash
cd web
npm install
npm run dev
```

Open http://localhost:5173. To try the full flow, choose **Get Started**, create an account (any email works against the mock API), and set up a dietary profile.

| Script                            | What it does                                    |
| --------------------------------- | ----------------------------------------------- |
| `npm run dev`                     | Start the dev server with hot reload            |
| `npm run build`                   | Typecheck and build for production into `dist/` |
| `npm run preview`                 | Serve the production build locally              |
| `npm run lint`                    | ESLint (including accessibility rules)          |
| `npm run format` / `format:check` | Prettier (with Tailwind class sorting)          |
| `npm run typecheck`               | TypeScript only                                 |
| `npm test` / `test:run`           | Vitest in watch mode / once                     |

CI (`.github/workflows/web.yml`) runs lint, format check, typecheck, tests and build on every PR that touches `web/`.

## Tech stack and why

| Concern                   | Choice                             | Why                                                                                                                                                 |
| ------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build tool                | **Vite**                           | Fast dev server, simple config, static output that can be hosted anywhere. We don't need server rendering since the backend will be a separate API. |
| UI                        | **React 19 + TypeScript (strict)** | The team knows React; strict types catch data-shape bugs early.                                                                                     |
| Routing                   | **React Router 7**                 | Standard for SPAs; every page is lazy-loaded into its own chunk.                                                                                    |
| Server data               | **TanStack Query**                 | Caching, loading/error states and refetching for API data; optimistic updates for favorites.                                                        |
| Validation / API contract | **zod**                            | Domain types are inferred from schemas, and API responses are validated against them.                                                               |
| Styling                   | **Tailwind CSS v4**                | Design tokens from the wireframes live in one CSS file as variables.                                                                                |
| Icons                     | **lucide-react**                   | Consistent, tree-shakeable icon set.                                                                                                                |
| Map                       | **Leaflet + react-leaflet**        | Free OpenStreetMap tiles, no API key needed.                                                                                                        |
| Accounts                  | **Supabase** (`supabase-js`)       | Hosted email + password auth with email confirmation and signed sessions; row level security protects student data.                                 |
| Tests                     | **Vitest + Testing Library**       | Same config as Vite, fast, and tests behaviour the way users see it.                                                                                |

## Project structure

```
src/
  api/            Everything that talks to the backend
    schemas.ts      zod schemas = domain types = API contract
    client.ts       SafeBiteApi interface every screen depends on
    http/           Real REST client (used when VITE_API_BASE_URL is set)
    mock/           In-browser mock client + sample data
    supabase/       Accounts in Supabase (used when VITE_SUPABASE_URL is set)
    queries.ts      React Query hooks (one per endpoint)
  app/            App root, providers and route table
  components/
    layout/         App shell, nav, page header
    ui/             Reusable building blocks (Button, Chip, Switch, ...)
  features/       One folder per area of the app
    auth/ onboarding/ home/ dining/ menu/ search/
    favorites/ alerts/ profile/ settings/ safety/ errors/
  lib/            Small framework-free helpers (time, labels, cn)
  styles/         Tailwind entry + design tokens, fonts
```

Conventions:

- Import with the `@/` alias (`@/features/safety/assess`) instead of long relative paths.
- Screens never call `fetch` directly; they use hooks from `api/queries.ts`.
- Keep business rules in plain functions with tests (see `features/safety/assess.ts`).

## Connecting Supabase (accounts)

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the Supabase dashboard (**Project Settings → API Keys**).
3. Restart `npm run dev`.

Supabase handles sign-up (with email confirmation), email + password sign-in, sign-out, session refresh, and the JWT sent to any backend. Signed-in students' dietary profile, favorites and reports are stored in Supabase. Halls, menus, items and alerts still come from the sample data until the importer fills Supabase (see [docs/roadmap.md](../docs/roadmap.md)), or from the REST API if `VITE_API_BASE_URL` is set. Guests keep their profile and favorites on the device. Teammates: follow [docs/local-setup.md](../docs/local-setup.md). One-time project setup (schema, auth settings) is in [docs/supabase-setup.md](../docs/supabase-setup.md).

If the project requires email confirmation, sign-up shows "Check your email" and the link in the email opens `/auth/callback`, which signs the student in.

## Connecting the backend

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_API_BASE_URL` (e.g. `http://localhost:8000/api`).
3. Restart `npm run dev`.

`src/api/index.ts` switches from the mock to `http/httpClient.ts` automatically. Set `VITE_USE_MOCK_API=true` to force the mock again (for accounts too, even when Supabase is set).

### Proposed REST endpoints

All responses are JSON and must match the schemas in `src/api/schemas.ts`. Authenticated requests send `Authorization: Bearer <token>`. When Supabase is configured, that token is the student's Supabase access token (a JWT the backend can verify with the project's JWT keys), and the `/auth/*`, `/me/profile`, `/me/favorites` and `/reports` endpoints aren't used because those live in Supabase.

| Method             | Path                                         | Returns                                           |
| ------------------ | -------------------------------------------- | ------------------------------------------------- |
| GET                | `/halls`                                     | `DiningHall[]`                                    |
| GET                | `/halls/:hallId`                             | `DiningHall`                                      |
| GET                | `/menus?date=YYYY-MM-DD&mealPeriod=lunch`    | `Menu[]` (one per location)                       |
| GET                | `/halls/:hallId/menu?date=&mealPeriod=`      | `Menu`                                            |
| GET                | `/items/:itemId`                             | `MenuItem`                                        |
| GET                | `/items?ids=a,b,c`                           | `MenuItem[]`                                      |
| GET                | `/items/search?q=&date=&mealPeriod=&hallId=` | `MenuItem[]`                                      |
| GET / PUT / DELETE | `/me/profile`                                | `DietaryProfile \| null` / `DietaryProfile` / 204 |
| GET                | `/me/favorites`                              | `Favorites`                                       |
| PUT / DELETE       | `/me/favorites/items/:itemId`                | `Favorites`                                       |
| PUT / DELETE       | `/me/favorites/halls/:hallId`                | `Favorites`                                       |
| GET                | `/me/alerts`                                 | `SafetyAlert[]`                                   |
| POST               | `/me/alerts/:alertId/read`                   | `SafetyAlert`                                     |
| POST               | `/reports`                                   | `Report` (body: `NewReport`)                      |

Notes for the backend/scraper:

- `MenuItem.allergens` must be `null` when the scraper couldn't find allergen data. The UI then shows **Not checked**, never **Safe**.
- `Menu.updatedAt` and `MenuItem.updatedAt` drive the "last updated" text; data older than 24 hours (`STALE_AFTER_HOURS` in `lib/time.ts`) shows an out-of-date warning.
- Set `MenuItem.ingredientsChangedAt` when a scrape changes an item's ingredients, and create a `SafetyAlert` for students who avoid the added allergen or saved the item. `mock/mockClient.ts → computeAlerts()` shows the intended rule.
- Safety status (Safe / Caution / Avoid) is computed on the client in `features/safety/assess.ts`, so it updates instantly when a student edits their profile. If the backend ever needs it too (e.g. for push notifications), port the same rules.

## Safety rules

| Profile setting | Item contains it                    | Item may contain it |
| --------------- | ----------------------------------- | ------------------- |
| Allergy         | **Avoid**                           | Caution             |
| Intolerance     | Caution                             | Caution             |
| Preference      | not flagged (hidden by Safe for Me) | not flagged         |

Status is always shown with an icon, a word **and** a border style (solid, dashed, filled, dotted), never color alone. "Safe for Me" hides items marked Avoid or that don't meet the student's dietary preferences, and screens always say how many items were hidden.

## What's placeholder for now

- **Sample data:** menus come from the 2026-10-19 UC Dining export (`mock/realFixtures.ts`), a snapshot rather than live data, until the importer loads it into Supabase.
- **Map tiles:** the map uses Leaflet with the public OpenStreetMap tile server, which is fine for development and demos. For a public launch, switch `TILE_URL` in `features/dining/CampusMap.tsx` to a tile provider with a usage plan (OpenStreetMap's tile policy doesn't allow heavy production traffic).
- **Photos:** food images are placeholders until the scraper collects them.
- **Password reset** isn't wired up yet. Supabase supports it (`resetPasswordForEmail`); it needs a "set a new password" screen.
- **Notification toggles** are saved per device; delivering notifications needs the backend.
- Out of scope for v1 (per the project README): the staff admin dashboard, crowd levels / wait times, and pre-ordering.

## UC Dining mock data

The frontend’s default dining API uses the real UC Dining seed export in `../data/uc-dining/`. After updating that export, regenerate the browser fixture from the repository root:

```sh
node scripts/generate-mock-fixtures.mjs
```
