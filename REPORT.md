# Repository Review Report

## 1. Project and architecture

BOKAMOSO HoopsAnalytics is a responsive basketball tournament dashboard deployed through Vercel. It is a Vite 8 + React 19 + TypeScript single-page application. Supabase provides optional shared database and authentication storage; the app otherwise runs in browser-local demo mode.

- Package manager: npm
- Frontend: React 19, React DOM, TypeScript
- Styling: static CSS
- Backend/database: Supabase PostgreSQL with Supabase Auth and Row Level Security
- Hosting: Vercel
- Validation: Zod
- Unit tests: Vitest
- Browser tests: Playwright
- Public content: overview, teams, players, games/box scores and privacy information

The application reads public team, player and match data. Supabase write operations are restricted by RLS to UUIDs listed in `public.admin_users`.
Games support named opponents outside the tournament; linked tournament teams are optional.

## 2. Findings and fixes

| Severity | Area | Finding | Fix |
|---|---|---|---|
| Critical | Supabase authorization | Public anonymous users previously had full insert/update/delete access through `FOR ALL` RLS policies. | Replaced policies with public SELECT policies and admin-only ALL policies backed by `admin_users` and `is_admin()`. |
| High | Authentication | The SPA had no sign-in gate or server-enforced admin check. | Added Supabase Auth sign-in/sign-out UI and RPC/RLS checks on mutations. |
| Medium | Privacy | Full names and photos were always public; no privacy controls or takedown route existed. | Added player privacy flags, hidden-name rendering and a privacy/data-request page. |
| Medium | Images | Arbitrary image URLs could load third-party trackers or non-HTTPS content. | Limited image fields to valid HTTPS URLs and removed the external Google Fonts request. |
| Medium | Headers | No security headers or CSP were configured. | Added HSTS, CSP, frame, MIME, referrer and permissions headers in `vercel.json`. |
| Medium | Validation | Forms trusted user input and could store invalid values. | Added Zod validation for team, player and match forms. |
| Medium | Stat calculations | Standings and totals had inline logic and no verification. | Extracted standings/totals helpers and added known-sample Vitest coverage. |
| Medium | Reliability | Database/configuration failures could appear as silent or raw errors. | Added loading, empty, setup, friendly error and application error-boundary states. |
| Medium | SEO | Missing favicon, robots, sitemap, social metadata and health endpoint. | Added favicon, robots/sitemap, Open Graph metadata and `/health.json`. |
| Medium | Deployment | No CI workflow or browser test suite existed. | Added GitHub Actions lint/test/build workflow and Playwright desktop/mobile checks. |
| Low | Custom failures | No static custom 404/500 content was included. | Added static 404 and 500 pages. |

No API keys or Supabase service-role keys were found in source or git history. The only configured public values are placeholders or client-side environment names.

## 3. Tests and commands

- `npm run lint` - TypeScript and type-check validation
- `npm test` - Vitest unit tests
- `npm run build` - production build
- `npm run test:e2e` - Playwright desktop/mobile tests

Stat tests cover division by zero, zero-attempt shooting percentages, win/loss standings, ties and player totals.

Playwright coverage verifies desktop/mobile navigation, local team creation, player navigation and the privacy page.

Local production Lighthouse results:

- Performance: 100
- Accessibility: 94
- Best Practices: 100
- SEO: 100

## 4. Remaining risks and manual tasks

1. **Admin setup:** Create Supabase Auth users and insert their UUIDs into `public.admin_users`. Do not expose the admin table publicly.
2. **Run the updated schema:** Review it before executing in production. Existing public data should be audited for minor privacy.
3. **Supabase credentials:** Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel Production and Preview only. Never use `service_role` in a Vite variable.
4. **DNS/production verification:** Confirm the live domain resolves and Vercel serves the latest deployment.
5. **Legal:** Confirm jurisdiction-specific child privacy, consent and retention requirements. The repository cannot determine South African POPIA/GDPR applicability.
6. **Takedown/contact:** Publish the real tournament administrator email or correction-request route in the privacy page.
7. **Keys:** Rotate the Supabase anon/publishable key only if it was ever real and exposed outside Vercel configuration. No real exposed key was found.
8. **Monitoring:** Add Sentry/error monitoring and external uptime monitoring.
9. **Backups:** Configure Supabase point-in-time recovery or scheduled backups before a production tournament.
10. **Public ranking review:** Negative or shame-oriented rankings should remain disabled; maintain positive, on-court-leader presentation.

## 5. Maintenance checklist

- Every season: remove inactive admins and old staff sessions; review `admin_users`.
- Every season: back up and review public player names/photos and privacy exceptions.
- Monthly: run `npm audit`, `npm test`, `npm run build` and browser tests.
- Monthly: review Supabase logs, RLS policies and failed authentication attempts.
- On dependency updates: rerun unit/E2E tests and preview deployment smoke checks.
- Quarterly: review privacy policy, takedown route and data-retention purpose.
