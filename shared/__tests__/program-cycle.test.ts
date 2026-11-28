import { describe, expect, it } from "vitest";
import {
  CYCLE_SOURCES,
  type ProgramCycle,
  cycleEndWeek,
  cycleFromRow,
  findCycleForWeek,
  findOverlappingCycles,
  formatCyclePosition,
  groupWeeksByCycle,
  resolveCyclePosition,
  summarizeCycleWeeks,
  validateCycleRange,
} from "../program-cycle";

function cycle(id: string, startWeek: number, weekCount: number, extra: Partial<ProgramCycle> = {}): ProgramCycle {
  return {
    id,
    gymId: "gym-1",
    name: `Cycle ${id}`,
    goal: null,
    startWeek,
    weekCount,
    source: "app",
    createdBy: null,
    createdAt: null,
    reviewedAt: null,
    ...extra,
  };
}

// Weeks 5-8 and 11-12, with weeks 9-10 in between that belong to nothing.
const A = cycle("a", 5, 4);
const B = cycle("b", 11, 2);
const CYCLES = [A, B];

describe("resolveCyclePosition", () => {
  const cases: Array<{
    name: string;
    week: number;
    status: string;
    cycleId: string | null;
    weekInCycle: number | null;
    weeksLeft: number | null;
    weeksSinceEnd: number | null;
    nextId: string | null;
  }> = [
    { name: "first week", week: 5, status: "active", cycleId: "a", weekInCycle: 1, weeksLeft: 3, weeksSinceEnd: null, nextId: "b" },
    { name: "middle week", week: 7, status: "active", cycleId: "a", weekInCycle: 3, weeksLeft: 1, weeksSinceEnd: null, nextId: "b" },
    { name: "final week", week: 8, status: "final_week", cycleId: "a", weekInCycle: 4, weeksLeft: 0, weeksSinceEnd: null, nextId: "b" },
    { name: "week right after the end, next cycle known", week: 9, status: "ended", cycleId: "a", weekInCycle: null, weeksLeft: null, weeksSinceEnd: 1, nextId: "b" },
    { name: "still in the gap", week: 10, status: "ended", cycleId: "a", weekInCycle: null, weeksLeft: null, weeksSinceEnd: 2, nextId: "b" },
    { name: "inside the second cycle", week: 11, status: "active", cycleId: "b", weekInCycle: 1, weeksLeft: 1, weeksSinceEnd: null, nextId: null },
    { name: "far after the last end", week: 44, status: "ended", cycleId: "b", weekInCycle: null, weeksLeft: null, weeksSinceEnd: 32, nextId: null },
    { name: "before the first cycle", week: 2, status: "upcoming", cycleId: "a", weekInCycle: null, weeksLeft: null, weeksSinceEnd: null, nextId: "a" },
  ];

  it.each(cases)("$name (week $week)", (c) => {
    const p = resolveCyclePosition(CYCLES, c.week);
    expect(p.status).toBe(c.status);
    expect(p.cycle?.id ?? null).toBe(c.cycleId);
    expect(p.weekInCycle).toBe(c.weekInCycle);
    expect(p.weeksLeft).toBe(c.weeksLeft);
    expect(p.weeksSinceEnd).toBe(c.weeksSinceEnd);
    expect(p.next?.id ?? null).toBe(c.nextId);
    expect(p.weekCount).toBe(p.cycle ? p.cycle.weekCount : null);
  });

  it("with no cycles at all there is nothing to say", () => {
    expect(resolveCyclePosition([], 3)).toEqual({
      status: "none",
      cycle: null,
      weekInCycle: null,
      weekCount: null,
      weeksLeft: null,
      weeksSinceEnd: null,
      next: null,
    });
  });

  it("a 1-week cycle is always its own final week", () => {
    const p = resolveCyclePosition([cycle("solo", 9, 1)], 9);
    expect(p).toMatchObject({ status: "final_week", weekInCycle: 1, weekCount: 1, weeksLeft: 0 });
    expect(formatCyclePosition(p)).toBe("Week 1 of 1");
  });

  it("a 12-week cycle counts through to week 12 of 12", () => {
    const long = cycle("long", 30, 12);
    expect(resolveCyclePosition([long], 30)).toMatchObject({ status: "active", weekInCycle: 1, weeksLeft: 11 });
    expect(resolveCyclePosition([long], 41)).toMatchObject({ status: "final_week", weekInCycle: 12, weeksLeft: 0 });
    expect(resolveCyclePosition([long], 42)).toMatchObject({ status: "ended", weeksSinceEnd: 1 });
  });

  it("does not depend on the order of the input", () => {
    for (const week of [2, 5, 8, 9, 11, 40]) {
      expect(resolveCyclePosition([B, A], week)).toEqual(resolveCyclePosition([A, B], week));
    }
  });

  it("ignores garbage cycles and answers 'none' for a bad week without throwing", () => {
    const garbage = [null, undefined, 7, "x", {}, { startWeek: 0, weekCount: 2 }, { startWeek: 1, weekCount: 13 }, A] as unknown as ProgramCycle[];
    expect(resolveCyclePosition(garbage, 6)).toMatchObject({ status: "active", weekInCycle: 2 });
    for (const bad of [0, -3, 2.5, Number.NaN, Infinity, null, undefined, "6"] as unknown as number[]) {
      expect(resolveCyclePosition(CYCLES, bad).status).toBe("none");
    }
    expect(resolveCyclePosition(null as unknown as ProgramCycle[], 6).status).toBe("none");
  });

  it("overlapping input resolves to the cycle with the greatest start week", () => {
    const older = cycle("older", 1, 6);
    const newer = cycle("newer", 4, 4);
    expect(resolveCyclePosition([older, newer], 5).cycle?.id).toBe("newer");
    expect(resolveCyclePosition([newer, older], 5).cycle?.id).toBe("newer");
    expect(findCycleForWeek([older, newer], 2)?.id).toBe("older");
  });
});

