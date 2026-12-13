# BOKAMOSO HoopsAnalytics

A Vercel-ready basketball tournament dashboard backed by Supabase. It includes team and
player roster management, game scores, player box scores, standings, and season leaders.
The overview features the top ten MVP and scoring candidates, and the public Newsroom shares
administrator-posted photos and video highlights up to three minutes long. Games can be
recorded between tournament teams, outside clubs, schools, national teams, or other
international opponents without adding those opponents to the tournament roster.

## Run locally

1. Install Node.js 20.19+ or 22.12+.
2. Install dependencies with `npm install`.
3. Optionally copy `.env.example` to `.env.local` and set your Supabase project URL and anon/publishable key. Without these values, the app runs in local demo mode and saves data in the current browser.
4. Start the development server with `npm run dev`.

Local demo editing is enabled only on the development server. Production builds without
Supabase are read-only. Demo data stays in the current browser and does not sync to other
devices.

## Install on a phone or computer

The deployed site is an installable Progressive Web App (PWA). Open it over HTTPS in a
supported browser and choose **Install app** or **Add to Home Screen** from the browser menu.
On iPhone or iPad, open the site in Safari, tap **Share**, then **Add to Home Screen**.

The app shell and static assets are cached for reopening the interface offline after the first
visit. Tournament data, sign-in, and media uploads still need an internet connection to reach
Supabase; offline edits are not queued or synchronized.

## Set up Supabase and the administrator

1. Create a Supabase project. In **SQL Editor**, review and run [`supabase/schema.sql`](./supabase/schema.sql). This also creates privacy-filtered public views, the public newsroom feed and media bucket, and restricts raw player/match reads and writes to administrators. Re-run it when upgrading an existing deployment.
2. In **Authentication → Users**, create your administrator account and verify its email. Public visitors can sign in only if they already have an account; the app has no public sign-up form.
3. Copy that user's UUID and, in SQL Editor, run:

   ```sql
   INSERT INTO public.admin_users (user_id)
   VALUES ('YOUR_AUTH_USER_UUID');
   ```

4. In Vercel, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Project → Settings → Environment Variables** for Production (and Preview only if needed). Get them from Supabase **Project Settings → API**.
5. In Supabase **Authentication → URL Configuration**, set the deployed site as the Site URL and allow its origin in Redirect URLs so password recovery links can return to the app.
6. Redeploy. Open the site and sign in with the administrator account. Confirm visitors see no add/edit/delete controls and cannot mutate raw tables through the Supabase API.

Configure login rate limits and JWT/session lifetime under Supabase **Authentication** settings before launch. The app uses Supabase Auth sessions and its server-side rate limiting; project-level values are not stored in this repository. Set a strong unique password, enable email verification, and remove administrator UUIDs from `admin_users` when access should end.

Password-reset email limits are enforced by Supabase Auth, not by this site. If reset emails are rate-limited, wait for the cooldown and configure a production SMTP provider and appropriate Auth email rate limits in the Supabase dashboard; repeatedly requesting resets will not bypass the limit.

## Live updates and reader capacity

The public dashboard refreshes when an administrator changes teams, players, game scores, box scores, or newsroom posts. It shows an in-page update notice and announces MVP ladder movement while the site is open. The public Realtime event feed contains only the changed table and operation, not player, match, or post content; apply the latest `supabase/schema.sql` for this feed and newsroom support. Newsroom media is publicly viewable, while only administrators can upload to its storage bucket. Before launch, confirm the Supabase project's Realtime concurrent-connection quota and database capacity cover at least 100 simultaneous readers; actual capacity depends on the selected Supabase plan and workload.

Player box-score fields accept non-negative whole numbers or `NA` when a stat was not
recorded. Unavailable stats are excluded from totals and MVP PTS calculations rather than
counted as zero. MVP PTS is calculated per game as points + 1.2 × rebounds + 1.5 × assists +
2.5 × steals + 2.5 × blocks − 0.5 × missed field goals − 0.5 × missed free throws − 1.5 ×
turnovers, with a 5-point bonus for a win. The dashboard shows scoring leaders separately
from the MVP leaderboard and selects the All-Bokamoso First Team from the top five MVP PTS
per-game scores.

Season scoring leaders aggregate points by player across all recorded games. Administrators
can explicitly mark a game as a forfeit; games with no player stats are not automatically
treated as forfeits.

## Add real data safely

- Confirm player and team details against the official score sheet before saving.
- Names and photos are public by default, as configured for this program. Use a player's privacy controls to hide them when requested; hidden values are filtered by the database views as well as the UI.
- Enter `NA` for unavailable box-score values; use `0` only when the statistic was recorded and the player had none.
- Review every game score and player line before saving, and keep a separate source score sheet. This app has no built-in export or backup.
- Admins can open **Change history** to review the last 100 database changes, including the actor, timestamp, and before/after values. The latest change to a team, player, or game can be undone or restored; newer changes must be restored first. Team changes can affect related players, which may need to be restored separately.
- For privacy, correction, and removal requests, families can contact [khalanesekantsi1@gmail.com](mailto:khalanesekantsi1@gmail.com).
- Do not put a Supabase `service_role` key in this frontend, Vercel `VITE_` variables, or this repository. The frontend uses only the public anon/publishable key; RLS must remain enabled.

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

The static page metadata includes Open Graph and Twitter image tags using the repository's
public basketball image for link previews.

## Pre-launch checklist

- [ ] Run the latest `supabase/schema.sql` in the intended Supabase project.
- [ ] Create the admin Auth user, verify its email, and add only its UUID to `public.admin_users`.
- [ ] Set the two public Supabase environment variables in Vercel and redeploy; never set a service-role key.
- [ ] Test public privacy masking and verify unauthenticated direct writes to `teams`, `players`, and `matches` are denied.
- [ ] Set/verify Supabase login rate limits and session/JWT expiry, and confirm logout invalidates the session as expected.
- [ ] Confirm legal consent, correction/removal contact details, and retention rules for real players, especially minors.
- [ ] Configure Supabase backups and document a restore procedure before entering production data.
- [ ] Run `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e`, and `npm audit`.
- [ ] Check the Vercel deployment status and manually smoke-test public and admin views on desktop and mobile.

## Maintenance and recovery

Git pushes to `main` trigger Vercel deployments. Use Vercel's deployment history to promote a
known-good prior deployment if a release is bad; roll back database changes separately using a
reviewed SQL migration and a verified backup. Configure Supabase backups/PITR in its dashboard:
this repository does not create database backups or provide a restore command.