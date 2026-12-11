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
    team_a_id TEXT NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    score_a INTEGER NOT NULL DEFAULT 0,
    team_b_id TEXT NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    score_b INTEGER NOT NULL DEFAULT 0,
    box_scores JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_matches_created_at ON public.matches(created_at DESC);

-- =====================================================================
-- Row Level Security (RLS)
-- Enable RLS and allow public/anon read & write for quick tournament use.
-- Tighten these policies later if you add Supabase Auth login.
-- =====================================================================
ALTER TABLE public.program_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public full access to program_settings" ON public.program_settings;
CREATE POLICY "Public full access to program_settings"
    ON public.program_settings FOR ALL
    USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public full access to teams" ON public.teams;
CREATE POLICY "Public full access to teams"
    ON public.teams FOR ALL
    USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public full access to players" ON public.players;
CREATE POLICY "Public full access to players"
    ON public.players FOR ALL
    USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public full access to matches" ON public.matches;
CREATE POLICY "Public full access to matches"
    ON public.matches FOR ALL
    USING (true) WITH CHECK (true);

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