describe("formatCyclePosition", () => {
  it("reads 'Week 2 of 4' only while inside a cycle", () => {
    expect(formatCyclePosition(resolveCyclePosition(CYCLES, 6))).toBe("Week 2 of 4");
    expect(formatCyclePosition(resolveCyclePosition(CYCLES, 8))).toBe("Week 4 of 4");
    expect(formatCyclePosition(resolveCyclePosition(CYCLES, 9))).toBe("");
    expect(formatCyclePosition(resolveCyclePosition(CYCLES, 1))).toBe("");
    expect(formatCyclePosition(resolveCyclePosition([], 1))).toBe("");
  });
});

describe("findCycleForWeek and cycleEndWeek", () => {
  it("includes both ends of the range and nothing outside it", () => {
    expect(cycleEndWeek(A)).toBe(8);
    expect(findCycleForWeek(CYCLES, 4)).toBeNull();
    expect(findCycleForWeek(CYCLES, 5)?.id).toBe("a");
    expect(findCycleForWeek(CYCLES, 8)?.id).toBe("a");
    expect(findCycleForWeek(CYCLES, 9)).toBeNull();
    expect(findCycleForWeek(CYCLES, 0)).toBeNull();
  });
});

describe("groupWeeksByCycle", () => {
  const ids = (groups: ReturnType<typeof groupWeeksByCycle>) =>
    groups.map((g) => ({ id: g.cycle?.id ?? null, weeks: g.weeks }));

  it("splits weeks before, inside, between and after cycles", () => {
    const groups = groupWeeksByCycle([1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], CYCLES);
    expect(ids(groups)).toEqual([
      { id: null, weeks: [1, 2] },
      { id: "a", weeks: [5, 6, 7, 8] },
      { id: null, weeks: [9, 10] },
      { id: "b", weeks: [11, 12] },
      { id: null, weeks: [13, 14] },
    ]);
  });

  it("sorts and de-duplicates week numbers and drops invalid ones", () => {
    const groups = groupWeeksByCycle([12, 6, 6, 5, 0, -1, 2.5, Number.NaN], CYCLES);
    expect(ids(groups)).toEqual([
      { id: "a", weeks: [5, 6] },
      { id: "b", weeks: [12] },
    ]);
  });

  it("makes no group for a cycle that has none of the weeks", () => {
    expect(ids(groupWeeksByCycle([1, 2, 3], CYCLES))).toEqual([{ id: null, weeks: [1, 2, 3] }]);
  });

  it("keeps a cycle with gaps in the given weeks as one group", () => {
    expect(ids(groupWeeksByCycle([5, 8], CYCLES))).toEqual([{ id: "a", weeks: [5, 8] }]);
  });

  it("does not merge loose weeks across a cycle that has none of the given weeks", () => {
    expect(ids(groupWeeksByCycle([3, 10], CYCLES))).toEqual([
      { id: null, weeks: [3] },
      { id: null, weeks: [10] },
    ]);
  });

  it("with no cycles every week is one unassigned run, and no weeks gives no groups", () => {
    expect(ids(groupWeeksByCycle([3, 1, 2], []))).toEqual([{ id: null, weeks: [1, 2, 3] }]);
    expect(groupWeeksByCycle([], CYCLES)).toEqual([]);
    expect(groupWeeksByCycle(null as unknown as number[], CYCLES)).toEqual([]);
  });

  it("gives the same answer for unsorted cycles", () => {
    expect(groupWeeksByCycle([5, 9, 11], [B, A])).toEqual(groupWeeksByCycle([5, 9, 11], [A, B]));
  });
});

