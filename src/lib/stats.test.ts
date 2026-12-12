import { describe, expect, it } from "vitest";
import { average, calculatePlayerTotals, calculateScoringLeaders, calculateStandings, describeMvpRankChange, safePercent } from "./stats";
import type { Match, PlayerTotals, Team } from "../types";

const teams: Team[] = [
  { id: "a", name: "Alpha", logo: "", sort_order: 1, created_at: "" },
  { id: "b", name: "Beta", logo: "", sort_order: 2, created_at: "" },
];

describe("safePercent", () => {
  it("returns 0 for no attempts and clamps no impossible result", () => {
    expect(safePercent(0, 0)).toBe(0);
    expect(safePercent(3, 4)).toBe(75);
  });
});

describe("average", () => {
  it("handles division by zero and normal averages", () => {
    expect(average(20, 0)).toBe(0);
    expect(average(21, 3)).toBe(7);
  });
});

describe("calculateStandings", () => {
  it("calculates wins, losses and point differential", () => {
    const matches: Match[] = [{
      id: "m1", week: "1", match_date: "2026-01-01",
      team_a_id: "a", score_a: 75, team_b_id: "b", score_b: 60, box_scores: [],
      created_at: "",
    }];
    const standings = calculateStandings(teams, matches);
    expect(standings[0]).toMatchObject({ team: teams[0], played: 1, wins: 1, losses: 0, pointsFor: 75, pointsAgainst: 60 });
    expect(standings[1]).toMatchObject({ played: 1, wins: 0, losses: 1, pointsFor: 60, pointsAgainst: 75 });
  });

  it("handles ties without a winner", () => {
    const matches: Match[] = [{
      id: "m1", week: "1", match_date: "2026-01-01",
      team_a_id: "a", score_a: 70, team_b_id: "b", score_b: 70, box_scores: [],
      created_at: "",
    }];
    const standings = calculateStandings(teams, matches);
    expect(standings.map((row) => [row.wins, row.losses])).toEqual([[0, 0], [0, 0]]);
  });

  it("counts a tournament team's result against an external opponent", () => {
    const matches: Match[] = [{
      id: "m1", week: "International friendly", match_date: "2026-01-01",
      team_a_id: "a", opponent_a_name: "Alpha",
      score_a: 82, team_b_id: null, opponent_b_name: "South Africa U18",
      score_b: 74, box_scores: [], created_at: "",
    }];
    expect(calculateStandings(teams, matches)[0]).toMatchObject({
      team: teams[0], played: 1, wins: 1, losses: 0, pointsFor: 82, pointsAgainst: 74,
    });
    expect(calculateStandings(teams, matches)[1]).toMatchObject({
      team: teams[1], played: 0, wins: 0, losses: 0,
    });
  });
});

