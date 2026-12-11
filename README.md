# BOKAMOSO HoopsAnalytics

A Vercel-ready basketball tournament dashboard backed by Supabase. It includes team and
player roster management, game scores, player box scores, standings, and season leaders.
Games can be recorded between tournament teams, outside clubs, schools, national teams, or
other international opponents without adding those opponents to the tournament roster.

## Run locally

1. Install Node.js 20.19+ or 22.12+.
2. Install dependencies with `npm install`.
3. Optionally copy `.env.example` to `.env.local` and set your Supabase project URL and anon/publishable key. Without these values, the app runs in local demo mode and saves data in the current browser.
4. Start the development server with `npm run dev`.

Supabase mode expects the tables in [`supabase/schema.sql`](./supabase/schema.sql). If you have
already run an older version of the schema, rerun the updated SQL to add external-opponent
support and preserve historical game records when a team is deleted. Local demo data does not
sync across browsers or devices.

Player box-score fields accept non-negative whole numbers or `NA` when a stat was not
recorded. Unavailable stats are excluded from totals and MVP impact calculations rather than
counted as zero. The dashboard shows scoring leaders separately from the all-around MVP and
selects the All-Bokamoso First Team from the top five recorded MVP impact scores.

## Deploy to Vercel

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the GitHub repository.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under the Vercel project's
   **Settings → Environment Variables**. Use the project URL and the anon/publishable key
   from Supabase **Project Settings → API**.
4. Deploy. Vercel detects Vite automatically; the build command is `npm run build` and the
   output directory is `dist`.

The frontend must only use the anon/publishable key. Never add a Supabase `service_role`
key to frontend code or Vercel variables used by this client app.

## Database access note

The Supabase schema grants public users read-only access and uses an `admin_users` table plus
the `is_admin()` RLS helper for writes. Add an administrator's UUID to `public.admin_users`
after they create a Supabase Auth account. Public visitors do not receive write access.