describe("summarizeCycleWeeks", () => {
  const four = cycle("four", 10, 4);

  it("covers every state, caps done at planned and treats a missing week as unplanned", () => {
    // Current week is 12. Week 10 fully done, 11 partly done, 12 in progress, 13 not started.
    const rows = summarizeCycleWeeks(four, {
      currentWeek: 12,
      plannedByWeek: { 10: 4, 11: 4, 12: 4, 13: 4 },
      doneByWeek: { 10: 6, 11: 2, 12: 1 },
    });
    expect(rows).toEqual([
      { week: 10, weekInCycle: 1, planned: 4, done: 4, state: "done" },
      { week: 11, weekInCycle: 2, planned: 4, done: 2, state: "partial" },
      { week: 12, weekInCycle: 3, planned: 4, done: 1, state: "current" },
      { week: 13, weekInCycle: 4, planned: 4, done: 0, state: "upcoming" },
    ]);
  });

  const table: Array<{ name: string; current: number; planned: number; done: number; state: string }> = [
    { name: "past week, all done", current: 20, planned: 3, done: 3, state: "done" },
    { name: "past week, some done", current: 20, planned: 3, done: 1, state: "partial" },
    { name: "past week, none done", current: 20, planned: 3, done: 0, state: "missed" },
    { name: "current week finished early", current: 10, planned: 3, done: 3, state: "done" },
    { name: "current week, nothing yet", current: 10, planned: 3, done: 0, state: "current" },
    { name: "future week even with stray completions", current: 1, planned: 3, done: 2, state: "upcoming" },
    { name: "nothing planned, past", current: 20, planned: 0, done: 2, state: "unplanned" },
    { name: "nothing planned, current", current: 10, planned: 0, done: 0, state: "unplanned" },
  ];
  it.each(table)("one-week cycle: $name", ({ current, planned, done, state }) => {
    const [row] = summarizeCycleWeeks(cycle("one", 10, 1), {
      currentWeek: current,
      plannedByWeek: { 10: planned },
      doneByWeek: { 10: done },
    });
    expect(row.state).toBe(state);
    expect(row.done).toBeLessThanOrEqual(row.planned);
  });

  it("returns nothing for an unusable cycle and tolerates missing or bad counts", () => {
    const input = { currentWeek: 10, plannedByWeek: {}, doneByWeek: {} };
    expect(summarizeCycleWeeks(null as unknown as ProgramCycle, input)).toEqual([]);
    expect(summarizeCycleWeeks(cycle("bad", 1, 99), input)).toEqual([]);
    const rows = summarizeCycleWeeks(four, {
      currentWeek: 10,
      plannedByWeek: { 10: Number.NaN, 11: -2, 12: "3" as unknown as number },
      doneByWeek: undefined as unknown as Record<number, number>,
    });
    expect(rows.map((r) => r.state)).toEqual(["unplanned", "unplanned", "unplanned", "unplanned"]);
  });
});

