import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  getErrorMessage,
  isSupabaseConfigured,
  supabase,
} from "./lib/supabase";
import { readLocalData, updateLocalData } from "./lib/local-store";
import { calculatePlayerTotals, calculateScoringLeaders, calculateStandings, describeMvpRankChange } from "./lib/stats";
import { matchSchema, playerSchema, teamSchema } from "./lib/forms";
import {
  STAT_FIELDS,
  type BoxScore,
  type Match,
  type Player,
  type PlayerTotals,
  type Standing,
  type StatKey,
  type StatValue,
  type Team,
} from "./types";

type Page = "overview" | "teams" | "players" | "matches" | "newsroom" | "privacy" | "audit";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type NewsPost = {
  id: string;
  description: string;
  media_path: string;
  media_type: "image" | "video";
  media_duration_seconds: number | null;
  created_at: string;
};

const pageItems: { id: Page; label: string; icon: string }[] = [
  { id: "overview", label: "Overview", icon: "◫" },
  { id: "teams", label: "Teams", icon: "⌂" },
  { id: "players", label: "Players", icon: "◎" },
  { id: "matches", label: "Games", icon: "▣" },
  { id: "newsroom", label: "Newsroom", icon: "▤" },
  { id: "audit", label: "Change history", icon: "↻" },
];

type ShotStatKey = "fg_made" | "fg_attempted" | "ft_made" | "ft_attempted";
type BoxScoreDraft = Omit<BoxScore, StatKey | ShotStatKey> & Record<StatKey | ShotStatKey, string>;

function emptyStats(): Record<StatKey, string> {
  return {
    points: "0",
    rebounds: "0",
    assists: "0",
    steals: "0",
    blocks: "0",
    turnovers: "0",
    fouls: "0",
  };
}

function makeBoxScore(player: Player): BoxScoreDraft {
  return {
    player_id: player.id,
    player_name: player.name,
    team_id: player.team_id,
    ...emptyStats(),
    fg_made: "NA",
    fg_attempted: "NA",
    ft_made: "NA",
    ft_attempted: "NA",
  };
}

function normalizeStatValue(value: unknown): StatValue {
  if (value === null || (typeof value === "string" && value.trim().toUpperCase() === "NA")) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parseDraftStat(value: string): StatValue {
  const trimmed = value.trim();
  if (trimmed.toUpperCase() === "NA") return null;
  if (!trimmed) return 0;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 500) {
    throw new Error("Enter a whole number from 0 to 500 or NA for each player stat.");
  }
  return parsed;
}

function parseBoxScoreDraft(draft: BoxScoreDraft): BoxScore {
  return {
    ...draft,
    points: parseDraftStat(draft.points),
    rebounds: parseDraftStat(draft.rebounds),
    assists: parseDraftStat(draft.assists),
    steals: parseDraftStat(draft.steals),
    blocks: parseDraftStat(draft.blocks),
    turnovers: parseDraftStat(draft.turnovers),
    fouls: parseDraftStat(draft.fouls),
    fg_made: parseDraftStat(draft.fg_made),
    fg_attempted: parseDraftStat(draft.fg_attempted),
    ft_made: parseDraftStat(draft.ft_made),
    ft_attempted: parseDraftStat(draft.ft_attempted),
  };
}

function boxScoreToDraft(line: BoxScore): BoxScoreDraft {
  return {
    ...line,
    points: line.points === null ? "NA" : String(line.points),
    rebounds: line.rebounds === null ? "NA" : String(line.rebounds),
    assists: line.assists === null ? "NA" : String(line.assists),
    steals: line.steals === null ? "NA" : String(line.steals),
    blocks: line.blocks === null ? "NA" : String(line.blocks),
    turnovers: line.turnovers === null ? "NA" : String(line.turnovers),
    fouls: line.fouls === null ? "NA" : String(line.fouls),
    fg_made: line.fg_made == null ? "NA" : String(line.fg_made),
    fg_attempted: line.fg_attempted == null ? "NA" : String(line.fg_attempted),
    ft_made: line.ft_made == null ? "NA" : String(line.ft_made),
    ft_attempted: line.ft_attempted == null ? "NA" : String(line.ft_attempted),
  };
}

function normalizeBoxScores(value: unknown): BoxScore[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const row = item as Record<string, unknown>;
    if (
      typeof row.player_id !== "string" ||
      typeof row.player_name !== "string" ||
      typeof row.team_id !== "string"
    ) {
      return [];
    }

    return [{
      player_id: row.player_id,
      player_name: row.player_name,
      team_id: row.team_id,
      points: normalizeStatValue(row.points),
      rebounds: normalizeStatValue(row.rebounds),
      assists: normalizeStatValue(row.assists),
      steals: normalizeStatValue(row.steals),
      blocks: normalizeStatValue(row.blocks),
      turnovers: normalizeStatValue(row.turnovers),
      fouls: normalizeStatValue(row.fouls),
      fg_made: row.fg_made == null ? null : normalizeStatValue(row.fg_made),
      fg_attempted: row.fg_attempted == null ? null : normalizeStatValue(row.fg_attempted),
      three_made: Number(row.three_made) || 0,
      three_attempted: Number(row.three_attempted) || 0,
      ft_made: row.ft_made == null ? null : normalizeStatValue(row.ft_made),
      ft_attempted: row.ft_attempted == null ? null : normalizeStatValue(row.ft_attempted),
    }];
  });
}

function displayPlayerName(player: Player | undefined, fallback: string): string {
  if (!player) return fallback;
  return player.privacy_name_hidden ? `Player #${player.jersey || "—"}` : player.name;
}