describe("calculatePlayerTotals", () => {
  it("totals and ranks player stats", () => {
    const matches: Match[] = [{
      id: "m1", week: "1", match_date: "2026-01-01",
      team_a_id: "a", score_a: 75, team_b_id: "b", score_b: 60,
      box_scores: [{
        player_id: "p1", player_name: "A Player", team_id: "a",
        points: 20, rebounds: 5, assists: 4, steals: 2, blocks: 1, turnovers: 3, fouls: 2,
      }],
      created_at: "",
    }];
    expect(calculatePlayerTotals(matches)[0]).toMatchObject({ player_id: "p1", games: 1, points: 20, assists: 4 });
  });

  it("aggregates season scoring across game entries for the same player", () => {
    const matches: Match[] = [
      {
        id: "m1", week: "1", match_date: "2026-01-01",
        team_a_id: "a", score_a: 75, team_b_id: "b", score_b: 60,
        box_scores: [{
          player_id: "p1", player_name: "A Player", team_id: "a",
          points: 18, rebounds: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, fouls: 0,
        }],
        created_at: "",
      },
      {
        id: "m2", week: "2", match_date: "2026-01-02",
        team_a_id: "a", score_a: 75, team_b_id: "b", score_b: 60,
        box_scores: [
          {
            player_id: "p1", player_name: "A Player", team_id: "a",
            points: 20, rebounds: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, fouls: 0,
          },
          {
            player_id: "p2", player_name: "Another Player", team_id: "b",
            points: 30, rebounds: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, fouls: 0,
          },
        ],
        created_at: "",
      },
    ];

    expect(calculateScoringLeaders(matches).map(({ player_id, points, games }) => [player_id, points, games]))
      .toEqual([["p1", 38, 2], ["p2", 30, 1]]);
  });

  it("ranks overall per-game MVP PTS above points-only scoring", () => {
    const matches: Match[] = [{
      id: "m1", week: "1", match_date: "2026-01-01",
      team_a_id: "a", score_a: 75, team_b_id: "b", score_b: 60,
      box_scores: [
        {
          player_id: "scorer", player_name: "High Scorer", team_id: "a",
          points: 30, rebounds: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, fouls: 0,
        },
        {
          player_id: "all-around", player_name: "All-Around Player", team_id: "a",
          points: 20, rebounds: 8, assists: 8, steals: 3, blocks: 2, turnovers: 1, fouls: 1,
        },
      ],
      created_at: "",
    }];

    expect(calculatePlayerTotals(matches).map((player) => player.player_id))
      .toEqual(["all-around", "scorer"]);
  });

  it("applies missed-shot penalties and a win bonus, then rounds MVP PTS per game", () => {
    const matches: Match[] = [{
      id: "m1", week: "1", match_date: "2026-01-01",
      team_a_id: "a", score_a: 75, team_b_id: "b", score_b: 60,
      box_scores: [
        {
          player_id: "winner", player_name: "Winner", team_id: "a",
          points: 10, rebounds: 2, assists: 2, steals: 1, blocks: 1, turnovers: 2, fouls: 0,
          fg_made: 5, fg_attempted: 7, ft_made: 1, ft_attempted: 3,
        },
        {
          player_id: "loser", player_name: "Loser", team_id: "b",
          points: 10, rebounds: 2, assists: 2, steals: 1, blocks: 1, turnovers: 2, fouls: 0,
          fg_made: 5, fg_attempted: 7, ft_made: 1, ft_attempted: 3,
        },
      ],
      created_at: "",
    }];

    const totals = calculatePlayerTotals(matches);
    expect(totals.map(({ player_id, mvpPtsPerGame }) => [player_id, mvpPtsPerGame]))
      .toEqual([["winner", 20.4], ["loser", 15.4]]);
  });

  it("rounds averaged MVP PTS to one decimal before ranking", () => {
    const matches: Match[] = [1, 0, 0].map((points, index) => ({
      id: `m${index}`,
      week: "1",
      match_date: "2026-01-01",
      team_a_id: "a",
      score_a: 60,
      team_b_id: "b",
      score_b: 60,
      box_scores: [{
        player_id: "p1",
        player_name: "Player",
        team_id: "a",
        points,
        rebounds: 0,
        assists: 0,
        steals: 0,
        blocks: 0,
        turnovers: 0,
        fouls: 0,
      }],
      created_at: "",
    }));

    expect(calculatePlayerTotals(matches)[0].mvpPtsPerGame).toBe(0.3);
  });

  it("rounds season MVP PTS per game before ranking and excludes all-NA games", () => {
    const matches: Match[] = [{
      id: "m1", week: "1", match_date: "2026-01-01",
      team_a_id: "a", score_a: 75, team_b_id: "b", score_b: 60,
      box_scores: [
        {
          player_id: "partial", player_name: "Partial Stats", team_id: "a",
          points: 12, rebounds: null, assists: 3, steals: null, blocks: null, turnovers: null, fouls: null,
        },
        {
          player_id: "unknown", player_name: "Unknown Stats", team_id: "a",
          points: null, rebounds: null, assists: null, steals: null, blocks: null, turnovers: null, fouls: null,
        },
      ],
      created_at: "",
    }];

    const totals = calculatePlayerTotals(matches);
    expect(totals.find((player) => player.player_id === "partial"))
      .toMatchObject({ points: 12, rebounds: 0, mvpGames: 1, mvpPtsPerGame: 21.5 });
    expect(totals.find((player) => player.player_id === "unknown"))
      .toMatchObject({ pointsGames: 0, mvpGames: 0, mvpPtsPerGame: 0 });
  });
});

describe("describeMvpRankChange", () => {
  const player = (player_id: string, player_name: string): PlayerTotals => ({
    player_id,
    player_name,
    team_id: "a",
    games: 1,
    pointsGames: 1,
    mvpGames: 1,
    mvpPtsPerGame: 1,
    points: 1,
    rebounds: 0,
    assists: 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
    fouls: 0,
  });

  it("announces a new leader and the previous leader moving down", () => {
    expect(describeMvpRankChange(
      [player("p1", "PULUMO"), player("p2", "TJAMTJAM")],
      [player("p2", "TJAMTJAM"), player("p1", "PULUMO")],
    )).toBe("PULUMO moved down the MVP ladder. TJAMTJAM is now number one.");
  });

  it("announces upward movement below the top spot and ignores unchanged ranks", () => {
    const before = [player("p1", "First"), player("p2", "Second"), player("p3", "Third")];
    expect(describeMvpRankChange(before, [before[0], before[2], before[1]]))
      .toBe("Third moved up to number 2 on the MVP ladder.");
    expect(describeMvpRankChange(before, before)).toBe("");
  });
});
