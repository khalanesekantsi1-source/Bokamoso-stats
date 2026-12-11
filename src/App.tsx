import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  getErrorMessage,
  isSupabaseConfigured,
  supabase,
} from "./lib/supabase";
import { readLocalData, updateLocalData } from "./lib/local-store";
import {
  STAT_FIELDS,
  type BoxScore,
  type Match,
  type Player,
  type PlayerTotals,
  type Standing,
  type StatKey,
  type Team,
} from "./types";

type Page = "overview" | "teams" | "players" | "matches";

const pageItems: { id: Page; label: string; icon: string }[] = [
  { id: "overview", label: "Overview", icon: "◫" },
  { id: "teams", label: "Teams", icon: "⌂" },
  { id: "players", label: "Players", icon: "◎" },
  { id: "matches", label: "Games", icon: "▣" },
];

function emptyStats(): Pick<BoxScore, StatKey> {
  return {
    points: 0,
    rebounds: 0,
    assists: 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
    fouls: 0,
  };
}

function makeBoxScore(player: Player): BoxScore {
  return {
    player_id: player.id,
    player_name: player.name,
    team_id: player.team_id,
    ...emptyStats(),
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
      points: Number(row.points) || 0,
      rebounds: Number(row.rebounds) || 0,
      assists: Number(row.assists) || 0,
      steals: Number(row.steals) || 0,
      blocks: Number(row.blocks) || 0,
      turnovers: Number(row.turnovers) || 0,
      fouls: Number(row.fouls) || 0,
    }];
  });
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
  const [brandTitle, setBrandTitle] = useState("BOKAMOSO HoopsAnalytics");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");

  const refreshData = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      if (!supabase) {
        const data = readLocalData();
        setTeams(data.teams);
        setPlayers(data.players);
        setMatches(data.matches);
        setBrandTitle(data.brandTitle);
        return;
      }

      const [teamResult, playerResult, matchResult, settingsResult] = await Promise.all([
        supabase.from("teams").select("*").order("sort_order").order("name"),
        supabase.from("players").select("*").order("name"),
        supabase.from("matches").select("*").order("match_date", { ascending: false }),
        supabase.from("program_settings").select("brand_title").eq("id", "default").maybeSingle(),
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
      if (settingsResult.data?.brand_title) {
        setBrandTitle(settingsResult.data.brand_title);
      }
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const teamById = useMemo(
    () => new Map(teams.map((team) => [team.id, team])),
    [teams],
  );

  const standings = useMemo(() => {
    const rows = new Map<string, Standing>(
      teams.map((team) => [
        team.id,
        { team, played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 },
      ]),
    );

    for (const match of matches) {
      const home = rows.get(match.team_a_id);
      const away = rows.get(match.team_b_id);
      if (!home || !away) continue;

      home.played += 1;
      away.played += 1;
      home.pointsFor += match.score_a;
      home.pointsAgainst += match.score_b;
      away.pointsFor += match.score_b;
      away.pointsAgainst += match.score_a;
      if (match.score_a > match.score_b) {
        home.wins += 1;
        away.losses += 1;
      } else if (match.score_b > match.score_a) {
        away.wins += 1;
        home.losses += 1;
      }
    }

    return [...rows.values()].sort(
      (a, b) =>
        b.wins - a.wins ||
        (b.pointsFor - b.pointsAgainst) - (a.pointsFor - a.pointsAgainst) ||
        a.team.name.localeCompare(b.team.name),
    );
  }, [matches, teams]);

  const playerLeaders = useMemo(() => {
    const totals = new Map<string, PlayerTotals>();
    for (const match of matches) {
      for (const line of match.box_scores) {
        const total = totals.get(line.player_id) ?? {
          player_id: line.player_id,
          player_name: line.player_name,
          team_id: line.team_id,
          games: 0,
          ...emptyStats(),
        };
        total.games += 1;
        for (const { key } of STAT_FIELDS) total[key] += line[key];
        totals.set(line.player_id, total);
      }
    }
    return [...totals.values()].sort((a, b) => b.points - a.points);
  }, [matches]);

  const pageTitle = pageItems.find((item) => item.id === page)?.label ?? "Overview";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={() => setPage("overview")}>
          <span className="brand-mark">B</span>
          <span className="brand-copy">
            <strong>BOKAMOSO</strong>
            <small>HOOPS ANALYTICS</small>
          </span>
        </a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="navigation" aria-label="Main navigation">
          {pageItems.map((item) => (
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
          <div className="breadcrumbs"><span>Workspace</span><b>/</b><strong>{pageTitle}</strong></div>
          <div className="topbar-right">
            <span className="connection-state">
              <span className={`status-dot ${isSupabaseConfigured ? "connected" : ""}`} />
              {isSupabaseConfigured ? "Supabase ready" : "Local demo"}
            </span>
            <div className="user-avatar">BH</div>
          </div>
        </header>

        <div className="page-content">
          {!isSupabaseConfigured && <SetupBanner />}
          {notice && <div className="toast" role="status">{notice}</div>}
          {loadError && (
            <div className="error-banner" role="alert">
              <span><strong>Couldn’t load your tournament data.</strong> {loadError}</span>
              <button className="button button-small button-outline" onClick={() => void refreshData()}>
                Try again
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
                  leaders={playerLeaders}
                  teamById={teamById}
                  onNavigate={setPage}
                />
              )}
              {page === "teams" && (
                <TeamsPage
                  teams={teams}
                  players={players}
                  matches={matches}
                  onRefresh={refreshData}
                  onNotice={setNotice}
                />
              )}
              {page === "players" && (
                <PlayersPage
                  teams={teams}
                  players={players}
                  leaders={playerLeaders}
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
                  onRefresh={refreshData}
                  onNotice={setNotice}
                />
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function SetupBanner() {
  return (
    <div className="setup-banner">
      <span className="setup-icon">!</span>
      <div>
        <strong>Local demo mode</strong>
        <p>
          Teams, players, and games are saved only in this browser. To share data across devices,
          add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to the
          deployment environment.
        </p>
      </div>
    </div>
  );
}

type OverviewPageProps = {
  brandTitle: string;
  teams: Team[];
  players: Player[];
  matches: Match[];
  standings: Standing[];
  leaders: PlayerTotals[];
  teamById: Map<string, Team>;
  onNavigate: (page: Page) => void;
};

function OverviewPage({
  brandTitle,
  teams,
  players,
  matches,
  standings,
  leaders,
  teamById,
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
        <button className="button button-primary" onClick={() => onNavigate("matches")}>
          <span aria-hidden="true">＋</span> Record a game
        </button>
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

        <div className="panel leaders-panel">
          <PanelHeading title="Top performers" subtitle="Season leaders by points" action="View players" onAction={() => onNavigate("players")} />
          {leaders.length === 0 ? (
            <EmptyState title="No player stats yet" text="Box scores will appear here after you record a game." />
          ) : (
            <div className="leader-list">
              {leaders.slice(0, 5).map((leader, index) => {
                const player = players.find((item) => item.id === leader.player_id);
                return (
                  <div className="leader-row" key={leader.player_id}>
                    <span className="leader-rank">{String(index + 1).padStart(2, "0")}</span>
                    <PlayerAvatar name={leader.player_name} photo={player?.photo} />
                    <div className="leader-info"><strong>{leader.player_name}</strong><small>{teamById.get(leader.team_id)?.name ?? "Former player"}</small></div>
                    <div className="leader-score"><strong>{leader.points}</strong><small>PTS</small></div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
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

      <footer className="page-footer"><span>{brandTitle}</span><span>Made for the love of the game <b>·</b> {matches.length} games logged</span></footer>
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
  const teamA = teamById.get(match.team_a_id);
  const teamB = teamById.get(match.team_b_id);
  return (
    <div className="game-card">
      <div className="game-meta"><span>{match.week}</span><span>{formatDate(match.match_date)}</span></div>
      <div className="game-sides">
        <div className={`game-team ${match.score_a > match.score_b ? "winner" : ""}`}>
          {teamA && <TeamAvatar team={teamA} small />}
          <strong>{teamA?.name ?? "Team A"}</strong>
          <b>{match.score_a}</b>
        </div>
        <div className="game-divider">—</div>
        <div className={`game-team ${match.score_b > match.score_a ? "winner" : ""}`}>
          {teamB && <TeamAvatar team={teamB} small />}
          <strong>{teamB?.name ?? "Team B"}</strong>
          <b>{match.score_b}</b>
        </div>
      </div>
      <div className="game-footer"><span className="final-pill">FINAL</span><span>{match.box_scores.length} player lines</span></div>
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
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
};

function TeamsPage({ teams, players, matches, onRefresh, onNotice }: TeamPageProps) {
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
      const payload = { name: name.trim(), logo: logo.trim() };
      if (supabase) {
        const result = editing
          ? await supabase.from("teams").update(payload).eq("id", editing.id)
          : await supabase.from("teams").insert({
              id: crypto.randomUUID(),
              ...payload,
              sort_order: teams.length + 1,
            });
        if (result.error) throw result.error;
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
      setError(getErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function deleteTeam(team: Team) {
    const confirmed = window.confirm(
      `Delete ${team.name}? This also permanently deletes its players and matches because of the database cascade rule.`,
    );
    if (!confirmed) return;
    try {
      if (supabase) {
        const { error: deleteError } = await supabase.from("teams").delete().eq("id", team.id);
        if (deleteError) throw deleteError;
      } else {
        updateLocalData((data) => ({
          ...data,
          teams: data.teams.filter((item) => item.id !== team.id),
          players: data.players.filter((player) => player.team_id !== team.id),
          matches: data.matches.filter((match) => match.team_a_id !== team.id && match.team_b_id !== team.id),
        }));
      }
      onNotice("Team and its related records deleted.");
      await onRefresh();
    } catch (deleteError) {
      onNotice(`Could not delete team: ${getErrorMessage(deleteError)}`);
    }
  }

  return (
    <>
      <PageIntro eyebrow="TOURNAMENT SETUP" title="Teams" subtitle="Build your league and keep every roster under one roof." />
      <div className="management-layout">
        <section className="panel form-panel">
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
        </section>

        <section className="team-grid">
          {teams.map((team) => {
            const teamPlayers = players.filter((player) => player.team_id === team.id).length;
            const teamGames = matches.filter((match) => match.team_a_id === team.id || match.team_b_id === team.id).length;
            return (
              <article className="panel team-card" key={team.id}>
                <div className="team-card-top"><TeamAvatar team={team} /><span className="team-order">TEAM {String(team.sort_order).padStart(2, "0")}</span></div>
                <h3>{team.name}</h3>
                <p>{teamPlayers} {teamPlayers === 1 ? "player" : "players"} <span>·</span> {teamGames} {teamGames === 1 ? "game" : "games"}</p>
                <div className="card-actions">
                  <button className="button button-small button-outline" onClick={() => startEdit(team)}>Edit</button>
                  <button className="icon-button danger" aria-label={`Delete ${team.name}`} onClick={() => void deleteTeam(team)}>×</button>
                </div>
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
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
};

function PlayersPage({ teams, players, leaders, onRefresh, onNotice }: PlayersPageProps) {
  const [editing, setEditing] = useState<Player | null>(null);
  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState("");
  const [jersey, setJersey] = useState("0");
  const [position, setPosition] = useState("G");
  const [photo, setPhoto] = useState("");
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
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function savePlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = {
        team_id: teamId,
        name: name.trim(),
        jersey: Number(jersey),
        position: position.trim() || "G",
        photo: photo.trim(),
      };
      if (supabase) {
        const result = editing
          ? await supabase.from("players").update(payload).eq("id", editing.id)
          : await supabase.from("players").insert({ id: crypto.randomUUID(), ...payload });
        if (result.error) throw result.error;
      } else {
        updateLocalData((data) => ({
          ...data,
          players: editing
            ? data.players.map((player) => player.id === editing.id ? { ...player, ...payload } : player)
            : [...data.players, {
                id: crypto.randomUUID(),
                ...payload,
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
      <div className="management-layout">
        <section className="panel form-panel">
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
              <FormNotice message={error} />
              <div className="form-actions">
                {editing && <button className="button button-outline" type="button" onClick={resetForm}>Cancel</button>}
                <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Add player"}</button>
              </div>
            </form>
          )}
        </section>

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
                    <PlayerAvatar name={player.name} photo={player.photo} />
                    <div className="roster-player"><strong>{player.name}</strong><small><span className="jersey-tag">#{player.jersey}</span> {player.position} <span>·</span> {team?.name ?? "Unknown team"}</small></div>
                    <div className="roster-stats"><span><strong>{stats?.points ?? 0}</strong><small>PTS</small></span><span><strong>{stats?.rebounds ?? 0}</strong><small>REB</small></span><span><strong>{stats?.assists ?? 0}</strong><small>AST</small></span></div>
                    <div className="roster-actions"><button className="icon-button" aria-label={`Edit ${player.name}`} onClick={() => startEdit(player)}>✎</button><button className="icon-button danger" aria-label={`Delete ${player.name}`} onClick={() => void deletePlayer(player)}>×</button></div>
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
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
};

function MatchesPage({ teams, players, matches, teamById, onRefresh, onNotice }: MatchesPageProps) {
  const [editing, setEditing] = useState<Match | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [week, setWeek] = useState("Game 1");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [teamAId, setTeamAId] = useState("");
  const [teamBId, setTeamBId] = useState("");
  const [scoreA, setScoreA] = useState("0");
  const [scoreB, setScoreB] = useState("0");
  const [boxEntries, setBoxEntries] = useState<Record<string, BoxScore>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!teamAId && teams[0]) setTeamAId(teams[0].id);
    if (!teamBId && teams[1]) setTeamBId(teams[1].id);
  }, [teamAId, teamBId, teams]);

  const activePlayers = players.filter((player) => player.team_id === teamAId || player.team_id === teamBId);

  function resetForm() {
    setEditing(null);
    setWeek(`Game ${matches.length + 1}`);
    setDate(new Date().toISOString().slice(0, 10));
    setScoreA("0");
    setScoreB("0");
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
    setBoxEntries({});
    setError("");
    setFormOpen(true);
  }

  function openEditMatch(match: Match) {
    setEditing(match);
    setWeek(match.week);
    setDate(match.match_date.slice(0, 10));
    setTeamAId(match.team_a_id);
    setTeamBId(match.team_b_id);
    setScoreA(String(match.score_a));
    setScoreB(String(match.score_b));
    setBoxEntries(Object.fromEntries(match.box_scores.map((line) => [line.player_id, line])));
    setError("");
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function changeStat(player: Player, key: StatKey, value: string) {
    setBoxEntries((current) => {
      const box = current[player.id] ?? makeBoxScore(player);
      return { ...current, [player.id]: { ...box, [key]: Number(value) || 0 } };
    });
  }

  async function saveMatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (teamAId === teamBId) {
      setError("Choose two different teams for the game.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const boxScores = activePlayers
        .map((player) => boxEntries[player.id] ?? makeBoxScore(player))
        .filter((line) => STAT_FIELDS.some(({ key }) => line[key] > 0));
      const payload = {
        week: week.trim() || "Game",
        match_date: date,
        team_a_id: teamAId,
        score_a: Number(scoreA),
        team_b_id: teamBId,
        score_b: Number(scoreB),
        box_scores: boxScores,
      };
      if (supabase) {
        const result = editing
          ? await supabase.from("matches").update(payload).eq("id", editing.id)
          : await supabase.from("matches").insert({ id: crypto.randomUUID(), ...payload });
        if (result.error) throw result.error;
      } else {
        updateLocalData((data) => ({
          ...data,
          matches: editing
            ? data.matches.map((match) => match.id === editing.id ? { ...match, ...payload } : match)
            : [...data.matches, {
                id: crypto.randomUUID(),
                ...payload,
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
        action={<button className="button button-primary" onClick={openNewMatch} disabled={teams.length < 2}><span aria-hidden="true">＋</span> Record a game</button>}
      />

      {formOpen && (
        <section className="panel match-form-panel">
          <div className="match-form-heading">
            <PanelHeading title={editing ? "Edit game" : "Record a game"} subtitle="Enter the final score and player box-score lines." />
            <button className="icon-button" aria-label="Close form" onClick={resetForm}>×</button>
          </div>
          {teams.length < 2 ? (
            <EmptyState title="Add another team" text="A game needs two teams. Create at least two teams before recording scores." />
          ) : (
            <form onSubmit={(event) => void saveMatch(event)}>
              <div className="match-meta-form">
                <label>Game / round<input required maxLength={40} value={week} onChange={(event) => setWeek(event.target.value)} placeholder="Game 1" /></label>
                <label>Date<input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
              </div>
              <div className="score-entry">
                <label className="score-team"><span>HOME TEAM</span><select value={teamAId} onChange={(event) => setTeamAId(event.target.value)}>{teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}</select><input aria-label="Home score" type="number" min="0" required value={scoreA} onChange={(event) => setScoreA(event.target.value)} /></label>
                <span className="versus">VS</span>
                <label className="score-team"><span>AWAY TEAM</span><select value={teamBId} onChange={(event) => setTeamBId(event.target.value)}>{teams.filter((team) => team.id !== teamAId).map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}</select><input aria-label="Away score" type="number" min="0" required value={scoreB} onChange={(event) => setScoreB(event.target.value)} /></label>
              </div>

              <div className="box-score-heading"><div><h3>Player box scores</h3><p>Enter stats for players who appeared. Blank lines are excluded.</p></div><span className="stat-hint">PTS · REB · AST · STL · BLK · TOV · PF</span></div>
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
                            <label key={key}><span>{label}</span><input type="number" min="0" aria-label={`${player.name} ${label}`} value={box[key]} onChange={(event) => changeStat(player, key, event.target.value)} /></label>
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
          )}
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
                <div className="match-card-top"><span className="game-round">{match.week}</span><span className="game-date">{formatDate(match.match_date)}</span><div className="match-card-actions"><button className="icon-button" aria-label={`Edit ${match.week}`} onClick={() => openEditMatch(match)}>✎</button><button className="icon-button danger" aria-label={`Delete ${match.week}`} onClick={() => void deleteMatch(match)}>×</button></div></div>
                <GameScore match={match} teamById={teamById} />
                <div className="match-card-bottom"><span className="final-pill">FINAL</span><span>{match.box_scores.length} player {match.box_scores.length === 1 ? "line" : "lines"}</span><button className="text-button" onClick={() => openEditMatch(match)}>Edit box score ↗</button></div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

export default App;
