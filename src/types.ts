export type Team = {
  id: string;
  name: string;
  logo: string;
  sort_order: number;
  version?: number;
  created_at: string;
};

export type Player = {
  id: string;
  team_id: string;
  name: string;
  jersey: number;
  position: string;
  photo: string;
  privacy_name_hidden?: boolean;
  privacy_photo_hidden?: boolean;
  version?: number;
  created_at: string;
};

export const STAT_FIELDS = [
  { key: "points", label: "PTS" },
  { key: "rebounds", label: "REB" },
  { key: "assists", label: "AST" },
  { key: "steals", label: "STL" },
  { key: "blocks", label: "BLK" },
  { key: "turnovers", label: "TOV" },
  { key: "fouls", label: "PF" },
] as const;

export type StatKey = (typeof STAT_FIELDS)[number]["key"];

export type StatValue = number | null;

export type BoxScore = {
  player_id: string;
  player_name: string;
  team_id: string;
  fg_made?: StatValue;
  fg_attempted?: StatValue;
  three_made?: number;
  three_attempted?: number;
  ft_made?: StatValue;
  ft_attempted?: StatValue;
} & Record<StatKey, StatValue>;

export type Match = {
  id: string;
  week: string;
  match_date: string;
  team_a_id: string | null;
  opponent_a_name?: string | null;
  score_a: number;
  team_b_id: string | null;
  opponent_b_name?: string | null;
  score_b: number;
  box_scores: BoxScore[];
  is_forfeit?: boolean;
  version?: number;
  created_at: string;
};

export type Standing = {
  team: Team;
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
};

export type PlayerTotals = {
  player_id: string;
  player_name: string;
  team_id: string;
  games: number;
  pointsGames: number;
  mvpGames: number;
  mvpPtsPerGame: number;
} & Record<StatKey, number>;
