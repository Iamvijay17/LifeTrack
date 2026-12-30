# Performance

Numbers here come from existing audits and from measuring the committed `apps/web/dist` build found in the working tree (built 2026-11-04, **before** the Food & Nutrition and exercise-database work). Re-measure with
`node apps/web/scripts/measure-perf.mjs` (lab: 4× CPU throttle, slow-4G; "compare runs against each other, not against a real device") and `pnpm verify:bundles` before relying on them.

## 1. Web loading

| Technique | Where |
| --- | --- |
| Every page is a lazy chunk (`lazyPage`, not `React.lazy`, see below); the shell does not import chart code | `src/App.jsx`, `lib/lazyPage.jsx`, `components/shared/chartParts.jsx` vs `charts.jsx` |
| No page waits for the chart library, the form library or the dashboard grid: it shows its text and numbers and fetches them on demand. `lazyFile(load)` gives `part(name, placeholder)` for what is on the page and `dialog(name)` for what opens later (fetched as soon as the page is up). Only `/settings`, which is nothing but forms, imports them. A unit test follows the imports of every page | `lib/lazyFile.jsx`, `tests/pageWeight.test.js` |
| Three shared files (entry, frame, icons) instead of about eighty small ones; the shared packages are marked free of side effects, so the entry holds only what it uses | `scripts/first-load.js`, `vite.config.js` |
| Signed in, the browser asks for the frame and the opened page's files together with the entry, not one after the other. A new page needs a line in `PAGE_FILES` (a unit test compares it with the routes) | `scripts/first-load.js`, `public/theme-init.js` |
| Reminders, automations, the notification drawer, the sync window, the tours, the palette's list, setup and banners load once the page is on screen. A failed download is tried again: the files are fetched first and imported when all are here, because Chrome never repeats a failed `import()` | `components/layout/AfterFirstPaint.jsx`, `useAfterFirstPaint.js`, `lib/arrived.js` |
| On a first visit the service worker starts its downloads 4 s after the page has loaded; an installed one is untouched | `src/main.jsx`, `lib/whenSettled.js` |
| Motion engine in its own chunk (`LazyMotion`, `m.*`) | `components/motion/primitives.jsx` |
| Quick-add forms load on first use (≈ 45 KB off the shell) | `features/quick/QuickDialogs.jsx` |
| Fonts self-hosted; only Latin subsets are precached | `index.css`, `vite.config.js` `globIgnores` |
| Backend chosen at build time, so the in-browser dev backend is tree-shaken out of production; its database engine, which demo mode uses too, is only in demo mode's file | `__BACKEND__`, `scripts/first-load.js`, `verify-bundles.mjs` |
| The Supabase client for file storage (9 KB), which LifeTrack does not use, is replaced by an empty stand-in | `lib/noStorage.js`, alias in `vite.config.js` |
| `assets/*` immutable for a year; `sw.js` and manifest never cached | `vercel.json`, `public/_headers` |
| Service worker precaches the shell only (≤ 3 MB per file); exercise photos cached on first view (600 entries / 30 days) | `vite.config.js` |

Measured in the Nov 4 build (gzip): main `index` chunk ≈ 64 KB · shared chunk containing the Supabase client/`useAction` ≈ 65 KB · Recharts chunk ≈ 98 KB (loaded only by chart pages) · forms chunk ≈ 20 KB · 80 JS files, ≈ 1.2 MB
uncompressed JS in total, 1.9 MB `dist`. The Phase 8A audit reports main 63 KB, charts 98 KB, Supabase 68 KB, largest page 11 KB.

### First visit on a slow phone (Dec 30 2026)

Lab: 150 ms latency, 200,000 bytes/s down, 4x CPU slowdown, empty cache, **signed in**, local-mode build, median of 5 visits, old and new build visited in turns. "Title" is when the page's own heading is really visible:
the page content fades in, and LCP does not count what fades in, so LCP mostly tells when the app's frame is there. On the first three pages the element it picks is the "DEV MODE" banner, which only local builds have; read "Title" for the page itself.