function PlayerPrivacyAvatar({ player, fallbackName, small = false }: {
  player?: Player;
  fallbackName: string;
  small?: boolean;
}) {
  return (
    <PlayerAvatar
      name={displayPlayerName(player, fallbackName)}
      photo={player?.privacy_photo_hidden ? undefined : player?.photo}
      small={small}
    />
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function formatDate(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function App() {
  const [page, setPage] = useState<Page>("overview");
  const [teams, setTeams] = useState<Team[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [newsPosts, setNewsPosts] = useState<NewsPost[]>([]);
  const [newsLoadError, setNewsLoadError] = useState("");
  const [brandTitle, setBrandTitle] = useState("BOKAMOSO HoopsAnalytics");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [liveUpdateError, setLiveUpdateError] = useState("");
  const [notice, setNotice] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const mvpRanksRef = useRef<PlayerTotals[] | null>(null);
  const pendingLiveUpdateRef = useRef(false);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const handleInstallAvailable = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => setInstallPrompt(null);
    const registerServiceWorker = () => {
      if (!("serviceWorker" in navigator)) return;
      void navigator.serviceWorker.register("/service-worker.js").catch((error: unknown) => {
        console.error("Service worker registration failed", error);
      });
    };

    window.addEventListener("beforeinstallprompt", handleInstallAvailable);
    window.addEventListener("appinstalled", handleInstalled);
    window.addEventListener("load", registerServiceWorker);
    if (document.readyState === "complete") registerServiceWorker();
    return () => {
      window.removeEventListener("beforeinstallprompt", handleInstallAvailable);
      window.removeEventListener("appinstalled", handleInstalled);
      window.removeEventListener("load", registerServiceWorker);
    };
  }, []);

  const refreshAdminStatus = useCallback(async () => {
    if (!supabase) {
      setIsAdmin(import.meta.env.DEV);
      return;
    }
    const { data, error } = await supabase.rpc("is_admin");
    if (error) {
      setIsAdmin(false);
      return;
    }
    setIsAdmin(data === true);
  }, []);

  useEffect(() => {
    if (!supabase) {
      setIsAdmin(import.meta.env.DEV);
      return;
    }
    void refreshAdminStatus();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
        setAuthPassword("");
        setConfirmPassword("");
        setAuthError("");
        setNotice("Enter a new password for your administrator account.");
      }
      void refreshAdminStatus();
    });
    return () => data.subscription.unsubscribe();
  }, [refreshAdminStatus]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setAuthBusy(true);
    setAuthError("");
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: authEmail.trim(),
        password: authPassword,
      });
      if (error) throw error;
      setAuthPassword("");
      setNotice("Signed in.");
      await refreshAdminStatus();
    } catch (error) {
      setAuthError("Sign-in failed. Check your email and password.");
      void error;
    } finally {
      setAuthBusy(false);
    }
  }

  async function requestPasswordReset() {
    if (!supabase) return;
    setAuthBusy(true);
    setAuthError("");
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(authEmail.trim(), {
        redirectTo: window.location.origin,
      });
      if (error) throw error;
      setNotice("If an account exists for that email, a password reset link has been sent.");
    } catch (error) {
      const message = getErrorMessage(error);
      setAuthError(/rate limit|too many requests|\b429\b/i.test(message)
        ? "Supabase has temporarily limited password-reset emails for this project. Wait before trying again, or ask the administrator to configure custom SMTP and review Supabase Auth email rate limits."
        : message);
    } finally {
      setAuthBusy(false);
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    if (authPassword !== confirmPassword) {
      setAuthError("The passwords do not match.");
      return;
    }
    setAuthBusy(true);
    setAuthError("");
    try {
      const { error } = await supabase.auth.updateUser({ password: authPassword });
      if (error) throw error;
      setIsPasswordRecovery(false);
      setAuthPassword("");
      setConfirmPassword("");
      setNotice("Password updated. You are signed in.");
      await refreshAdminStatus();
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setIsAdmin(false);
    setNotice("Signed out.");
  }

  async function installApp() {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      if (outcome === "accepted") setNotice("Bokamoso Stats was added to your device.");
    } catch (error) {
      setNotice(`Could not open the install prompt: ${getErrorMessage(error)}`);
    } finally {
      setInstallPrompt(null);
    }
  }

  const refreshData = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setLoadError("");
    try {
      if (!supabase) {
        const data = readLocalData();
        setTeams(data.teams);
        setPlayers(data.players);
        setMatches(data.matches);
        setNewsPosts([]);
        setNewsLoadError("");
        setBrandTitle(data.brandTitle);
        return true;
      }

      const [teamResult, playerResult, matchResult, settingsResult, newsResult] = await Promise.all([
        supabase.from("teams").select("*").order("sort_order").order("name"),
        supabase.from(isAdmin ? "players" : "public_players").select("*").order("name"),
        supabase.from(isAdmin ? "matches" : "public_matches").select("*").order("match_date", { ascending: false }),
        supabase.from("program_settings").select("brand_title").eq("id", "default").maybeSingle(),
        supabase.from("news_posts").select("*").order("created_at", { ascending: false }),
      ]);

      if (teamResult.error) throw teamResult.error;
      if (playerResult.error) throw playerResult.error;
      if (matchResult.error) throw matchResult.error;
      if (settingsResult.error) throw settingsResult.error;

      setTeams((teamResult.data ?? []) as Team[]);
      setPlayers((playerResult.data ?? []) as Player[]);
      setMatches(
        (matchResult.data ?? []).map((row) => ({
          ...(row as Omit<Match, "box_scores">),
          box_scores: normalizeBoxScores(row.box_scores),
        })),
      );
      if (newsResult.error) {
        setNewsPosts([]);
        setNewsLoadError(getErrorMessage(newsResult.error));
      } else {
        setNewsPosts((newsResult.data ?? []) as NewsPost[]);
        setNewsLoadError("");
      }
      if (settingsResult.data?.brand_title) {
        setBrandTitle(settingsResult.data.brand_title);
      }
      return true;
    } catch (error) {
      setLoadError(getErrorMessage(error));
      return false;
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void refreshData();
  }, [refreshData, isAdmin]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const teamById = useMemo(
    () => new Map(teams.map((team) => [team.id, team])),
    [teams],
  );

  const standings = useMemo(() => calculateStandings(teams, matches), [matches, teams]);
  const playerLeaders = useMemo(() => calculatePlayerTotals(matches), [matches]);
  const mvpLeaders = useMemo(
    () => playerLeaders.filter((player) => player.mvpGames > 0),
    [playerLeaders],
  );
  const scoringLeaders = useMemo(() => calculateScoringLeaders(matches), [matches]);

  useEffect(() => {
    const currentRanks = mvpLeaders;
    const previousRanks = mvpRanksRef.current;
    if (pendingLiveUpdateRef.current) {
      const rankNotice = previousRanks
        ? describeMvpRankChange(previousRanks, currentRanks)
        : "";
      setNotice(rankNotice || "Tournament updates are live. Player stats and rankings have been refreshed.");
      pendingLiveUpdateRef.current = false;
    }
    mvpRanksRef.current = currentRanks;
  }, [matches, mvpLeaders]);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let refreshTimer = 0;
    const channel = client
      .channel("public-tournament-updates")
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "public_updates",
      }, () => {
        pendingLiveUpdateRef.current = true;
        window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => {
          void refreshData().then((success) => {
            if (!success) pendingLiveUpdateRef.current = false;
          });
        }, 200);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setLiveUpdateError("");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setLiveUpdateError("Live updates are unavailable. Reload the page to check for new changes.");
        }
      });
    return () => {
      window.clearTimeout(refreshTimer);
      void client.removeChannel(channel);
    };
  }, [refreshData]);

  const visiblePageItems = isAdmin && isSupabaseConfigured
    ? pageItems
    : pageItems.filter((item) => item.id !== "audit");
  const pageTitle = visiblePageItems.find((item) => item.id === page)?.label ?? "Overview";

  useEffect(() => {
    document.title = page === "overview" ? brandTitle : `${pageTitle} | ${brandTitle}`;
  }, [brandTitle, page, pageTitle]);

  useEffect(() => {
    if ((!isAdmin || !isSupabaseConfigured) && page === "audit") {
      setPage("overview");
    }
  }, [isAdmin, page]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={() => setPage("overview")}>
          <img className="brand-logo" src="/bokamoso-logo.svg" alt="Bokamoso Basketball Development Program" />
        </a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="navigation" aria-label="Main navigation">
          {visiblePageItems.map((item) => (
            <button
              className={`nav-item ${page === item.id ? "active" : ""}`}
              key={item.id}
              onClick={() => setPage(item.id)}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              {item.label}
              {item.id === "matches" && matches.length > 0 && (
                <span className="nav-count">{matches.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="season-chip"><span className="live-dot" /> Tournament workspace</div>
          <p>Every game. Every player. Every detail.</p>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <img className="mobile-brand-logo" src="/bokamoso-basketball.png" alt="" />
          <div className="breadcrumbs"><span>Workspace</span><b>/</b><strong>{pageTitle}</strong></div>
          <div className="topbar-right">
            <span className="connection-state">
              <span className={`status-dot ${isSupabaseConfigured ? "connected" : ""}`} />
              {isSupabaseConfigured ? "Supabase ready" : "Local demo"}
            </span>
            {installPrompt && (
              <button className="button button-small button-outline" onClick={() => void installApp()}>
                Install app
              </button>
            )}
            {!isAdmin && (
              <a
                className="button button-small button-outline"
                href={isSupabaseConfigured ? "#admin-sign-in" : "#local-demo-setup"}
              >
                {isSupabaseConfigured ? "Admin sign in" : "Set up admin sign-in"}
              </a>
            )}
            {isSupabaseConfigured && (
              isAdmin
                ? <button className="text-button" onClick={() => void signOut()}>Sign out</button>
                : null
            )}
            <div className="user-avatar">BH</div>
          </div>
        </header>

        <div className="page-content">
          {!isSupabaseConfigured && <SetupBanner />}
          {isSupabaseConfigured && (isPasswordRecovery || !isAdmin) && (
            <SetupBanner
              auth
              recovery={isPasswordRecovery}
              email={authEmail}
              password={authPassword}
              confirmPassword={confirmPassword}
              busy={authBusy}
              error={authError}
              onEmailChange={setAuthEmail}
              onPasswordChange={setAuthPassword}
              onConfirmPasswordChange={setConfirmPassword}
              onSubmit={isPasswordRecovery ? updatePassword : signIn}
              onForgotPassword={() => void requestPasswordReset()}
            />
          )}
          {notice && <div className="toast" role="status">{notice}</div>}
          {loadError && (
            <div className="error-banner" role="alert">
              <span><strong>Couldn’t load your tournament data.</strong> {loadError}</span>
              <button className="button button-small button-outline" onClick={() => void refreshData()}>
                Try again
              </button>
            </div>
          )}
          {liveUpdateError && (
            <div className="error-banner" role="alert">
              <span><strong>Live updates unavailable.</strong> {liveUpdateError}</span>
              <button className="button button-small button-outline" onClick={() => void refreshData()}>
                Refresh data
              </button>
            </div>
          )}

          {loading && isSupabaseConfigured ? (
            <div className="loading-state"><span className="spinner" /> Loading tournament data…</div>
          ) : (
            <>
              {page === "overview" && (
                <OverviewPage
                  brandTitle={brandTitle}
                  teams={teams}
                  players={players}
                  matches={matches}
                  standings={standings}
                  mvpLeaders={mvpLeaders}
                  scoringLeaders={scoringLeaders}
                  teamById={teamById}
                  isAdmin={isAdmin}
                  onNavigate={setPage}
                />
              )}
              {page === "teams" && (
                <TeamsPage
                  teams={teams}
                  players={players}
                  matches={matches}
                  isAdmin={isAdmin}
                  onRefresh={refreshData}
                  onNotice={setNotice}
                />
              )}
              {page === "players" && (
                <PlayersPage
                  teams={teams}
                  players={players}
                  leaders={playerLeaders}
                  isAdmin={isAdmin}
                  onRefresh={refreshData}
                  onNotice={setNotice}
                />
              )}
              {page === "matches" && (
                <MatchesPage
                  teams={teams}
                  players={players}
                  matches={matches}
                  teamById={teamById}
                  isAdmin={isAdmin}
                  onRefresh={refreshData}
                  onNotice={setNotice}
                />
              )}
              {page === "newsroom" && (
                <NewsroomPage
                  posts={newsPosts}
                  loadError={newsLoadError}
                  isAdmin={isAdmin}
                  onRefresh={refreshData}
                  onNotice={setNotice}
                />
              )}
              {page === "privacy" && <PrivacyPage />}
              {page === "audit" && isAdmin && isSupabaseConfigured && <AuditPage onRefresh={refreshData} onNotice={setNotice} />}
            </>
          )}
          <footer className="page-footer">
            <span>{brandTitle}</span>
            <span>Created by Sekantsi Khalane</span>
            <a href="tel:62066874">Contact: 62066874</a>
            {page === "overview" && <span>Made for the love of the game · {matches.length} games logged</span>}
            <button className="text-button" onClick={() => setPage("privacy")}>Privacy</button>
          </footer>
        </div>
      </main>
    </div>
  );
}

type SetupBannerProps = {
  auth?: boolean;
  recovery?: boolean;
  email?: string;
  password?: string;
  confirmPassword?: string;
  busy?: boolean;
  error?: string;
  onEmailChange?: (value: string) => void;
  onPasswordChange?: (value: string) => void;
  onConfirmPasswordChange?: (value: string) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onForgotPassword?: () => void;
};

function SetupBanner(props: SetupBannerProps = {}) {
  return (
    <div id={props.auth ? "admin-sign-in" : "local-demo-setup"} className="setup-banner">
      <span className="setup-icon">!</span>
      <div>
        <strong>{props.auth ? "Administrator sign-in required" : "Local demo mode"}</strong>
        <p>
          {props.auth
            ? props.recovery
              ? "Choose a new password below to finish recovering your administrator account."
              : "Public visitors can view results. Sign in with an administrator account to edit records."
            : "Teams and stats are saved only in this browser. Production sign-in and shared data require VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel, followed by a new deployment."}
        </p>
        {props.auth && props.onSubmit && (
          <form className="auth-form" onSubmit={props.onSubmit}>
            {!props.recovery && (
              <input
                aria-label="Administrator email"
                type="email"
                required
                value={props.email}
                onChange={(event) => props.onEmailChange?.(event.target.value)}
                placeholder="Email"
              />
            )}
            <input
              aria-label={props.recovery ? "New administrator password" : "Administrator password"}
              type="password"
              required
              minLength={props.recovery ? 6 : undefined}
              value={props.password}
              onChange={(event) => props.onPasswordChange?.(event.target.value)}
              placeholder={props.recovery ? "New password" : "Password"}
            />
            {props.recovery && (
              <input
                aria-label="Confirm new password"
                type="password"
                required
                minLength={6}
                value={props.confirmPassword}
                onChange={(event) => props.onConfirmPasswordChange?.(event.target.value)}
                placeholder="Confirm new password"
              />
            )}
            <button className="button button-primary button-small" type="submit" disabled={props.busy}>
              {props.busy
                ? props.recovery ? "Updating…" : "Signing in…"
                : props.recovery ? "Update password" : "Sign in"}
            </button>
            {!props.recovery && props.onForgotPassword && (
              <button
                className="text-button auth-forgot-password"
                type="button"
                disabled={props.busy}
                onClick={props.onForgotPassword}
              >
                Forgot password?
              </button>
            )}
            {props.error && <span className="auth-error" role="alert">{props.error}</span>}
          </form>
        )}
      </div>
    </div>
  );
}

function PlayerLeaderPanel({
  title,
  subtitle,
  emptyText,
  leaders,
  metric,
  players,
  teamById,
  onNavigate,
  actionLabel = "View players",
  limit = 10,
}: {
  title: string;
  subtitle: string;
  emptyText: string;
  leaders: PlayerTotals[];
  metric: "mvp" | "points";
  players: Player[];
  teamById: Map<string, Team>;
  onNavigate: (page: Page) => void;
  actionLabel?: string;
  limit?: number;
}) {
  return (
    <div className="panel leaders-panel">
      <PanelHeading title={title} subtitle={subtitle} action={actionLabel} onAction={() => onNavigate("players")} />
      {leaders.length === 0 ? (
        <EmptyState title="No ranked players yet" text={emptyText} />
      ) : (
        <div className="leader-list">
          {leaders.slice(0, limit).map((leader, index) => {
            const player = players.find((item) => item.id === leader.player_id);
            return (
              <div className="leader-row" key={leader.player_id}>
                <span className="leader-rank">{String(index + 1).padStart(2, "0")}</span>
                <PlayerPrivacyAvatar player={player} fallbackName={leader.player_name} />
                <div className="leader-info">
                  <strong>{displayPlayerName(player, leader.player_name)}</strong>
                  <small>{teamById.get(leader.team_id)?.name ?? "Former player"}</small>
                </div>
                <div className="leader-score">
                  <strong>{metric === "mvp" ? leader.mvpPtsPerGame.toFixed(1) : leader.points}</strong>
                  <small>{metric === "mvp" ? "MVP PTS/G" : "PTS"}</small>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

type OverviewPageProps = {
  brandTitle: string;
  teams: Team[];
  players: Player[];
  matches: Match[];
  standings: Standing[];
  mvpLeaders: PlayerTotals[];
  scoringLeaders: PlayerTotals[];
  teamById: Map<string, Team>;
  isAdmin: boolean;
  onNavigate: (page: Page) => void;
};

function OverviewPage({
  brandTitle,
  teams,
  players,
  matches,
  standings,
  mvpLeaders,
  scoringLeaders,
  teamById,
  isAdmin,
  onNavigate,
}: OverviewPageProps) {
  const totalPoints = matches.reduce((total, match) => total + match.score_a + match.score_b, 0);

  return (
    <>
      <section className="welcome-row">
        <div>
          <div className="eyebrow"><span className="live-dot" /> SEASON OVERVIEW</div>
          <h1>{brandTitle}</h1>
          <p className="page-subtitle">A clear view of your tournament, from opening tip to final buzzer.</p>
        </div>
        {isAdmin && (
          <button className="button button-primary" onClick={() => onNavigate("matches")}>
            <span aria-hidden="true">＋</span> Record a game
          </button>
        )}
      </section>

      <section className="stat-cards" aria-label="Tournament summary">
        <SummaryCard label="TEAMS" value={teams.length} caption="In this tournament" icon="⌂" tone="lime" />
        <SummaryCard label="PLAYERS" value={players.length} caption="Across all teams" icon="◎" tone="violet" />
        <SummaryCard label="GAMES PLAYED" value={matches.length} caption="Scores recorded" icon="▣" tone="orange" />
        <SummaryCard label="TOTAL POINTS" value={totalPoints.toLocaleString()} caption="Scored so far" icon="↗" tone="blue" />
      </section>

      <section className="dashboard-grid">
        <div className="panel standings-panel">
          <PanelHeading title="League standings" subtitle="Win-loss record and point differential" action="View teams" onAction={() => onNavigate("teams")} />
          {standings.length === 0 ? (
            <EmptyState title="Standings are waiting" text="Add teams and record a game to see the table take shape." />
          ) : (
            <div className="table-scroll">
              <table>
                <thead><tr><th>TEAM</th><th>GP</th><th>W</th><th>L</th><th>PF</th><th>DIFF</th></tr></thead>
                <tbody>
                  {standings.slice(0, 6).map((row, index) => (
                    <tr key={row.team.id}>
                      <td><div className="team-cell"><span className="rank">{String(index + 1).padStart(2, "0")}</span><TeamAvatar team={row.team} /><strong>{row.team.name}</strong></div></td>
                      <td>{row.played}</td><td className="positive">{row.wins}</td><td>{row.losses}</td><td>{row.pointsFor}</td>
                      <td className={row.pointsFor - row.pointsAgainst >= 0 ? "positive" : "negative"}>
                        {row.pointsFor - row.pointsAgainst > 0 ? "+" : ""}{row.pointsFor - row.pointsAgainst}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <PlayerLeaderPanel
          title="Season MVP"
          subtitle="MVP PTS per game; NA values are excluded."
          emptyText="Add at least one recorded stat to rank MVP candidates."
          leaders={mvpLeaders}
          metric="mvp"
          players={players}
          teamById={teamById}
          onNavigate={onNavigate}
          actionLabel="View more"
        />
      </section>

      <section className="dashboard-grid">
        <PlayerLeaderPanel
          title="Season scoring leaders"
          subtitle="Most recorded points across the season."
          emptyText="Player point totals will appear after box scores are added."
          leaders={scoringLeaders}
          metric="points"
          players={players}
          teamById={teamById}
          onNavigate={onNavigate}
          actionLabel="View more"
        />
        <PlayerLeaderPanel
          title="All-Bokamoso First Team"
          subtitle="Top five players across all teams by MVP PTS per game."
          emptyText="Add recorded player stats to choose the First Team."
          leaders={mvpLeaders.slice(0, 5)}
          metric="mvp"
          players={players}
          teamById={teamById}
          onNavigate={onNavigate}
          limit={5}
        />
      </section>

      <section className="panel recent-panel">
        <PanelHeading title="Recent games" subtitle="Latest scores from your tournament" action="All games" onAction={() => onNavigate("matches")} />
        {matches.length === 0 ? (
          <EmptyState title="The court is yours" text="Record your first game to start tracking results and player performance." />
        ) : (
          <div className="recent-games">
            {matches.slice(0, 4).map((match) => (
              <GameScore key={match.id} match={match} teamById={teamById} />
            ))}
          </div>
        )}
      </section>

    </>
  );
}

function SummaryCard({ label, value, caption, icon, tone }: {
  label: string; value: string | number; caption: string; icon: string; tone: string;
}) {
  return (
    <div className="summary-card">
      <div className="summary-top"><span className={`summary-icon ${tone}`}>{icon}</span><span className="card-label">{label}</span></div>
      <strong className="summary-value">{value}</strong>
      <span className="summary-caption">{caption}</span>
    </div>
  );
}

function readVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const objectUrl = URL.createObjectURL(file);
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("Could not read this video's duration. Try another video."));
    }, 10000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute("src");
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = video.duration;
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0) {
        reject(new Error("Could not read this video's duration. Try another video."));
        return;
      }
      resolve(duration);
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("Could not read this video's duration. Try another video."));
    };
    video.src = objectUrl;
  });
}

function NewsroomPage({
  posts,
  loadError,
  isAdmin,
  onRefresh,
  onNotice,
}: {
  posts: NewsPost[];
  loadError: string;
  isAdmin: boolean;
  onRefresh: () => Promise<boolean>;
  onNotice: (message: string) => void;
}) {
  const [description, setDescription] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const fileSelectionRef = useRef(0);

  async function selectMedia(file: File | undefined) {
    const selection = ++fileSelectionRef.current;
    setSelectedFile(null);
    setVideoDuration(null);
    setError("");
    if (!file) return;
    const allowedTypes = [
      "image/jpeg", "image/png", "image/webp", "image/gif",
      "video/mp4", "video/webm", "video/quicktime",
    ];
    if (!allowedTypes.includes(file.type)) {
      setError("Choose a JPG, PNG, WebP, GIF, MP4, WebM, or MOV file.");
      return;
    }
    if (file.type.startsWith("video/")) {
      try {
        const duration = await readVideoDuration(file);
        if (selection !== fileSelectionRef.current) return;
        if (duration > 180) {
          setError("Videos must be 3 minutes or shorter.");
          return;
        }
        setVideoDuration(duration);
      } catch (selectionError) {
        if (selection !== fileSelectionRef.current) return;
        setError(getErrorMessage(selectionError));
        return;
      }
    }
    setSelectedFile(file);
  }

  async function publishPost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!supabase || !isAdmin) {
      setError("Sign in as an administrator with Supabase enabled to publish newsroom posts.");
      return;
    }
    if (!selectedFile) {
      setError("Choose a photo or video to publish.");
      return;
    }
    if (selectedFile.type.startsWith("video/") && (videoDuration === null || videoDuration > 180)) {
      setError("Videos must be 3 minutes or shorter.");
      return;
    }

    setUploading(true);
    let uploadedPath: string | null = null;
    try {
      const extensionByType: Record<string, string> = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
        "video/mp4": "mp4",
        "video/webm": "webm",
        "video/quicktime": "mov",
      };
      uploadedPath = `${crypto.randomUUID()}.${extensionByType[selectedFile.type]}`;
      const { error: uploadError } = await supabase.storage
        .from("newsroom-media")
        .upload(uploadedPath, selectedFile, { contentType: selectedFile.type, upsert: false });
      if (uploadError) throw uploadError;

      const { error: insertError } = await supabase.from("news_posts").insert({
        id: crypto.randomUUID(),
        description: description.trim(),
        media_path: uploadedPath,
        media_type: selectedFile.type.startsWith("video/") ? "video" : "image",
        media_duration_seconds: videoDuration === null ? null : Math.ceil(videoDuration),
      });
      if (insertError) {
        const { error: cleanupError } = await supabase.storage
          .from("newsroom-media")
          .remove([uploadedPath]);
        if (cleanupError) {
          throw new Error(`${getErrorMessage(insertError)} The uploaded media could not be cleaned up: ${getErrorMessage(cleanupError)}`);
        }
        throw insertError;
      }

      setDescription("");
      setSelectedFile(null);
      setVideoDuration(null);
      onNotice("Your newsroom post is live.");
      await onRefresh();
    } catch (publishError) {
      setError(getErrorMessage(publishError));
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <PageIntro
        eyebrow="COURTSIDE STORIES"
        title="Newsroom"
        subtitle="Photos, highlights, and updates from across the tournament."
      />
      {isAdmin && (
        supabase ? (
          <section className="panel newsroom-composer">
            <div className="section-heading">
              <div><h2>Share a moment</h2><p>Post a photo or a video highlight up to 3 minutes long.</p></div>
            </div>
            <form className="newsroom-form" onSubmit={(event) => void publishPost(event)}>
              <label>
                Description
                <textarea
                  required
                  maxLength={500}
                  rows={3}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="What’s happening around the tournament?"
                />
              </label>
              <label>
                Photo or short clip
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                  onChange={(event) => void selectMedia(event.target.files?.[0])}
                />
                <small className="newsroom-hint">
                  JPG, PNG, WebP, GIF, MP4, WebM, or MOV. Videos are limited to 3 minutes.
                  {selectedFile && ` Selected: ${selectedFile.name}${videoDuration === null ? "" : ` (${Math.ceil(videoDuration)} sec)`}.`}
                </small>
              </label>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button className="button button-primary" type="submit" disabled={uploading || !selectedFile}>
                {uploading ? "Publishing…" : "Share post"}
              </button>
            </form>
          </section>
        ) : (
          <div className="inline-hint newsroom-setup-hint">
            Configure Supabase and its newsroom storage bucket to publish photos and videos.
          </div>
        )
      )}
      <section className="newsroom-feed" aria-label="Newsroom posts">
        <div className="section-heading">
          <div><h2>From the court</h2><p>Latest moments from the Bokamoso community</p></div>
          <span className="newsroom-feed-label">TOURNAMENT FEED</span>
        </div>
        {loadError && (
          <div className="error-banner" role="alert">
            <span>
              <strong>Newsroom isn’t available yet.</strong> {loadError}
              {" "}In Supabase SQL Editor, run the latest <code>supabase/schema.sql</code> from the repository, then refresh this page.
            </span>
          </div>
        )}
        {posts.length === 0 && !loadError ? (
          <div className="panel"><EmptyState title="The newsroom is warming up" text="Tournament photos and highlights will appear here as soon as the first post is shared." /></div>
        ) : posts.length > 0 ? (
          <div className="newsroom-posts">
            {posts.map((post) => {
              const mediaUrl = supabase?.storage.from("newsroom-media").getPublicUrl(post.media_path).data.publicUrl;
              return (
                <article className="panel newsroom-post" key={post.id}>
                  <header className="newsroom-post-header">
                    <img src="/bokamoso-basketball.png" alt="" />
                    <div><strong>Bokamoso Hoops</strong><small>Official tournament update</small></div>
                    <time dateTime={post.created_at}>{formatDate(post.created_at)}</time>
                  </header>
                  {mediaUrl && post.media_type === "video" ? (
                    <video className="newsroom-media" src={mediaUrl} controls playsInline preload="metadata">
                      Your browser does not support video playback.
                    </video>
                  ) : mediaUrl ? (
                    <img className="newsroom-media" src={mediaUrl} alt={post.description || "Bokamoso tournament photo"} loading="lazy" />
                  ) : (
                    <div className="newsroom-media-error" role="status">This media is unavailable.</div>
                  )}
                  <div className="newsroom-post-copy">
                    <p>{post.description}</p>
                    <span className="newsroom-tag">BOKAMOSO · TOURNAMENT</span>
                  </div>
                </article>
              );
            })}
          </div>
        ) : null}
      </section>
    </>
  );
}

function PanelHeading({ title, subtitle, action, onAction }: {
  title: string; subtitle: string; action?: string; onAction?: () => void;
}) {
  return (
    <div className="panel-heading">
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      {action && onAction && <button className="text-button" onClick={onAction}>{action}<span aria-hidden="true"> ↗</span></button>}
    </div>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><span className="empty-mark">◌</span><strong>{title}</strong><p>{text}</p></div>;
}

function TeamAvatar({ team, small = false }: { team: Team; small?: boolean }) {
  return (
    <span className={`team-avatar ${small ? "small" : ""}`}>
      {team.logo ? <img src={team.logo} alt="" /> : initials(team.name)}
    </span>
  );
}

function PlayerAvatar({ name, photo, small = false }: { name: string; photo?: string; small?: boolean }) {
  return (
    <span className={`player-avatar ${small ? "small" : ""}`}>
      {photo ? <img src={photo} alt="" /> : initials(name)}
    </span>
  );
}

function GameScore({ match, teamById }: { match: Match; teamById: Map<string, Team> }) {
  const teamA = match.team_a_id ? teamById.get(match.team_a_id) : undefined;
  const teamB = match.team_b_id ? teamById.get(match.team_b_id) : undefined;
  const teamAName = teamA?.name ?? match.opponent_a_name ?? "Home team";
  const teamBName = teamB?.name ?? match.opponent_b_name ?? "Away team";
  return (
    <div className="game-card">
      <div className="game-meta"><span>{match.week}</span><span>{formatDate(match.match_date)}</span></div>
      <div className="game-sides">
        <div className={`game-team ${match.score_a > match.score_b ? "winner" : ""}`}>
          {teamA && <TeamAvatar team={teamA} small />}
          <strong>{teamAName}</strong>
          <b>{match.score_a}</b>
        </div>
        <div className="game-divider">—</div>
        <div className={`game-team ${match.score_b > match.score_a ? "winner" : ""}`}>
          {teamB && <TeamAvatar team={teamB} small />}
          <strong>{teamBName}</strong>
          <b>{match.score_b}</b>
        </div>
      </div>
      <div className="game-footer">
        <span className={`final-pill${match.is_forfeit ? " forfeit-pill" : ""}`}>{match.is_forfeit ? "FORFEIT" : "FINAL"}</span>
        <span>{match.box_scores.length} player lines</span>
      </div>
    </div>
  );
}

type FormNoticeProps = { message: string };
function FormNotice({ message }: FormNoticeProps) {
  return message ? <div className="form-error" role="alert">{message}</div> : null;
}

type TeamPageProps = {
  teams: Team[];
  players: Player[];
  matches: Match[];
  isAdmin: boolean;
  onRefresh: () => Promise<boolean>;
  onNotice: (message: string) => void;
};

function TeamsPage({ teams, players, matches, isAdmin, onRefresh, onNotice }: TeamPageProps) {
  const [editing, setEditing] = useState<Team | null>(null);
  const [name, setName] = useState("");
  const [logo, setLogo] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function startEdit(team: Team) {
    setEditing(team);
    setName(team.name);
    setLogo(team.logo);
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetForm() {
    setEditing(null);
    setName("");
    setLogo("");
    setError("");
  }

  async function saveTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (supabase) {
        const { data: allowed } = await supabase.rpc("is_admin");
        if (allowed !== true) throw new Error("ADMIN_REQUIRED");
      }
      const payload = teamSchema.parse({ name, logo });
      if (supabase) {
        const result = editing
          ? await supabase.from("teams").update(payload)
              .eq("id", editing.id)
              .eq("version", editing.version ?? 1)
              .select("id")
          : await supabase.from("teams").insert({
              id: crypto.randomUUID(),
              ...payload,
              sort_order: teams.length + 1,
            });
        if (result.error) throw result.error;
        if (editing && result.data?.length !== 1) {
          throw new Error("This team changed since you opened it. Reload the page and try again.");
        }
      } else {
        updateLocalData((data) => ({
          ...data,
          teams: editing
            ? data.teams.map((team) => team.id === editing.id ? { ...team, ...payload } : team)
            : [...data.teams, {
                id: crypto.randomUUID(),
                ...payload,
                sort_order: data.teams.length + 1,
                created_at: new Date().toISOString(),
              }],
        }));
      }
      resetForm();
      onNotice(editing ? "Team updated." : "Team added.");
      await onRefresh();
    } catch (saveError) {
      setError(saveError instanceof Error && saveError.message === "ADMIN_REQUIRED"
        ? "You must sign in as an administrator to change tournament data."
        : getErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function deleteTeam(team: Team) {
    const confirmed = window.confirm(
      `Delete ${team.name}? This permanently deletes its players. Existing games are kept, but the team becomes an outside opponent in those results.`,
    );
    if (!confirmed) return;
    try {
      if (supabase) {
        const { data: allowed } = await supabase.rpc("is_admin");
        if (allowed !== true) throw new Error("ADMIN_REQUIRED");
        const { error: deleteError } = await supabase.from("teams").delete().eq("id", team.id);
        if (deleteError) throw deleteError;
      } else {
        updateLocalData((data) => ({
          ...data,
          teams: data.teams.filter((item) => item.id !== team.id),
          players: data.players.filter((player) => player.team_id !== team.id),
          matches: data.matches.map((match) => ({
            ...match,
            team_a_id: match.team_a_id === team.id ? null : match.team_a_id,
            opponent_a_name: match.team_a_id === team.id ? team.name : match.opponent_a_name,
            team_b_id: match.team_b_id === team.id ? null : match.team_b_id,
            opponent_b_name: match.team_b_id === team.id ? team.name : match.opponent_b_name,
          })),
        }));
      }
      onNotice("Team and its related records deleted.");
      await onRefresh();
    } catch (deleteError) {
      onNotice(deleteError instanceof Error && deleteError.message === "ADMIN_REQUIRED"
        ? "Sign in as an administrator to delete tournament data."
        : `Could not delete team: ${getErrorMessage(deleteError)}`);
    }
  }

  return (
    <>
      <PageIntro eyebrow="TOURNAMENT SETUP" title="Teams" subtitle="Build your league and keep every roster under one roof." />
      <div className={`management-layout${isAdmin ? "" : " read-only-management"}`}>
        {isAdmin && <section className="panel form-panel">
          <PanelHeading title={editing ? "Edit team" : "Add a team"} subtitle="Set up the name and optional logo." />
          <form className="stack-form" onSubmit={(event) => void saveTeam(event)}>
            <label>Team name<input required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. City Falcons" /></label>
            <label>Logo image URL <span className="optional">OPTIONAL</span><input type="url" value={logo} onChange={(event) => setLogo(event.target.value)} placeholder="https://…" /></label>
            <FormNotice message={error} />
            <div className="form-actions">
              {editing && <button className="button button-outline" type="button" onClick={resetForm}>Cancel</button>}
              <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Add team"}</button>
            </div>
          </form>
        </section>}

        <section className="team-grid">
          {teams.map((team) => {
            const teamPlayers = players.filter((player) => player.team_id === team.id).length;
            const teamGames = matches.filter((match) => match.team_a_id === team.id || match.team_b_id === team.id).length;
            return (
              <article className="panel team-card" key={team.id}>
                <div className="team-card-top"><TeamAvatar team={team} /><span className="team-order">TEAM {String(team.sort_order).padStart(2, "0")}</span></div>
                <h3>{team.name}</h3>
                <p>{teamPlayers} {teamPlayers === 1 ? "player" : "players"} <span>·</span> {teamGames} {teamGames === 1 ? "game" : "games"}</p>
                {isAdmin && <div className="card-actions">
                  <button className="button button-small button-outline" onClick={() => startEdit(team)}>Edit</button>
                  <button className="icon-button danger" aria-label={`Delete ${team.name}`} onClick={() => void deleteTeam(team)}>×</button>
                </div>}
              </article>
            );
          })}
          {teams.length === 0 && <div className="panel empty-wide"><EmptyState title="No teams yet" text="Add your first team to get the tournament started." /></div>}
        </section>
      </div>
    </>
  );
}

function PageIntro({ eyebrow, title, subtitle, action }: {
  eyebrow: string; title: string; subtitle: string; action?: ReactNode;
}) {
  return (
    <section className="page-intro">
      <div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p className="page-subtitle">{subtitle}</p></div>
      {action}
    </section>
  );
}

type PlayersPageProps = {
  teams: Team[];
  players: Player[];
  leaders: PlayerTotals[];
  isAdmin: boolean;
  onRefresh: () => Promise<boolean>;
  onNotice: (message: string) => void;
};

function PlayersPage({ teams, players, leaders, isAdmin, onRefresh, onNotice }: PlayersPageProps) {
  const [editing, setEditing] = useState<Player | null>(null);
  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState("");
  const [jersey, setJersey] = useState("0");
  const [position, setPosition] = useState("G");
  const [photo, setPhoto] = useState("");
  const [privacyNameHidden, setPrivacyNameHidden] = useState(false);
  const [privacyPhotoHidden, setPrivacyPhotoHidden] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!teamId && teams[0]) setTeamId(teams[0].id);
  }, [teamId, teams]);

  function resetForm() {
    setEditing(null);
    setName("");
    setJersey("0");
    setPosition("G");
    setPhoto("");
    setPrivacyNameHidden(false);
    setPrivacyPhotoHidden(false);
    setError("");
    if (teams[0]) setTeamId(teams[0].id);
  }

  function startEdit(player: Player) {
    setEditing(player);
    setName(player.name);
    setTeamId(player.team_id);
    setJersey(String(player.jersey));
    setPosition(player.position);
    setPhoto(player.photo);
    setPrivacyNameHidden(Boolean(player.privacy_name_hidden));
    setPrivacyPhotoHidden(Boolean(player.privacy_photo_hidden));
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function savePlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (supabase) {
        const { data: allowed } = await supabase.rpc("is_admin");
        if (allowed !== true) throw new Error("ADMIN_REQUIRED");
      }
      const payload = playerSchema.parse({
        team_id: teamId,
        name,
        jersey: Number(jersey),
        position: position as "G" | "F" | "C" | "G/F" | "F/C",
        photo,
      });
      const privacyPayload = {
        privacy_name_hidden: privacyNameHidden,
        privacy_photo_hidden: privacyPhotoHidden,
      };
      if (supabase) {
        const result = editing
          ? await supabase.from("players").update({ ...payload, ...privacyPayload })
              .eq("id", editing.id)
              .eq("version", editing.version ?? 1)
              .select("id")
          : await supabase.from("players").insert({ id: crypto.randomUUID(), ...payload, ...privacyPayload });
        if (result.error) throw result.error;
        if (editing && result.data?.length !== 1) {
          throw new Error("This player changed since you opened it. Reload the page and try again.");
        }
      } else {
        updateLocalData((data) => ({
          ...data,
          players: editing
            ? data.players.map((player) => player.id === editing.id ? { ...player, ...payload, ...privacyPayload } : player)
            : [...data.players, {
                id: crypto.randomUUID(),
                ...payload,
                ...privacyPayload,
                created_at: new Date().toISOString(),
              }],
        }));
      }
      resetForm();
      onNotice(editing ? "Player updated." : "Player added.");
      await onRefresh();
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function deletePlayer(player: Player) {
    if (!window.confirm(`Delete ${player.name} from the roster?`)) return;
    try {
      if (supabase) {
        const { data: allowed } = await supabase.rpc("is_admin");
        if (allowed !== true) throw new Error("ADMIN_REQUIRED");
        const { error: deleteError } = await supabase.from("players").delete().eq("id", player.id);
        if (deleteError) throw deleteError;
      } else {
        updateLocalData((data) => ({
          ...data,
          players: data.players.filter((item) => item.id !== player.id),
        }));
      }
      onNotice("Player deleted.");
      await onRefresh();
    } catch (deleteError) {
      onNotice(`Could not delete player: ${getErrorMessage(deleteError)}`);
    }
  }

  const teamIdByPlayer = new Map(players.map((player) => [player.id, player.team_id]));
  const leaderById = new Map(leaders.map((leader) => [leader.player_id, leader]));
  const [filterTeam, setFilterTeam] = useState("all");
  const visiblePlayers = players.filter((player) => filterTeam === "all" || player.team_id === filterTeam);

  return (
    <>
      <PageIntro eyebrow="ROSTER MANAGEMENT" title="Players" subtitle="Know your roster and follow the numbers behind every performance." />
      <div className={`management-layout${isAdmin ? "" : " read-only-management"}`}>
        {isAdmin && <section className="panel form-panel">
          <PanelHeading title={editing ? "Edit player" : "Add a player"} subtitle="Player details and team assignment." />
          {teams.length === 0 ? (
            <EmptyState title="Add a team first" text="Player profiles need to belong to a team." />
          ) : (
            <form className="stack-form" onSubmit={(event) => void savePlayer(event)}>
              <label>Player name<input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Amari Johnson" /></label>
              <label>Team<select required value={teamId} onChange={(event) => setTeamId(event.target.value)}>{teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}</select></label>
              <div className="form-row">
                <label>Jersey #<input type="number" min="0" max="99" value={jersey} onChange={(event) => setJersey(event.target.value)} /></label>
                <label>Position<select value={position} onChange={(event) => setPosition(event.target.value)}><option>G</option><option>F</option><option>C</option><option>G/F</option><option>F/C</option></select></label>
              </div>
              <label>Photo image URL <span className="optional">OPTIONAL</span><input type="url" value={photo} onChange={(event) => setPhoto(event.target.value)} placeholder="https://…" /></label>
              <fieldset className="privacy-options">
                <legend>Privacy</legend>
                <label><input type="checkbox" checked={privacyNameHidden} onChange={(event) => setPrivacyNameHidden(event.target.checked)} /> Hide full name (show jersey number)</label>
                <label><input type="checkbox" checked={privacyPhotoHidden} onChange={(event) => setPrivacyPhotoHidden(event.target.checked)} /> Hide photo</label>
              </fieldset>
              <FormNotice message={error} />
              <div className="form-actions">
                {editing && <button className="button button-outline" type="button" onClick={resetForm}>Cancel</button>}
                <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Add player"}</button>
              </div>
            </form>
          )}
        </section>}

        <section className="panel roster-panel">
          <div className="roster-toolbar">
            <PanelHeading title="Player roster" subtitle={`${players.length} total ${players.length === 1 ? "player" : "players"}`} />
            <select aria-label="Filter by team" className="filter-select" value={filterTeam} onChange={(event) => setFilterTeam(event.target.value)}>
              <option value="all">All teams</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </div>
          {visiblePlayers.length === 0 ? (
            <EmptyState title={players.length === 0 ? "No players yet" : "No players on this team"} text="Add players to build a roster and track box scores." />
          ) : (
            <div className="roster-list">
              {visiblePlayers.map((player) => {
                const stats = leaderById.get(player.id);
                const team = teams.find((item) => item.id === teamIdByPlayer.get(player.id));
                return (
                  <article className="roster-row" key={player.id}>
                    <PlayerPrivacyAvatar player={player} fallbackName={player.name} />
                    <div className="roster-player"><strong>{displayPlayerName(player, player.name)}</strong><small><span className="jersey-tag">#{player.jersey}</span> {player.position} <span>·</span> {team?.name ?? "Unknown team"}</small></div>
                    <div className="roster-stats"><span><strong>{stats?.points ?? 0}</strong><small>PTS</small></span><span><strong>{stats?.rebounds ?? 0}</strong><small>REB</small></span><span><strong>{stats?.assists ?? 0}</strong><small>AST</small></span></div>
                    {isAdmin && <div className="roster-actions"><button className="icon-button" aria-label={`Edit ${player.name}`} onClick={() => startEdit(player)}>✎</button><button className="icon-button danger" aria-label={`Delete ${player.name}`} onClick={() => void deletePlayer(player)}>×</button></div>}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

type MatchesPageProps = {
  teams: Team[];
  players: Player[];
  matches: Match[];
  teamById: Map<string, Team>;
  isAdmin: boolean;
  onRefresh: () => Promise<boolean>;
  onNotice: (message: string) => void;
};

function MatchesPage({ teams, players, matches, teamById, isAdmin, onRefresh, onNotice }: MatchesPageProps) {
  const [editing, setEditing] = useState<Match | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [week, setWeek] = useState("Game 1");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [teamAId, setTeamAId] = useState("");
  const [teamBId, setTeamBId] = useState("");
  const [sideAType, setSideAType] = useState<"team" | "opponent">("opponent");
  const [sideBType, setSideBType] = useState<"team" | "opponent">("opponent");
  const [opponentAName, setOpponentAName] = useState("");
  const [opponentBName, setOpponentBName] = useState("");
  const [scoreA, setScoreA] = useState("0");
  const [scoreB, setScoreB] = useState("0");
  const [isForfeit, setIsForfeit] = useState(false);
  const [boxEntries, setBoxEntries] = useState<Record<string, BoxScoreDraft>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const activePlayers = players.filter((player) =>
    (sideAType === "team" && player.team_id === teamAId) ||
    (sideBType === "team" && player.team_id === teamBId)
  );

  function resetForm() {
    setEditing(null);
    setWeek(`Game ${matches.length + 1}`);
    setDate(new Date().toISOString().slice(0, 10));
    setScoreA("0");
    setScoreB("0");
    setIsForfeit(false);
    setSideAType(teams[0] ? "team" : "opponent");
    setSideBType(teams[1] ? "team" : "opponent");
    setTeamAId(teams[0]?.id ?? "");
    setTeamBId(teams[1]?.id ?? "");
    setOpponentAName("");
    setOpponentBName("");
    setBoxEntries({});
    setError("");
    setFormOpen(false);
  }

  function openNewMatch() {
    setEditing(null);
    setWeek(`Game ${matches.length + 1}`);
    setDate(new Date().toISOString().slice(0, 10));
    setScoreA("0");
    setScoreB("0");
    setIsForfeit(false);
    setSideAType(teams[0] ? "team" : "opponent");
    setSideBType(teams[1] ? "team" : "opponent");
    setTeamAId(teams[0]?.id ?? "");
    setTeamBId(teams[1]?.id ?? "");
    setOpponentAName("");
    setOpponentBName("");
    setBoxEntries({});
    setError("");
    setFormOpen(true);
  }

  function openEditMatch(match: Match) {
    setEditing(match);
    setWeek(match.week);
    setDate(match.match_date.slice(0, 10));
    setSideAType(match.team_a_id ? "team" : "opponent");
    setSideBType(match.team_b_id ? "team" : "opponent");
    setTeamAId(match.team_a_id ?? "");
    setTeamBId(match.team_b_id ?? "");
    setOpponentAName(match.opponent_a_name ?? "");
    setOpponentBName(match.opponent_b_name ?? "");
    setScoreA(String(match.score_a));
    setScoreB(String(match.score_b));
    setIsForfeit(Boolean(match.is_forfeit));
    setBoxEntries(Object.fromEntries(match.box_scores.map((line) => [line.player_id, boxScoreToDraft(line)])));
    setError("");
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function changeStat(player: Player, key: StatKey, value: string) {
    setBoxEntries((current) => {
      const box = current[player.id] ?? makeBoxScore(player);
      return { ...current, [player.id]: { ...box, [key]: value } };
    });
  }

  async function saveMatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (supabase) {
        const { data: allowed } = await supabase.rpc("is_admin");
        if (allowed !== true) throw new Error("ADMIN_REQUIRED");
      }
      const boxScores = activePlayers
        .map((player) => parseBoxScoreDraft(boxEntries[player.id] ?? makeBoxScore(player)))
        .filter((line) =>
          STAT_FIELDS.some(({ key }) => line[key] === null || line[key] > 0) ||
          (["fg_made", "fg_attempted", "ft_made", "ft_attempted"] as const)
            .some((key) => line[key] !== null && line[key] !== undefined && line[key] > 0),
        );
      const payload = matchSchema.parse({
        week: week || "Game",
        match_date: date,
        team_a_id: sideAType === "team" ? teamAId : null,
        opponent_a_name: sideAType === "team"
          ? teams.find((team) => team.id === teamAId)?.name ?? null
          : opponentAName.trim() || null,
        score_a: Number(scoreA),
        team_b_id: sideBType === "team" ? teamBId : null,
        opponent_b_name: sideBType === "team"
          ? teams.find((team) => team.id === teamBId)?.name ?? null
          : opponentBName.trim() || null,
        score_b: Number(scoreB),
        is_forfeit: isForfeit,
      });
      const fullPayload = { ...payload, box_scores: boxScores };
      if (supabase) {
        const result = editing
          ? await supabase.from("matches").update(fullPayload)
              .eq("id", editing.id)
              .eq("version", editing.version ?? 1)
              .select("id")
          : await supabase.from("matches").insert({ id: crypto.randomUUID(), ...fullPayload });
        if (result.error) throw result.error;
        if (editing && result.data?.length !== 1) {
          throw new Error("This game changed since you opened it. Reload the page and try again.");
        }
      } else {
        updateLocalData((data) => ({
          ...data,
          matches: editing
            ? data.matches.map((match) => match.id === editing.id ? { ...match, ...fullPayload } : match)
            : [...data.matches, {
                id: crypto.randomUUID(),
                ...fullPayload,
                created_at: new Date().toISOString(),
              }],
        }));
      }
      resetForm();
      onNotice(editing ? "Game updated." : "Game recorded.");
      await onRefresh();
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function deleteMatch(match: Match) {
    if (!window.confirm(`Delete ${match.week} and its box score?`)) return;
    try {
      if (supabase) {
        const { data: allowed } = await supabase.rpc("is_admin");
        if (allowed !== true) throw new Error("ADMIN_REQUIRED");
        const { error: deleteError } = await supabase.from("matches").delete().eq("id", match.id);
        if (deleteError) throw deleteError;
      } else {
        updateLocalData((data) => ({
          ...data,
          matches: data.matches.filter((item) => item.id !== match.id),
        }));
      }
      onNotice("Game deleted.");
      await onRefresh();
    } catch (deleteError) {
      onNotice(`Could not delete game: ${getErrorMessage(deleteError)}`);
    }
  }

  return (
    <>
      <PageIntro
        eyebrow="GAME CENTER"
        title="Games & box scores"
        subtitle="Log final scores and capture the work behind every result."
        action={isAdmin ? <button className="button button-primary" onClick={openNewMatch}><span aria-hidden="true">＋</span> Record a game</button> : undefined}
      />

      {isAdmin && formOpen && (
        <section className="panel match-form-panel">
          <div className="match-form-heading">
            <PanelHeading title={editing ? "Edit game" : "Record a game"} subtitle="Enter the final score and player box-score lines." />
            <button className="icon-button" aria-label="Close form" onClick={resetForm}>×</button>
          </div>
            <form onSubmit={(event) => void saveMatch(event)}>
              <div className="match-meta-form">
                <label>Game / round<input required maxLength={40} value={week} onChange={(event) => setWeek(event.target.value)} placeholder="Game 1" /></label>
                <label>Date<input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
              </div>
              <div className="score-entry">
                <div className="score-team">
                  <span>HOME TEAM</span>
                  <select
                    aria-label="Home opponent type"
                    value={sideAType}
                    onChange={(event) => {
                      const type = event.target.value as "team" | "opponent";
                      setSideAType(type);
                      setTeamAId(type === "team" ? teams[0]?.id ?? "" : "");
                      setOpponentAName("");
                    }}
                  >
                    {teams.length > 0 && <option value="team">Tournament team</option>}
                    <option value="opponent">Other opponent</option>
                  </select>
                  {sideAType === "team" ? (
                    <select aria-label="Home team" value={teamAId} onChange={(event) => setTeamAId(event.target.value)}>
                      {teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
                    </select>
                  ) : (
                    <input aria-label="Home opponent name" required maxLength={80} value={opponentAName} onChange={(event) => setOpponentAName(event.target.value)} placeholder="e.g. South Africa U18" />
                  )}
                  <input aria-label="Home score" type="number" min="0" max="500" required value={scoreA} onChange={(event) => setScoreA(event.target.value)} />
                </div>
                <span className="versus">VS</span>
                <div className="score-team">
                  <span>AWAY TEAM</span>
                  <select
                    aria-label="Away opponent type"
                    value={sideBType}
                    onChange={(event) => {
                      const type = event.target.value as "team" | "opponent";
                      setSideBType(type);
                      setTeamBId(type === "team" ? teams.find((team) => team.id !== teamAId)?.id ?? teams[0]?.id ?? "" : "");
                      setOpponentBName("");
                    }}
                  >
                    {teams.length > 0 && <option value="team">Tournament team</option>}
                    <option value="opponent">Other opponent</option>
                  </select>
                  {sideBType === "team" ? (
                    <select aria-label="Away team" value={teamBId} onChange={(event) => setTeamBId(event.target.value)}>
                      {teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
                    </select>
                  ) : (
                    <input aria-label="Away opponent name" required maxLength={80} value={opponentBName} onChange={(event) => setOpponentBName(event.target.value)} placeholder="e.g. International select" />
                  )}
                  <input aria-label="Away score" type="number" min="0" max="500" required value={scoreB} onChange={(event) => setScoreB(event.target.value)} />
                </div>
              </div>

              <label className="forfeit-option">
                <input type="checkbox" checked={isForfeit} onChange={(event) => setIsForfeit(event.target.checked)} />
                Mark this game as a forfeit
              </label>

              <div className="box-score-heading"><div><h3>Player box scores</h3><p>Enter stats for players who appeared. Type NA when a stat was not recorded; it is excluded from totals and MVP calculations.</p></div><span className="stat-hint">PTS · REB · AST · STL · BLK · TOV · PF · FGM · FGA · FTM · FTA</span></div>
              {activePlayers.length === 0 ? (
                <div className="inline-hint">No players are assigned to these teams yet. You can save the score now and add box scores later by editing the game.</div>
              ) : (
                <div className="box-score-list">
                  {activePlayers.map((player) => {
                    const box = boxEntries[player.id] ?? makeBoxScore(player);
                    return (
                      <div className="box-score-row" key={player.id}>
                        <div className="box-player"><PlayerAvatar name={player.name} photo={player.photo} small /><div><strong>{player.name}</strong><small>#{player.jersey} · {teamById.get(player.team_id)?.name}</small></div></div>
                        <div className="box-inputs">
                          {STAT_FIELDS.map(({ key, label }) => (
                            <label key={key}><span>{label}</span><input type="text" aria-label={`${player.name} ${label}`} value={box[key]} onChange={(event) => changeStat(player, key, event.target.value)} /></label>
                          ))}
                          {([
                            ["fg_made", "FGM"],
                            ["fg_attempted", "FGA"],
                            ["ft_made", "FTM"],
                            ["ft_attempted", "FTA"],
                          ] as const).map(([key, label]) => (
                            <label key={key}><span>{label}</span><input type="text" aria-label={`${player.name} ${label}`} value={box[key]} onChange={(event) => setBoxEntries((current) => ({ ...current, [player.id]: { ...(current[player.id] ?? makeBoxScore(player)), [key]: event.target.value } }))} /></label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <FormNotice message={error} />
              <div className="form-actions match-actions"><button className="button button-outline" type="button" onClick={resetForm}>Cancel</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save game" : "Record game"}</button></div>
            </form>
        </section>
      )}

      <section className="matches-list-section">
        <div className="section-heading"><div><h2>Game log</h2><p>{matches.length} recorded {matches.length === 1 ? "game" : "games"}</p></div></div>
        {matches.length === 0 ? (
          <div className="panel"><EmptyState title="No games on the board" text="Record your first game to start building the season's history." /></div>
        ) : (
          <div className="matches-grid">
            {matches.map((match) => (
              <article className="panel match-card" key={match.id}>
                <div className="match-card-top"><span className="game-round">{match.week}</span><span className="game-date">{formatDate(match.match_date)}</span>{isAdmin && <div className="match-card-actions"><button className="icon-button" aria-label={`Edit ${match.week}`} onClick={() => openEditMatch(match)}>✎</button><button className="icon-button danger" aria-label={`Delete ${match.week}`} onClick={() => void deleteMatch(match)}>×</button></div>}</div>
                <GameScore match={match} teamById={teamById} />
                <div className="match-card-bottom">
                  <span className={`final-pill${match.is_forfeit ? " forfeit-pill" : ""}`}>{match.is_forfeit ? "FORFEIT" : "FINAL"}</span>
                  <span>{match.box_scores.length === 0
                    ? "No player stats"
                    : `${match.box_scores.length} player ${match.box_scores.length === 1 ? "line" : "lines"}`}</span>
                  {isAdmin && <button className="text-button" onClick={() => openEditMatch(match)}>
                    {match.box_scores.length === 0 ? "Add player stats ↗" : "Edit player stats ↗"}
                  </button>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function PrivacyPage() {
  return (
    <>
      <PageIntro
        eyebrow="PRIVACY"
        title="Privacy and data requests"
        subtitle="We minimize public information and support respectful, fair coverage of young players."
      />
      <section className="panel privacy-copy">
        <h2>Public information</h2>
        <p>Player names and photos are public by default, along with team names, jersey numbers, positions, scores and on-court statistics. Administrators can hide individual names or photos. A parent or guardian may request a correction, hiding or removal at <a href="mailto:khalanesekantsi1@gmail.com">khalanesekantsi1@gmail.com</a>.</p>
        <h2>Player privacy controls</h2>
        <p>Administrators can hide a player’s full name or photo. Hidden names are shown with a jersey number instead.</p>
        <h2>Newsroom posts</h2>
        <p>Photos and video highlights shared in the Newsroom are publicly viewable. Administrators should only post media they have permission to share, especially when it includes young players. Videos are limited to three minutes.</p>
        <h2>Data correction and removal</h2>
        <p>For corrections or removal requests, contact the tournament administrator who operates this site. Include the team, jersey number and specific information to remove. Do not include unnecessary personal information in the request.</p>
        <h2>Storage and analytics</h2>
        <p>Local demo mode stores tournament data only in the current browser. Supabase mode stores data in the configured database. This app does not intentionally use advertising or cross-site analytics.</p>
      </section>
    </>
  );
}

type AuditEntry = {
  id: number;
  table_name: string;
  record_id: string;
  operation: "INSERT" | "UPDATE" | "DELETE";
  changed_by: string | null;
  changed_at: string;
  old_data: unknown;
  new_data: unknown;
};

function AuditPage({ onRefresh, onNotice }: {
  onRefresh: () => Promise<boolean>;
  onNotice: (message: string) => void;
}) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [actionMessage, setActionMessage] = useState("");
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadAuditEntries() {
      setLoading(true);
      setError("");
      if (!supabase) {
        setError("Change history is available only when Supabase is configured.");
        setLoading(false);
        return;
      }
      const { data, error: queryError } = await supabase
        .from("audit_log")
        .select("id, table_name, record_id, operation, changed_by, changed_at, old_data, new_data")
        .order("id", { ascending: false })
        .limit(100);
      if (!active) return;
      if (queryError) {
        setError(getErrorMessage(queryError));
      } else {
        setEntries((data ?? []) as AuditEntry[]);
      }
      setLoading(false);
    }
    void loadAuditEntries();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  async function restoreEntry(entry: AuditEntry) {
    const action = entry.operation === "INSERT"
      ? "Undo this addition"
      : entry.operation === "UPDATE"
        ? "Restore the previous values"
        : "Restore this deleted record";
    const cascadeWarning = entry.table_name === "teams" && entry.operation !== "UPDATE"
      ? " Related players may also be removed or need to be restored separately."
      : "";
    if (!window.confirm(`${action} for ${entry.table_name} record ${entry.record_id}?${cascadeWarning}`)) return;
    if (!supabase) {
      setActionMessage("Restore is available only when Supabase is configured.");
      return;
    }

    setRestoringId(entry.id);
    setActionMessage("");
    try {
      const { error: restoreError } = await supabase.rpc("restore_audit_entry", { p_audit_id: entry.id });
      if (restoreError) throw restoreError;
      onNotice("Change restored.");
      setRefreshKey((current) => current + 1);
      await onRefresh();
    } catch (restoreError) {
      setActionMessage(`Could not restore change: ${getErrorMessage(restoreError)}`);
    } finally {
      setRestoringId(null);
    }
  }

  const latestEntryIds = new Set<number>();
  const seenRecords = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.table_name}:${entry.record_id}`;
    if (!seenRecords.has(key)) {
      seenRecords.add(key);
      latestEntryIds.add(entry.id);
    }
  }

  return (
    <>
      <PageIntro eyebrow="ADMINISTRATION" title="Change history" subtitle="Recent additions, edits and removals are recorded by the database." />
      {error && <div className="error-banner" role="alert">{error}</div>}
      {actionMessage && <div className={actionMessage.startsWith("Could not") ? "error-banner" : "toast"} role={actionMessage.startsWith("Could not") ? "alert" : "status"}>{actionMessage}</div>}
      <section className="panel audit-panel">
        <div className="section-heading"><div><h2>Latest changes</h2><p>Undo or restore the latest change to a team, player or game.</p></div></div>
        {loading ? (
          <div className="loading-state"><span className="spinner" /> Loading change history…</div>
        ) : entries.length === 0 && !error ? (
          <EmptyState title="No changes recorded" text="New changes will appear here after the database schema migration is applied." />
        ) : (
          <div className="audit-list">
            {entries.map((entry) => (
              <article className="audit-entry" key={entry.id}>
                <div className="audit-entry-heading">
                  <strong>{entry.operation} {entry.table_name}</strong>
                  <time dateTime={entry.changed_at}>{new Date(entry.changed_at).toLocaleString()}</time>
                </div>
                <p>Record <code>{entry.record_id}</code> · Admin {entry.changed_by ?? "unknown"}</p>
                <details>
                  <summary>View old and new values</summary>
                  <div className="audit-values">
                    <div><strong>Before</strong><pre>{entry.old_data === null ? "—" : JSON.stringify(entry.old_data, null, 2)}</pre></div>
                    <div><strong>After</strong><pre>{entry.new_data === null ? "—" : JSON.stringify(entry.new_data, null, 2)}</pre></div>
                  </div>
                </details>
                {latestEntryIds.has(entry.id) ? (
                  <button
                    className="button button-small button-outline audit-restore"
                    disabled={restoringId !== null}
                    onClick={() => void restoreEntry(entry)}
                  >
                    {restoringId === entry.id
                      ? "Restoring…"
                      : entry.operation === "DELETE"
                        ? "Restore deleted record"
                        : entry.operation === "INSERT"
                          ? "Undo addition"
                          : "Restore previous version"}
                  </button>
                ) : (
                  <small className="audit-older-note">Restore the newer change for this record first.</small>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

export default App;
