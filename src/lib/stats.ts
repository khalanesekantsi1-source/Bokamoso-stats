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
  const mvpTotals = new Map<string, number>();
  const weights: Partial<Record<(typeof STAT_FIELDS)[number]["key"], number>> = {
    points: 1,
    rebounds: 1.2,
    assists: 1.5,
    steals: 2.5,
    blocks: 2.5,
    turnovers: -1.5,
  };
  const mvpStatKeys = ["points", "rebounds", "assists", "steals", "blocks", "turnovers"] as const;
  for (const match of matches) {
    for (const line of match.box_scores) {
      const total = totals.get(line.player_id) ?? {
        player_id: line.player_id,
        player_name: line.player_name,
        team_id: line.team_id,
        games: 0,
        pointsGames: 0,
        mvpGames: 0,
        mvpPtsPerGame: 0,
        points: 0,
        rebounds: 0,
        assists: 0,
        steals: 0,
        blocks: 0,
        turnovers: 0,
        fouls: 0,
      };
      total.games += 1;
      if (line.points !== null && Number.isFinite(line.points)) {
        total.points += line.points;
        total.pointsGames += 1;
      }
      let mvpPts = STAT_FIELDS.reduce((score, { key }) => {
        const value = line[key];
        if (value === null || !Number.isFinite(value)) return score;
        if (key !== "points") total[key] += value;
        return score + value * (weights[key] ?? 0);
      }, 0);

      const missedFg = getMissedShots(line.fg_made, line.fg_attempted);
      const missedFt = getMissedShots(line.ft_made, line.ft_attempted);
      mvpPts -= (missedFg + missedFt) * 0.5;

      const isWin =
        (match.score_a > match.score_b && line.team_id === match.team_a_id) ||
        (match.score_b > match.score_a && line.team_id === match.team_b_id);
      if (isWin) mvpPts += 5;

      const hasMvpData =
        mvpStatKeys.some((key) => line[key] !== null) ||
        (Number.isFinite(line.fg_made) && Number.isFinite(line.fg_attempted)) ||
        (Number.isFinite(line.ft_made) && Number.isFinite(line.ft_attempted));
      if (hasMvpData) {
        total.mvpGames += 1;
        mvpTotals.set(line.player_id, (mvpTotals.get(line.player_id) ?? 0) + mvpPts);
      }
      totals.set(line.player_id, total);
    }
  }
  return [...totals.values()]
    .map((total) => ({
      ...total,
      mvpPtsPerGame: Number(average(mvpTotals.get(total.player_id) ?? 0, total.mvpGames).toFixed(1)),
    }))
    .sort(
      (a, b) => b.mvpPtsPerGame - a.mvpPtsPerGame || b.points - a.points || a.player_name.localeCompare(b.player_name),
    );
}

export function calculateScoringLeaders(matches: Match[]): PlayerTotals[] {
    return calculatePlayerTotals(matches)
      .filter((player) => player.pointsGames > 0)
      .sort((a, b) => b.points - a.points || a.player_name.localeCompare(b.player_name));
}

function getMissedShots(made: number | null | undefined, attempted: number | null | undefined): number {
  if (
    typeof made !== "number" ||
    typeof attempted !== "number" ||
    !Number.isFinite(made) ||
    !Number.isFinite(attempted)
  ) return 0;
  return Math.max(0, attempted - made);
}

export function describeMvpRankChange(previous: PlayerTotals[], current: PlayerTotals[]): string {
  const previousLeader = previous[0];
  const currentLeader = current[0];
  if (previousLeader?.player_id !== currentLeader?.player_id && currentLeader) {
    return previousLeader
      ? `${previousLeader.player_name} moved down the MVP ladder. ${currentLeader.player_name} is now number one.`
      : `${currentLeader.player_name} is now number one on the MVP ladder.`;
  }

  const previousRanks = new Map(previous.map((player, index) => [player.player_id, index + 1]));
  const movedUp = current.find((player, index) => {
    const previousRank = previousRanks.get(player.player_id);
    return previousRank !== undefined && index + 1 < previousRank;
  });
  if (movedUp) {
    const rank = current.findIndex((player) => player.player_id === movedUp.player_id) + 1;
    return `${movedUp.player_name} moved up to number ${rank} on the MVP ladder.`;
  }
  return "";
}

export function sanitizeBoxScore(line: BoxScore): BoxScore {
  return {
    ...line,
    points: line.points === null ? null : Math.max(0, Number(line.points) || 0),
    rebounds: line.rebounds === null ? null : Math.max(0, Number(line.rebounds) || 0),
    assists: line.assists === null ? null : Math.max(0, Number(line.assists) || 0),
    steals: line.steals === null ? null : Math.max(0, Number(line.steals) || 0),
    blocks: line.blocks === null ? null : Math.max(0, Number(line.blocks) || 0),
    turnovers: line.turnovers === null ? null : Math.max(0, Number(line.turnovers) || 0),
    fouls: line.fouls === null ? null : Math.max(0, Number(line.fouls) || 0),
  };
}
