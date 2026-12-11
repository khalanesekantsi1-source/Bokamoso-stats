import { STAT_FIELDS, type BoxScore, type Match, type PlayerTotals, type Standing, type Team } from "../types";

export function safePercent(made: number, attempted: number): number {
  if (!Number.isFinite(made) || !Number.isFinite(attempted) || attempted <= 0) return 0;
  return (made / attempted) * 100;
}

export function average(total: number, games: number): number {
  if (!Number.isFinite(total) || !Number.isFinite(games) || games <= 0) return 0;
  return total / games;
}

export function calculateStandings(teams: Team[], matches: Match[]): Standing[] {
  const rows = new Map<string, Standing>(
    teams.map((team) => [
      team.id,
      { team, played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 },
    ]),
  );

  for (const match of matches) {
    const home = match.team_a_id ? rows.get(match.team_a_id) : undefined;
    const away = match.team_b_id ? rows.get(match.team_b_id) : undefined;
    if (home) {
      home.played += 1;
      home.pointsFor += match.score_a;
      home.pointsAgainst += match.score_b;
    }
    if (away) {
      away.played += 1;
      away.pointsFor += match.score_b;
      away.pointsAgainst += match.score_a;
    }

    if (match.score_a > match.score_b) {
      if (home) home.wins += 1;
      if (away) away.losses += 1;
    } else if (match.score_b > match.score_a) {
      if (away) away.wins += 1;
      if (home) home.losses += 1;
    }
  }

  return [...rows.values()].sort(
    (a, b) =>
      b.wins - a.wins ||
      (b.pointsFor - b.pointsAgainst) - (a.pointsFor - a.pointsAgainst) ||
      b.pointsFor - a.pointsFor ||
      a.team.name.localeCompare(b.team.name),
  );
}

export function calculatePlayerTotals(matches: Match[]): PlayerTotals[] {
  const totals = new Map<string, PlayerTotals>();
  for (const match of matches) {
    for (const line of match.box_scores) {
      const total = totals.get(line.player_id) ?? {
        player_id: line.player_id,
        player_name: line.player_name,
        team_id: line.team_id,
        games: 0,
        impactPerGame: 0,
        points: 0,
        rebounds: 0,
        assists: 0,
        steals: 0,
        blocks: 0,
        turnovers: 0,
        fouls: 0,
      };
      total.games += 1;
      for (const { key } of STAT_FIELDS) total[key] += Number(line[key]) || 0;
      totals.set(line.player_id, total);
    }
  }
  return [...totals.values()]
    .map((total) => ({
      ...total,
      impactPerGame: average(
        total.points +
          total.rebounds * 1.2 +
          total.assists * 1.5 +
          total.steals * 2 +
          total.blocks * 2 -
          total.turnovers * 1.5 -
          total.fouls * 0.5,
        total.games,
      ),
    }))
    .sort(
      (a, b) => b.impactPerGame - a.impactPerGame || b.points - a.points || a.player_name.localeCompare(b.player_name),
  );
}

export function sanitizeBoxScore(line: BoxScore): BoxScore {
  return {
    ...line,
    points: Math.max(0, Number(line.points) || 0),
    rebounds: Math.max(0, Number(line.rebounds) || 0),
    assists: Math.max(0, Number(line.assists) || 0),
    steals: Math.max(0, Number(line.steals) || 0),
    blocks: Math.max(0, Number(line.blocks) || 0),
    turnovers: Math.max(0, Number(line.turnovers) || 0),
    fouls: Math.max(0, Number(line.fouls) || 0),
  };
}
