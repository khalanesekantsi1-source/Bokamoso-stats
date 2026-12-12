import { describe, expect, it } from "vitest";
import { matchSchema } from "./forms";

const validMatch = {
  week: "Game 1",
  match_date: "2024-02-29",
  team_a_id: "team-a",
  opponent_a_name: null,
  team_b_id: "team-b",
  opponent_b_name: null,
  score_a: 72,
  score_b: 68,
};

describe("matchSchema", () => {
  it("accepts a real leap-day date", () => {
    expect(matchSchema.safeParse(validMatch).success).toBe(true);
    expect(matchSchema.parse(validMatch).is_forfeit).toBe(false);
  });

  it.each(["2026-02-29", "2026-13-01", "2026-04-31", "2026-1-01"])(
    "rejects invalid calendar date %s",
    (match_date) => {
      expect(matchSchema.safeParse({ ...validMatch, match_date }).success).toBe(false);
    },
  );
});