describe("cycleFromRow", () => {
  const row = {
    id: "c1",
    gym_id: "g1",
    name: "Strength Block",
    goal: "Add 10 lb to the squat",
    start_week: 41,
    week_count: 4,
    source: "chad",
    created_by: "u1",
    created_at: "2026-11-02T10:00:00Z",
    reviewed_at: null,
  };

  it("maps snake_case to camelCase", () => {
    expect(cycleFromRow(row)).toEqual({
      id: "c1",
      gymId: "g1",
      name: "Strength Block",
      goal: "Add 10 lb to the squat",
      startWeek: 41,
      weekCount: 4,
      source: "chad",
      createdBy: "u1",
      createdAt: "2026-11-02T10:00:00Z",
      reviewedAt: null,
    });
  });

  it("accepts every known source and turns missing optional fields into null", () => {
    for (const source of CYCLE_SOURCES) expect(cycleFromRow({ ...row, source })?.source).toBe(source);
    const minimal = cycleFromRow({ id: "c1", gym_id: "g1", name: "x", start_week: 1, week_count: 1, source: "app" });
    expect(minimal).toMatchObject({ goal: null, createdBy: null, createdAt: null, reviewedAt: null });
  });

  const rejects: Array<[string, unknown]> = [
    ["null", null],
    ["a string", "row"],
    ["missing id", { ...row, id: undefined }],
    ["empty id", { ...row, id: "" }],
    ["missing gym_id", { ...row, gym_id: null }],
    ["empty name", { ...row, name: "" }],
    ["blank name", { ...row, name: "   " }],
    ["non-string name", { ...row, name: 5 }],
    ["start_week 0", { ...row, start_week: 0 }],
    ["fractional start_week", { ...row, start_week: 1.5 }],
    ["string start_week", { ...row, start_week: "41" }],
    ["week_count 0", { ...row, week_count: 0 }],
    ["week_count 13", { ...row, week_count: 13 }],
    ["fractional week_count", { ...row, week_count: 2.5 }],
    ["unknown source", { ...row, source: "mcp" }],
    ["missing source", { ...row, source: undefined }],
  ];
  it.each(rejects)("rejects %s", (_name, value) => {
    expect(cycleFromRow(value)).toBeNull();
  });
});

describe("validateCycleRange", () => {
  const table: Array<[number, number, string | null]> = [
    [1, 1, null],
    [1, 12, null],
    [44, 4, null],
    [0, 4, "start_week"],
    [-1, 4, "start_week"],
    [1.5, 4, "start_week"],
    [Number.NaN, 4, "start_week"],
    [1, 0, "week_count"],
    [1, 13, "week_count"],
    [1, 2.5, "week_count"],
    [1, Number.NaN, "week_count"],
    [0, 0, "start_week"],
  ];
  it.each(table)("start %s, count %s -> %s", (start, count, expected) => {
    expect(validateCycleRange(start, count)).toBe(expected);
  });
});

describe("findOverlappingCycles", () => {
  it("treats adjacent ranges as not overlapping and a single shared week as overlapping", () => {
    // A covers 5-8.
    expect(findOverlappingCycles([A], 9, 2)).toEqual([]);
    expect(findOverlappingCycles([A], 1, 4)).toEqual([]);
    expect(findOverlappingCycles([A], 8, 3)).toEqual([A]);
    expect(findOverlappingCycles([A], 3, 3)).toEqual([A]);
  });

  it("finds every cycle a long proposal touches, in start order", () => {
    expect(findOverlappingCycles([B, A], 1, 12)).toEqual([A, B]);
    expect(findOverlappingCycles([B, A], 7, 5)).toEqual([A, B]);
    expect(findOverlappingCycles([B, A], 9, 2)).toEqual([]);
  });

  it("is empty for empty, garbage or invalid input", () => {
    expect(findOverlappingCycles([], 1, 4)).toEqual([]);
    expect(findOverlappingCycles(null as unknown as ProgramCycle[], 1, 4)).toEqual([]);
    expect(findOverlappingCycles([A, null as unknown as ProgramCycle], 5, 1)).toEqual([A]);
    expect(findOverlappingCycles([A], 0, 4)).toEqual([]);
    expect(findOverlappingCycles([A], 5, 0)).toEqual([]);
  });
});