| Page | LCP before | LCP now | Title before | Title now | Downloaded | Main thread blocked |
| --- | --- | --- | --- | --- | --- | --- |
| `/` | 5.00 s | 2.65 s | 5.84 s | 3.82 s | 631 → 615 KB | 0.66 → 0.62 s |
| `/planner` | 4.98 s | 2.64 s | 5.84 s | 2.96 s | 611 → 601 KB | 0.50 → 0.44 s |
| `/finance` | 4.98 s | 2.64 s | 7.13 s | 5.02 s | 735 → 723 KB | 1.01 → 0.95 s |
| `/insights` | 6.18 s | 3.17 s | 6.16 s | 3.14 s | 687 → 673 KB | 0.54 → 0.54 s |

Layout shift stays at 0.000 (`/finance` 0.003, as before). Since 2.9.67 the Dashboard has 0.041: on a phone its cards grow to their content once it is there (`DashboardGrid.jsx`). The first grey frame comes slightly later (0.70 → 0.79 s). Later visits, where the service worker has the app: LCP 0.74-1.20 s before, 0.54-0.86 s now.

What stood in the way of 2.5 s: about 286 KB (React, router, motion, styles, the frame) had to arrive before anything of the app could be drawn, which took until 1.9 s at this speed, and running it took another 0.65 s.

### Charts, forms and rarely used windows on demand (Dec 31 2026)

The same lab, 2.9.69 against the build after it, median of 3 visits, in turns:

| Page | LCP before | LCP now | Title before | Title now | Main thread blocked |
| --- | --- | --- | --- | --- | --- |
| `/` | 2.55 s | 2.50 s | 3.69 s | 3.51 s | 0.46 → 0.43 s |
| `/today` | 2.52 s | 2.47 s | 2.74 s | 2.70 s | 0.25 → 0.28 s |
| `/finance` | 2.52 s | 2.47 s | 4.71 s | 2.94 s | 0.69 → 0.56 s |
| `/health` | 2.53 s | 2.46 s | 4.38 s | 2.92 s | 0.48 → 0.41 s |

The heading of Finance, Sleep & Health and Food & Nutrition no longer waits for the charts, which fill their place a moment later. What a page downloads in all is the same, except for `/nutrition` (745 → 641 KB): the point is the order.
What a page needs on top of the shared files before it can show itself (gzip): Finance 217 → 54 KB, Health 215 → 65, Nutrition 236 → 72, Fitness 206 → 53, Jobs 192 → 47, Learning 187 → 44, Reports 144 → 43, Analytics 118 → 15, Notes 90 → 9.

The target of 2.5 s is met in this lab, just. **The production build is about 41 KB heavier**, because it has the Supabase client instead of the local backend, and it waits for the server's answer about the app lock: at this speed that is some 0.2 s more, which is not measured.
In production the entry is 241 KB (248 before) and the frame 33 KB (51 before). Going much lower needs a first screen drawn by the server.

Traps:

