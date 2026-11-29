import { describe, expect, it } from "vitest";
import { WeekProgramSchema } from "../tools/actions.js";
import { WEEK_PROGRAM_CASES } from "../../../shared/__tests__/week-program-cases.js";

// The web app validates a generated week with its own zod 4 schema (src/lib/programSchema.js).
// Both run these cases; if this file and src/lib/programSchema.test.js disagree on one, the two
// validators have drifted.
describe("WeekProgramSchema agrees with the shared week-program cases", () => {
  it("has enough cases to mean something", () => {
    expect(WEEK_PROGRAM_CASES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(WEEK_PROGRAM_CASES.map((c) => c.name)).size).toBe(WEEK_PROGRAM_CASES.length);
    expect(WEEK_PROGRAM_CASES.some((c) => c.valid)).toBe(true);
    expect(WEEK_PROGRAM_CASES.some((c) => !c.valid)).toBe(true);
  });

  it.each(WEEK_PROGRAM_CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(WeekProgramSchema.safeParse(c.week).success).toBe(c.valid);
  });
});
