-- =====================================================================
-- BOKAMOSO HoopsAnalytics - Supabase PostgreSQL Schema
-- Run this script in Supabase Dashboard -> SQL Editor -> New Query
-- =====================================================================

-- 1. Program / Tournament Settings (Single active program row 'default')
CREATE TABLE IF NOT EXISTS public.program_settings (
    id TEXT PRIMARY KEY DEFAULT 'default',
    brand_title TEXT NOT NULL DEFAULT 'BOKAMOSO HoopsAnalytics',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.admin_users (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.program_settings (id, brand_title)
VALUES ('default', 'BOKAMOSO HoopsAnalytics')
ON CONFLICT (id) DO NOTHING;

-- 2. Teams Table (Starts with 4 default teams, supports unlimited teams)
CREATE TABLE IF NOT EXISTS public.teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    logo TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.teams (id, name, logo, sort_order) VALUES
    ('t1', 'Team 1', '', 1),
    ('t2', 'Team 2', '', 2),
    ('t3', 'Team 3', '', 3),
    ('t4', 'Team 4', '', 4)
ON CONFLICT (id) DO NOTHING;

-- 3. Players Table (Identity & profile photo; stats are computed from matches)
CREATE TABLE IF NOT EXISTS public.players (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    jersey INTEGER NOT NULL DEFAULT 0,
    position TEXT NOT NULL DEFAULT 'G',
    photo TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_players_team_id ON public.players(team_id);

-- 4. Matches Table (Stores raw game scores & box_scores JSONB array)
CREATE TABLE IF NOT EXISTS public.matches (
    id TEXT PRIMARY KEY,
    week TEXT NOT NULL DEFAULT 'Game 1',
    match_date TEXT NOT NULL,
    team_a_id TEXT REFERENCES public.teams(id) ON DELETE SET NULL,
    opponent_a_name TEXT,
    score_a INTEGER NOT NULL DEFAULT 0,
    team_b_id TEXT REFERENCES public.teams(id) ON DELETE SET NULL,
    opponent_b_name TEXT,
    score_b INTEGER NOT NULL DEFAULT 0,
    box_scores JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_matches_created_at ON public.matches(created_at DESC);

-- Preserve historical team names and allow opponents outside this program.
ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS opponent_a_name TEXT;
ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS opponent_b_name TEXT;
UPDATE public.matches AS matches
SET opponent_a_name = teams.name
FROM public.teams AS teams
WHERE matches.team_a_id = teams.id AND matches.opponent_a_name IS NULL;
UPDATE public.matches AS matches
SET opponent_b_name = teams.name
FROM public.teams AS teams
WHERE matches.team_b_id = teams.id AND matches.opponent_b_name IS NULL;

ALTER TABLE public.matches ALTER COLUMN team_a_id DROP NOT NULL;
ALTER TABLE public.matches ALTER COLUMN team_b_id DROP NOT NULL;
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_team_a_id_fkey;
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_team_b_id_fkey;
ALTER TABLE public.matches
    ADD CONSTRAINT matches_team_a_id_fkey
    FOREIGN KEY (team_a_id) REFERENCES public.teams(id) ON DELETE SET NULL;
ALTER TABLE public.matches
    ADD CONSTRAINT matches_team_b_id_fkey
    FOREIGN KEY (team_b_id) REFERENCES public.teams(id) ON DELETE SET NULL;

-- =====================================================================
-- Row Level Security (RLS)
-- Enable RLS and allow public/anon read & write for quick tournament use.
-- Tighten these policies later if you add Supabase Auth login.
-- =====================================================================
ALTER TABLE public.program_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.players
    ADD COLUMN IF NOT EXISTS privacy_name_hidden BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS privacy_photo_hidden BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.admin_users
        WHERE user_id = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

DROP POLICY IF EXISTS "Public read program settings" ON public.program_settings;
CREATE POLICY "Public read program settings" ON public.program_settings
    FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins manage program settings" ON public.program_settings;
CREATE POLICY "Admins manage program settings" ON public.program_settings
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read teams" ON public.teams;
CREATE POLICY "Public read teams" ON public.teams
    FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins manage teams" ON public.teams;
CREATE POLICY "Admins manage teams" ON public.teams
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read players" ON public.players;
CREATE POLICY "Public read players" ON public.players
    FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins manage players" ON public.players;
CREATE POLICY "Admins manage players" ON public.players
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read matches" ON public.matches;
CREATE POLICY "Public read matches" ON public.matches
    FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins manage matches" ON public.matches;
CREATE POLICY "Admins manage matches" ON public.matches
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin users are private" ON public.admin_users;
CREATE POLICY "Admin users are private" ON public.admin_users
    FOR SELECT USING (public.is_admin());

-- Add tables to Realtime only if they are not already published.
DO $$
DECLARE
    table_name TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['program_settings', 'teams', 'players', 'matches']
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = table_name
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
        END IF;
    END LOOP;
END
$$;