- `React.lazy` with `Suspense` keeps a finished page hidden for up to 500 ms after a loader was shown. `lazyFile` and `lazyPage` show it at once.
- Chrome remembers a failed `import()` until the page is loaded again. What must not fail for good is fetched first (`lib/arrived.js`) or comes with a file that is (`AfterFirstPaint.jsx` brings the palette's list).
- Signed out, every address shows the sign-in page, so a measurement that does not sign in measures that page four times.

Measure again (give an old and a new build together, on a quiet machine): `node scripts/measure-pages.mjs dist-old,dist-new 5` in `apps/web`; `--detail` lists every download, `--again` measures a later visit.

## 2. Data access cost (the main scaling limit)

- **Whole-table loads.** Each module fetches all rows of its tables (paged 1000 at a time) and derives views on the device. This keeps the UI instant but cost grows with history: a daily-logging user adds on the order of a few hundred
  to a few thousand rows per year per table (`food_logs` more if every food is logged). The docs consider this fine "for years of normal logging"; there is no server-side range query or incremental sync yet
  (indexes `(user_id, updated_at)` exist on `habit_logs`, `transactions`, `health_logs`, `food_logs` for a future "changed since" fetch).
- **Refresh traffic.** The web store refetches loaded tables on focus/visibility/online (rate-limited by `MIN_SYNC_GAP`), after Realtime reconnects and every 90 s as a safety net when Realtime is not connected. Realtime INSERT/UPDATE
  events are applied directly to the cache (no refetch); DELETE events remove by id.
- **Write path.** One request per write; multi-row operations are single RPCs. Burst refetches are debounced (250 ms).
- **Lists.** Long web lists render a page at a time with "Show more" (`useShowMore`, default step 50; Notes and Job applications use 40). The mobile Planner uses a `SectionList`/`FlatList`; I found no windowing code in the web Planner, and the later UX audit (finding P3 in [UX_AUDIT.md](UX_AUDIT.md)) confirms that the Phase 8A statement that the planner is virtualised is wrong. Finance, Fitness history and Health history are paged/capped per the audit.
- **Search.** Food search runs over ≈ 300 foods in memory with per-food cached indexes (`WeakMap`) and a bounded edit distance; global search scans the loaded tables on the device.

## 3. Rendering and animation

- Only `transform`/`opacity` animate (SVG stroke for rings); hover lift and press are CSS; `AnimatedValue` writes straight to the DOM so counting does not re-render; the dashboard clock re-renders only itself ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)).
- `.lt-glass` blur is limited to the header and mobile tab bar and replaced by a near-solid surface on phones.
- Reduced motion switches count-ups, confetti and large transitions off.
- The Header uses a passive scroll listener and a boolean state, so crossing the 4 px threshold is the only re-render.

## 4. Mobile

Android + iOS export is ≈ 15 MB total for both platforms (JS + assets) per the Phase 8A audit. Notes and jobs page 40 at a time; the Planner tab uses a native list component. The exercise database does **not** ship in the binary: the catalog and each photo are downloaded
from the web deployment. RealtimeSync tears the socket down in the background and rebuilds on foreground. Not profiled on low-end phones.

## 5. Exercise assets

`apps/web/public/exercises` is ≈ 99 MB (1,746 JPEGs + a catalog). They are committed to git (repository clone size) but are **not** precached by the service worker; hosts serve them with a 30-day cache. The catalog JSON is fetched once
per page load and shared by the browser, detail page and "My exercises".

## 6. Database

Indexes follow the access pattern `(user_id, date)` for every dated table, partial indexes for nullable foreign keys, GIN on `notes.tags` and `foods.aliases`; unique partial indexes double as idempotency guards. RLS policies use
`(select auth.uid())` so the function is evaluated once per statement rather than per row. Not measured: query plans on large datasets, PostgREST latency, Realtime fan-out.

## 7. Known performance risks

| Risk | Evidence | Mitigation idea |
| --- | --- | --- |
| Full-table fetch growth (`food_logs`, `workouts`/`exercise_logs`, `transactions`) | Design in `packages/data/src/supabaseAdapter.js` | Range queries by month; incremental fetch using `updated_at` |
| Realtime subscribes to 30 tables × 3 events on one channel | `supabaseAdapter.subscribe` | Subscribe only to tables currently loaded |
| Large Recharts chunk | 98 KB gzip; no page waits for it any more | Replace with a lighter library or hand-rolled SVG for simple charts |
| Repository weight from exercise photos | 99 MB in git | Git LFS or serve photos from object storage/CDN |
| Web store is hand-written | `hooks/store.js` | Consolidate with the TanStack Query approach used on mobile |
| No field performance data | none collected | Add Web Vitals reporting if privacy policy permits |
