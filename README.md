# BOKAMOSO HoopsAnalytics

A Vercel-ready basketball tournament dashboard backed by Supabase. It includes team and
player roster management, game scores, player box scores, standings, and season leaders.

## Run locally

1. Install Node.js 20.19+ or 22.12+.
2. Install dependencies with `npm install`.
3. Optionally copy `.env.example` to `.env.local` and set your Supabase project URL and anon/publishable key. Without these values, the app runs in local demo mode and saves data in the current browser.
4. Start the development server with `npm run dev`.

Supabase mode expects the tables in [`supabase/schema.sql`](./supabase/schema.sql). If you have
already run the schema in Supabase, do not run it again just to deploy the frontend. Local demo
data does not sync across browsers or devices.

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

The schema's current RLS policies grant unauthenticated public users full read/write access.
That is convenient for a quick tournament, but anyone with the app can change its data. Add
Supabase Auth and restrict the policies before using private or production data.