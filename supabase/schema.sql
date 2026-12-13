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

CREATE TABLE IF NOT EXISTS public.audit_log (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    table_name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
    changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    old_data JSONB,
    new_data JSONB
);
CREATE INDEX IF NOT EXISTS idx_audit_log_changed_at ON public.audit_log(changed_at DESC);

-- A minimal public event feed lets read-only clients refresh without exposing
-- private player records or match payloads through Realtime.
CREATE TABLE IF NOT EXISTS public.public_updates (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    table_name TEXT NOT NULL CHECK (table_name IN ('teams', 'players', 'matches')),
    operation TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.public_updates DROP CONSTRAINT IF EXISTS public_updates_table_name_check;
ALTER TABLE public.public_updates ADD CONSTRAINT public_updates_table_name_check
    CHECK (table_name IN ('teams', 'players', 'matches', 'news_posts'));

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
ALTER TABLE public.teams ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_name_valid;
ALTER TABLE public.teams ADD CONSTRAINT teams_name_valid
    CHECK (LENGTH(BTRIM(name)) BETWEEN 1 AND 60) NOT VALID;
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_logo_https;
ALTER TABLE public.teams ADD CONSTRAINT teams_logo_https
    CHECK (logo = '' OR logo ~ '^https://[^[:space:]]+$') NOT VALID;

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
ALTER TABLE public.players ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.players DROP CONSTRAINT IF EXISTS players_name_valid;
ALTER TABLE public.players ADD CONSTRAINT players_name_valid
    CHECK (LENGTH(BTRIM(name)) BETWEEN 1 AND 80) NOT VALID;
ALTER TABLE public.players DROP CONSTRAINT IF EXISTS players_jersey_range;
ALTER TABLE public.players ADD CONSTRAINT players_jersey_range
    CHECK (jersey BETWEEN 0 AND 99) NOT VALID;
ALTER TABLE public.players DROP CONSTRAINT IF EXISTS players_position_valid;
ALTER TABLE public.players ADD CONSTRAINT players_position_valid
    CHECK (position IN ('G', 'F', 'C', 'G/F', 'F/C')) NOT VALID;
ALTER TABLE public.players DROP CONSTRAINT IF EXISTS players_photo_https;
ALTER TABLE public.players ADD CONSTRAINT players_photo_https
    CHECK (photo = '' OR photo ~ '^https://[^[:space:]]+$') NOT VALID;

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
    is_forfeit BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS is_forfeit BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_week_valid;
ALTER TABLE public.matches ADD CONSTRAINT matches_week_valid
    CHECK (LENGTH(BTRIM(week)) BETWEEN 1 AND 40) NOT VALID;
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_score_range;
ALTER TABLE public.matches ADD CONSTRAINT matches_score_range
    CHECK (score_a BETWEEN 0 AND 500 AND score_b BETWEEN 0 AND 500) NOT VALID;

CREATE OR REPLACE FUNCTION public.validate_match_data()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    box_line JSONB;
    stat_field TEXT;
    stat_value JSONB;
    made_field TEXT;
    attempted_field TEXT;
    made_value JSONB;
    attempted_value JSONB;
BEGIN
    IF NEW.score_a < 0 OR NEW.score_a > 500 OR NEW.score_b < 0 OR NEW.score_b > 500 THEN
        RAISE EXCEPTION 'Game scores must be between 0 and 500';
    END IF;
    IF NEW.team_a_id IS NOT NULL AND NEW.team_a_id = NEW.team_b_id THEN
        RAISE EXCEPTION 'A tournament team cannot play itself';
    END IF;
    IF (NEW.team_a_id IS NULL AND NULLIF(BTRIM(NEW.opponent_a_name), '') IS NULL)
        OR (NEW.team_b_id IS NULL AND NULLIF(BTRIM(NEW.opponent_b_name), '') IS NULL)
        OR LENGTH(NEW.opponent_a_name) > 80 OR LENGTH(NEW.opponent_b_name) > 80 THEN
        RAISE EXCEPTION 'Each outside opponent must have a name of 1 to 80 characters';
    END IF;

    IF NEW.match_date !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION 'Game date must be a valid YYYY-MM-DD date';
    END IF;
    BEGIN
        IF to_char(NEW.match_date::DATE, 'YYYY-MM-DD') <> NEW.match_date THEN
            RAISE EXCEPTION 'Game date must be a valid YYYY-MM-DD date';
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Game date must be a valid YYYY-MM-DD date';
    END;

    IF jsonb_typeof(NEW.box_scores) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Box scores must be a JSON array';
    END IF;

    FOR box_line IN SELECT value FROM jsonb_array_elements(NEW.box_scores)
    LOOP
        IF jsonb_typeof(box_line) IS DISTINCT FROM 'object'
            OR jsonb_typeof(box_line -> 'player_id') IS DISTINCT FROM 'string'
            OR jsonb_typeof(box_line -> 'player_name') IS DISTINCT FROM 'string'
            OR jsonb_typeof(box_line -> 'team_id') IS DISTINCT FROM 'string'
            OR NULLIF(BTRIM(box_line ->> 'player_id'), '') IS NULL
            OR NULLIF(BTRIM(box_line ->> 'player_name'), '') IS NULL
            OR NULLIF(BTRIM(box_line ->> 'team_id'), '') IS NULL THEN
            RAISE EXCEPTION 'Each box score must identify a player and team';
        END IF;

        FOREACH stat_field IN ARRAY ARRAY[
            'points', 'rebounds', 'assists', 'steals', 'blocks', 'turnovers', 'fouls',
            'fg_made', 'fg_attempted', 'three_made', 'three_attempted', 'ft_made', 'ft_attempted'
        ]
        LOOP
            stat_value := box_line -> stat_field;
            IF stat_value IS NULL OR stat_value = 'null'::JSONB
                OR (jsonb_typeof(stat_value) = 'string' AND UPPER(BTRIM(stat_value #>> '{}')) = 'NA') THEN
                CONTINUE;
            END IF;
            IF jsonb_typeof(stat_value) IS DISTINCT FROM 'number' THEN
                RAISE EXCEPTION 'Box-score values must be whole numbers from 0 to 500, null, or NA';
            END IF;
            IF (stat_value #>> '{}')::NUMERIC < 0
                OR (stat_value #>> '{}')::NUMERIC > 500
                OR TRUNC((stat_value #>> '{}')::NUMERIC) <> (stat_value #>> '{}')::NUMERIC THEN
                RAISE EXCEPTION 'Box-score values must be whole numbers from 0 to 500, null, or NA';
            END IF;
        END LOOP;

        FOREACH made_field IN ARRAY ARRAY['fg_made', 'three_made', 'ft_made']
        LOOP
            attempted_field := CASE made_field
                WHEN 'fg_made' THEN 'fg_attempted'
                WHEN 'three_made' THEN 'three_attempted'
                ELSE 'ft_attempted'
            END;
            made_value := box_line -> made_field;
            attempted_value := box_line -> attempted_field;
            IF jsonb_typeof(made_value) = 'number' AND jsonb_typeof(attempted_value) = 'number' THEN
                IF (made_value #>> '{}')::NUMERIC > (attempted_value #>> '{}')::NUMERIC THEN
                    RAISE EXCEPTION 'Made shots cannot exceed attempted shots';
                END IF;
            END IF;
        END LOOP;
    END LOOP;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(NEW.box_scores) AS line(value)
        GROUP BY line.value ->> 'player_id'
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'A player can have only one box-score line per game';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_match_data ON public.matches;
CREATE TRIGGER validate_match_data
    BEFORE INSERT OR UPDATE ON public.matches
    FOR EACH ROW EXECUTE FUNCTION public.validate_match_data();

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

-- Public newsroom feed; media files live in the public, admin-write-only bucket below.
CREATE TABLE IF NOT EXISTS public.news_posts (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    media_path TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
    media_duration_seconds INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT news_posts_description_valid
        CHECK (LENGTH(BTRIM(description)) BETWEEN 1 AND 500),
    CONSTRAINT news_posts_media_path_valid
        CHECK (media_path ~ '^[0-9a-f-]{36}\.(jpg|png|webp|gif|mp4|webm|mov)$'),
    CONSTRAINT news_posts_media_duration_valid
        CHECK (
            (media_type = 'image' AND media_duration_seconds IS NULL)
            OR (
                media_type = 'video'
                AND media_duration_seconds IS NOT NULL
                AND media_duration_seconds BETWEEN 1 AND 180
            )
        )
);
CREATE INDEX IF NOT EXISTS idx_news_posts_created_at ON public.news_posts(created_at DESC);

-- =====================================================================
-- Row Level Security (RLS)
-- Public reads go through privacy-filtered views. Writes are admin-only.
-- =====================================================================
ALTER TABLE public.program_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_updates ENABLE ROW LEVEL SECURITY;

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

CREATE OR REPLACE FUNCTION public.bump_record_version()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    NEW.version := OLD.version + 1;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bump_team_version ON public.teams;
CREATE TRIGGER bump_team_version
    BEFORE UPDATE ON public.teams
    FOR EACH ROW EXECUTE FUNCTION public.bump_record_version();
DROP TRIGGER IF EXISTS bump_player_version ON public.players;
CREATE TRIGGER bump_player_version
    BEFORE UPDATE ON public.players
    FOR EACH ROW EXECUTE FUNCTION public.bump_record_version();
DROP TRIGGER IF EXISTS bump_match_version ON public.matches;
CREATE TRIGGER bump_match_version
    BEFORE UPDATE ON public.matches
    FOR EACH ROW EXECUTE FUNCTION public.bump_record_version();

CREATE OR REPLACE FUNCTION public.log_record_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    old_row JSONB;
    new_row JSONB;
    changed_id TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        new_row := to_jsonb(NEW);
        changed_id := new_row ->> 'id';
    ELSIF TG_OP = 'UPDATE' THEN
        old_row := to_jsonb(OLD);
        new_row := to_jsonb(NEW);
        changed_id := new_row ->> 'id';
    ELSE
        old_row := to_jsonb(OLD);
        changed_id := old_row ->> 'id';
    END IF;

    INSERT INTO public.audit_log(table_name, record_id, operation, changed_by, old_data, new_data)
    VALUES (TG_TABLE_NAME, changed_id, TG_OP, auth.uid(), old_row, new_row);

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_public_data_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.public_updates(table_name, operation)
    VALUES (TG_TABLE_NAME, TG_OP);

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_public_data_change() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.restore_audit_entry(p_audit_id BIGINT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    entry public.audit_log%ROWTYPE;
    latest_id BIGINT;
    affected_rows INTEGER;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator access is required';
    END IF;

    SELECT * INTO entry
    FROM public.audit_log
    WHERE id = p_audit_id;
    IF NOT FOUND OR entry.table_name NOT IN ('teams', 'players', 'matches') THEN
        RAISE EXCEPTION 'This history entry cannot be restored';
    END IF;
    IF COALESCE(entry.old_data ->> 'id', entry.new_data ->> 'id') IS DISTINCT FROM entry.record_id THEN
        RAISE EXCEPTION 'The history entry does not match its record';
    END IF;

    IF entry.operation <> 'DELETE' THEN
        IF entry.table_name = 'teams' THEN
            PERFORM 1 FROM public.teams WHERE id = entry.record_id FOR UPDATE;
        ELSIF entry.table_name = 'players' THEN
            PERFORM 1 FROM public.players WHERE id = entry.record_id FOR UPDATE;
        ELSE
            PERFORM 1 FROM public.matches WHERE id = entry.record_id FOR UPDATE;
        END IF;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The record no longer exists';
        END IF;
    END IF;

    SELECT MAX(id) INTO latest_id
    FROM public.audit_log
    WHERE table_name = entry.table_name AND record_id = entry.record_id;
    IF latest_id IS DISTINCT FROM entry.id THEN
        RAISE EXCEPTION 'A newer change exists for this record; restore the latest change first';
    END IF;

    IF entry.operation = 'INSERT' THEN
        IF entry.table_name = 'teams' THEN
            DELETE FROM public.teams WHERE id = entry.record_id;
        ELSIF entry.table_name = 'players' THEN
            DELETE FROM public.players WHERE id = entry.record_id;
        ELSE
            DELETE FROM public.matches WHERE id = entry.record_id;
        END IF;
        GET DIAGNOSTICS affected_rows = ROW_COUNT;
        IF affected_rows <> 1 THEN
            RAISE EXCEPTION 'The record no longer exists';
        END IF;
        RETURN 'The added record was removed';
    ELSIF entry.operation = 'UPDATE' THEN
        IF entry.old_data IS NULL THEN
            RAISE EXCEPTION 'The previous record values are unavailable';
        END IF;
        IF entry.table_name = 'teams' THEN
            UPDATE public.teams SET
                name = entry.old_data ->> 'name',
                logo = entry.old_data ->> 'logo',
                sort_order = (entry.old_data ->> 'sort_order')::INTEGER
            WHERE id = entry.record_id;
        ELSIF entry.table_name = 'players' THEN
            UPDATE public.players SET
                team_id = entry.old_data ->> 'team_id',
                name = entry.old_data ->> 'name',
                jersey = (entry.old_data ->> 'jersey')::INTEGER,
                position = entry.old_data ->> 'position',
                photo = entry.old_data ->> 'photo',
                privacy_name_hidden = COALESCE((entry.old_data ->> 'privacy_name_hidden')::BOOLEAN, false),
                privacy_photo_hidden = COALESCE((entry.old_data ->> 'privacy_photo_hidden')::BOOLEAN, false)
            WHERE id = entry.record_id;
        ELSE
            UPDATE public.matches SET
                week = entry.old_data ->> 'week',
                match_date = entry.old_data ->> 'match_date',
                team_a_id = entry.old_data ->> 'team_a_id',
                opponent_a_name = entry.old_data ->> 'opponent_a_name',
                score_a = (entry.old_data ->> 'score_a')::INTEGER,
                team_b_id = entry.old_data ->> 'team_b_id',
                opponent_b_name = entry.old_data ->> 'opponent_b_name',
                score_b = (entry.old_data ->> 'score_b')::INTEGER,
                box_scores = COALESCE(entry.old_data -> 'box_scores', '[]'::JSONB),
                is_forfeit = COALESCE((entry.old_data ->> 'is_forfeit')::BOOLEAN, false)
            WHERE id = entry.record_id;
        END IF;
        GET DIAGNOSTICS affected_rows = ROW_COUNT;
        IF affected_rows <> 1 THEN
            RAISE EXCEPTION 'The record no longer exists';
        END IF;
        RETURN 'The previous record values were restored';
    ELSIF entry.operation = 'DELETE' THEN
        IF entry.old_data IS NULL THEN
            RAISE EXCEPTION 'The deleted record values are unavailable';
        END IF;
        IF entry.table_name = 'teams' THEN
            INSERT INTO public.teams (id, name, logo, sort_order, created_at, version)
            VALUES (
                entry.record_id,
                entry.old_data ->> 'name',
                entry.old_data ->> 'logo',
                (entry.old_data ->> 'sort_order')::INTEGER,
                COALESCE((entry.old_data ->> 'created_at')::TIMESTAMPTZ, NOW()),
                COALESCE((entry.old_data ->> 'version')::INTEGER, 1)
            );
        ELSIF entry.table_name = 'players' THEN
            INSERT INTO public.players (
                id, team_id, name, jersey, position, photo, created_at, version,
                privacy_name_hidden, privacy_photo_hidden
            )
            VALUES (
                entry.record_id,
                entry.old_data ->> 'team_id',
                entry.old_data ->> 'name',
                (entry.old_data ->> 'jersey')::INTEGER,
                entry.old_data ->> 'position',
                entry.old_data ->> 'photo',
                COALESCE((entry.old_data ->> 'created_at')::TIMESTAMPTZ, NOW()),
                COALESCE((entry.old_data ->> 'version')::INTEGER, 1),
                COALESCE((entry.old_data ->> 'privacy_name_hidden')::BOOLEAN, false),
                COALESCE((entry.old_data ->> 'privacy_photo_hidden')::BOOLEAN, false)
            );
        ELSE
            INSERT INTO public.matches (
                id, week, match_date, team_a_id, opponent_a_name, score_a,
                team_b_id, opponent_b_name, score_b, box_scores, is_forfeit, created_at, version
            )
            VALUES (
                entry.record_id,
                entry.old_data ->> 'week',
                entry.old_data ->> 'match_date',
                entry.old_data ->> 'team_a_id',
                entry.old_data ->> 'opponent_a_name',
                (entry.old_data ->> 'score_a')::INTEGER,
                entry.old_data ->> 'team_b_id',
                entry.old_data ->> 'opponent_b_name',
                (entry.old_data ->> 'score_b')::INTEGER,
                COALESCE(entry.old_data -> 'box_scores', '[]'::JSONB),
                COALESCE((entry.old_data ->> 'is_forfeit')::BOOLEAN, false),
                COALESCE((entry.old_data ->> 'created_at')::TIMESTAMPTZ, NOW()),
                COALESCE((entry.old_data ->> 'version')::INTEGER, 1)
            );
        END IF;
        RETURN 'The deleted record was restored';
    END IF;

    RAISE EXCEPTION 'This history operation cannot be restored';
END;
$$;
REVOKE ALL ON FUNCTION public.restore_audit_entry(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_audit_entry(BIGINT) TO authenticated;

DROP TRIGGER IF EXISTS audit_program_settings_changes ON public.program_settings;
CREATE TRIGGER audit_program_settings_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.program_settings
    FOR EACH ROW EXECUTE FUNCTION public.log_record_change();
DROP TRIGGER IF EXISTS audit_team_changes ON public.teams;
CREATE TRIGGER audit_team_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.teams
    FOR EACH ROW EXECUTE FUNCTION public.log_record_change();
DROP TRIGGER IF EXISTS audit_player_changes ON public.players;
CREATE TRIGGER audit_player_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.players
    FOR EACH ROW EXECUTE FUNCTION public.log_record_change();
DROP TRIGGER IF EXISTS audit_match_changes ON public.matches;
CREATE TRIGGER audit_match_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.matches
    FOR EACH ROW EXECUTE FUNCTION public.log_record_change();
DROP TRIGGER IF EXISTS notify_team_changes ON public.teams;
CREATE TRIGGER notify_team_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.teams
    FOR EACH ROW EXECUTE FUNCTION public.notify_public_data_change();
DROP TRIGGER IF EXISTS notify_player_changes ON public.players;
CREATE TRIGGER notify_player_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.players
    FOR EACH ROW EXECUTE FUNCTION public.notify_public_data_change();
DROP TRIGGER IF EXISTS notify_match_changes ON public.matches;
CREATE TRIGGER notify_match_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.matches
    FOR EACH ROW EXECUTE FUNCTION public.notify_public_data_change();
DROP TRIGGER IF EXISTS notify_news_post_changes ON public.news_posts;
CREATE TRIGGER notify_news_post_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.news_posts
    FOR EACH ROW EXECUTE FUNCTION public.notify_public_data_change();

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
DROP POLICY IF EXISTS "Admins manage players" ON public.players;
CREATE POLICY "Admins manage players" ON public.players
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read matches" ON public.matches;
DROP POLICY IF EXISTS "Admins manage matches" ON public.matches;
CREATE POLICY "Admins manage matches" ON public.matches
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read newsroom posts" ON public.news_posts;
CREATE POLICY "Public read newsroom posts" ON public.news_posts
    FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins manage newsroom posts" ON public.news_posts;
CREATE POLICY "Admins manage newsroom posts" ON public.news_posts
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins read audit log" ON public.audit_log;
CREATE POLICY "Admins read audit log" ON public.audit_log
    FOR SELECT USING (public.is_admin());
REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audit_log TO authenticated;
REVOKE ALL ON public.public_updates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_updates TO anon, authenticated;
DROP POLICY IF EXISTS "Public read update events" ON public.public_updates;
CREATE POLICY "Public read update events" ON public.public_updates
    FOR SELECT USING (true);

-- Public views retain public stats while applying player privacy settings in the database.
CREATE OR REPLACE VIEW public.public_players
WITH (security_barrier = true)
AS
SELECT
    id,
    team_id,
    CASE
        WHEN privacy_name_hidden THEN
            'Player #' || COALESCE(NULLIF(jersey, 0)::TEXT, '—')
        ELSE name
    END AS name,
    jersey,
    position,
    CASE WHEN privacy_photo_hidden THEN '' ELSE photo END AS photo,
    privacy_name_hidden,
    privacy_photo_hidden,
    created_at
FROM public.players;

CREATE OR REPLACE VIEW public.public_matches
WITH (security_barrier = true)
AS
SELECT
    matches.id,
    matches.week,
    matches.match_date,
    matches.team_a_id,
    matches.opponent_a_name,
    matches.score_a,
    matches.team_b_id,
    matches.opponent_b_name,
    matches.score_b,
    COALESCE(
        (
            SELECT jsonb_agg(
                CASE
                    WHEN jsonb_typeof(box_scores.value) = 'object' THEN
                        jsonb_set(
                            box_scores.value,
                            '{player_name}',
                            to_jsonb(
                                CASE
                                    WHEN players.id IS NULL THEN 'Former player'
                                    WHEN players.privacy_name_hidden THEN
                                        'Player #' || COALESCE(NULLIF(players.jersey, 0)::TEXT, '—')
                                    ELSE players.name
                                END
                            ),
                            true
                        )
                    ELSE box_scores.value
                END
                ORDER BY box_scores.ordinality
            )
            FROM jsonb_array_elements(
                CASE
                    WHEN jsonb_typeof(matches.box_scores) = 'array' THEN matches.box_scores
                    ELSE '[]'::jsonb
                END
            ) WITH ORDINALITY AS box_scores(value, ordinality)
            LEFT JOIN public.players AS players
                ON players.id = (box_scores.value ->> 'player_id')
        ),
        '[]'::jsonb
    ) AS box_scores,
    matches.created_at,
    matches.is_forfeit
FROM public.matches AS matches;

-- Raw identities and match snapshots are readable only by admins. The views above
-- are owned by the schema owner and expose only privacy-filtered public projections.
REVOKE SELECT ON public.players, public.matches FROM PUBLIC, anon;
GRANT SELECT ON public.players, public.matches TO authenticated;
GRANT SELECT ON public.public_players, public.public_matches TO anon, authenticated;
GRANT SELECT ON public.news_posts TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.news_posts TO authenticated;

DROP POLICY IF EXISTS "Admin users are private" ON public.admin_users;
CREATE POLICY "Admin users are private" ON public.admin_users
    FOR SELECT USING (public.is_admin());

INSERT INTO storage.buckets (id, name, public, allowed_mime_types)
VALUES (
    'newsroom-media',
    'newsroom-media',
    true,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public read newsroom media" ON storage.objects;
CREATE POLICY "Public read newsroom media" ON storage.objects
    FOR SELECT USING (bucket_id = 'newsroom-media');
DROP POLICY IF EXISTS "Admins manage newsroom media" ON storage.objects;
CREATE POLICY "Admins manage newsroom media" ON storage.objects
    FOR ALL TO authenticated
    USING (bucket_id = 'newsroom-media' AND public.is_admin())
    WITH CHECK (bucket_id = 'newsroom-media' AND public.is_admin());

-- Add tables to Realtime only if they are not already published.
DO $$
DECLARE
    table_name TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['program_settings', 'teams', 'players', 'matches', 'public_updates']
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
