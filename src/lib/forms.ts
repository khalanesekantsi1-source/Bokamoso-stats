import { z } from "zod";

const safeUrlSchema = z.string().trim().max(500).refine((value) => {
  if (value === "") return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}, "Use a valid http(s) image URL");

export const teamSchema = z.object({
  name: z.string().trim().min(1, "Team name is required").max(60),
  logo: safeUrlSchema,
});

export const playerSchema = z.object({
  team_id: z.string().min(1, "Choose a team"),
  name: z.string().trim().min(1, "Player name is required").max(80),
  jersey: z.number().int().min(0).max(99),
  position: z.enum(["G", "F", "C", "G/F", "F/C"]),
  photo: safeUrlSchema,
});

export const matchSchema = z.object({
  week: z.string().trim().min(1).max(40),
  match_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  team_a_id: z.string().nullable(),
  opponent_a_name: z.string().trim().max(80).nullable(),
  team_b_id: z.string().nullable(),
  opponent_b_name: z.string().trim().max(80).nullable(),
  score_a: z.number().int().min(0).max(500),
  score_b: z.number().int().min(0).max(500),
}).refine(
  (value) => Boolean(value.team_a_id || value.opponent_a_name),
  "Enter a name for the home opponent",
).refine(
  (value) => Boolean(value.team_b_id || value.opponent_b_name),
  "Enter a name for the away opponent",
).refine(
  (value) => !value.team_a_id || value.team_a_id !== value.team_b_id,
  "Choose two different tournament teams",
);
