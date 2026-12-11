import type { Match, Player, Team } from "../types";

const storageKey = "bokamoso-hoops-analytics:v1";

export type LocalTournamentData = {
  teams: Team[];
  players: Player[];
  matches: Match[];
  brandTitle: string;
};

const emptyData: LocalTournamentData = {
  teams: [],
  players: [],
  matches: [],
  brandTitle: "BOKAMOSO HoopsAnalytics",
};

function isLocalTournamentData(value: unknown): value is LocalTournamentData {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  return (
    Array.isArray(data.teams) &&
    Array.isArray(data.players) &&
    Array.isArray(data.matches) &&
    typeof data.brandTitle === "string"
  );
}

export function readLocalData(): LocalTournamentData {
  const saved = window.localStorage.getItem(storageKey);
  if (!saved) return { ...emptyData };
  let parsed: unknown;
  try {
    parsed = JSON.parse(saved);
  } catch {
    throw new Error("Saved tournament data could not be read. Clear this site's saved data and try again.");
  }
  if (!isLocalTournamentData(parsed)) {
    throw new Error("Saved local tournament data is invalid. Clear this site's saved data to continue.");
  }
  return parsed;
}

export function updateLocalData(
  update: (data: LocalTournamentData) => LocalTournamentData,
): void {
  const current = readLocalData();
  window.localStorage.setItem(storageKey, JSON.stringify(update(current)));
}
