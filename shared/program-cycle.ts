/**
 * One owner for program cycles: a named, contiguous range of program weeks in one gym
 * ("Strength Block", weeks 41-44). The database counts program weeks up forever from the
 * start date, so a bare week number can say "Week 44" but never "Week 2 of 4"; this module
 * is the only place that turns week numbers plus cycles into that answer.
 *
 * Week numbers only, no dates: calendar labels belong to week-math. Everything here is pure
 * and total. Cycles come from rows, agents and old data, so every function tolerates an empty
 * list, unsorted input and garbage (unusable cycles are ignored, a bad week gives "none").
 *
 * Overlap cannot exist in the database (exclusion constraint), but if overlapping cycles are
 * ever passed in, results stay deterministic: the cycle with the greatest startWeek wins
 * (ties: greatest id), because a newer cycle supersedes the part of an older one it covers.
 */

export const CYCLE_MIN_WEEKS = 1;
export const CYCLE_MAX_WEEKS = 12;
export const CYCLE_SOURCES = ["app", "chad", "agent", "backfill"] as const;
export type CycleSource = (typeof CYCLE_SOURCES)[number];

export interface ProgramCycle {
  id: string;
  gymId: string;
  name: string;
  goal: string | null;
  startWeek: number;
  weekCount: number;
  source: CycleSource;
  createdBy: string | null;
  createdAt: string | null;
  reviewedAt: string | null;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** Mirrors the table's CHECK constraints (start_week >= 1, week_count 1 to 12). */
export function validateCycleRange(
  startWeek: number,
  weekCount: number,
): "start_week" | "week_count" | null {
  if (!isPositiveInteger(startWeek)) return "start_week";
  if (
    !Number.isInteger(weekCount) ||
    weekCount < CYCLE_MIN_WEEKS ||
    weekCount > CYCLE_MAX_WEEKS
  ) {
    return "week_count";
  }
  return null;
}

/** Database row (snake_case) -> ProgramCycle, or null when the row is unusable. */
export function cycleFromRow(row: unknown): ProgramCycle | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (!isNonEmptyString(r.id) || !isNonEmptyString(r.gym_id)) return null;
  if (typeof r.name !== "string" || r.name.trim().length === 0) return null;
  if (typeof r.start_week !== "number" || typeof r.week_count !== "number") return null;
  if (validateCycleRange(r.start_week, r.week_count) !== null) return null;
  // An unknown source is a sign the row came from a newer schema; passing it off as a
  // known one would let callers branch on a value nobody validated.
  if (!(CYCLE_SOURCES as readonly unknown[]).includes(r.source)) return null;
  const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
  return {
    id: r.id,
    gymId: r.gym_id,
    name: r.name,
    goal: text(r.goal),
    startWeek: r.start_week,
    weekCount: r.week_count,
    source: r.source as CycleSource,
    createdBy: text(r.created_by),
    createdAt: text(r.created_at),
    reviewedAt: text(r.reviewed_at),
  };
}

/** Last program week the cycle covers (startWeek + weekCount - 1). */
export function cycleEndWeek(cycle: Pick<ProgramCycle, "startWeek" | "weekCount">): number {
  return cycle.startWeek + cycle.weekCount - 1;
}

/** Drops anything that is not an object with a valid range, without throwing. */
function usableCycles(cycles: readonly ProgramCycle[]): ProgramCycle[] {
  if (!Array.isArray(cycles)) return [];
  return cycles.filter(
    (c): c is ProgramCycle =>
      typeof c === "object" &&
      c !== null &&
      typeof c.startWeek === "number" &&
      typeof c.weekCount === "number" &&
      validateCycleRange(c.startWeek, c.weekCount) === null,
  );
}

function compareByStart(a: ProgramCycle, b: ProgramCycle): number {
  if (a.startWeek !== b.startWeek) return a.startWeek - b.startWeek;
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
}

/** The cycle whose range contains `week`, or null. */
export function findCycleForWeek(
  cycles: readonly ProgramCycle[],
  week: number,
): ProgramCycle | null {
  if (!isPositiveInteger(week)) return null;
  let found: ProgramCycle | null = null;
  for (const cycle of usableCycles(cycles)) {
    if (week < cycle.startWeek || week > cycleEndWeek(cycle)) continue;
    if (found === null || compareByStart(cycle, found) > 0) found = cycle;
  }
  return found;
}

export type CycleStatus = "active" | "final_week" | "ended" | "upcoming" | "none";

export interface CyclePosition {
  status: CycleStatus;
  /** active / final_week: the cycle containing the week. ended: the most recent cycle that ended before it. upcoming: the next cycle. none: null. */
  cycle: ProgramCycle | null;
  /** 1-based week inside the cycle; null unless active / final_week. */
  weekInCycle: number | null;
  /** Length of `cycle`; null when cycle is null. */
  weekCount: number | null;
  /** Weeks after this one that the cycle still has; 0 in the final week; null unless active / final_week. */
  weeksLeft: number | null;
  /** ended only: how many weeks ago the cycle ended (1 = the week right after its last week). */
  weeksSinceEnd: number | null;
  /** The first cycle that starts after `week`, if any (for every status). */
  next: ProgramCycle | null;
}

const NO_POSITION: CyclePosition = {
  status: "none",
  cycle: null,
  weekInCycle: null,
  weekCount: null,
  weeksLeft: null,
  weeksSinceEnd: null,
  next: null,
};

export function resolveCyclePosition(
  cycles: readonly ProgramCycle[],
  week: number,
): CyclePosition {
  if (!isPositiveInteger(week)) return { ...NO_POSITION };
  const usable = usableCycles(cycles);

  let next: ProgramCycle | null = null;
  let lastEnded: ProgramCycle | null = null;
  for (const cycle of usable) {
    if (cycle.startWeek > week && (next === null || compareByStart(cycle, next) < 0)) {
      next = cycle;
    }
    const end = cycleEndWeek(cycle);
    if (end < week) {
      if (
        lastEnded === null ||
        end > cycleEndWeek(lastEnded) ||
        (end === cycleEndWeek(lastEnded) && compareByStart(cycle, lastEnded) > 0)
      ) {
        lastEnded = cycle;
      }
    }
  }

  const current = findCycleForWeek(usable, week);
  if (current) {
    const left = cycleEndWeek(current) - week;
    return {
      status: left === 0 ? "final_week" : "active",
      cycle: current,
      weekInCycle: week - current.startWeek + 1,
      weekCount: current.weekCount,
      weeksLeft: left,
      weeksSinceEnd: null,
      next,
    };
  }
  if (lastEnded) {
    return {
      status: "ended",
      cycle: lastEnded,
      weekInCycle: null,
      weekCount: lastEnded.weekCount,
      weeksLeft: null,
      weeksSinceEnd: week - cycleEndWeek(lastEnded),
      next,
    };
  }
  if (next) {
    return {
      status: "upcoming",
      cycle: next,
      weekInCycle: null,
      weekCount: next.weekCount,
      weeksLeft: null,
      weeksSinceEnd: null,
      next,
    };
  }
  return { ...NO_POSITION };
}

/** 'Week 2 of 4' for active / final_week; '' otherwise. */
export function formatCyclePosition(position: CyclePosition): string {
  if (
    (position.status === "active" || position.status === "final_week") &&
    position.weekInCycle !== null &&
    position.weekCount !== null
  ) {
    return `Week ${position.weekInCycle} of ${position.weekCount}`;
  }
  return "";
}

export interface CycleWeekGroup {
  /** null = weeks that belong to no cycle. */
  cycle: ProgramCycle | null;
  /** Ascending program week numbers in this group. */
  weeks: number[];
}

/**
 * Splits week numbers into consecutive groups for a program overview: one group per cycle that has
 * at least one of the weeks, and one group per run of weeks between cycles that belong to none.
 * Groups are ordered by their first week, ascending.
 */
export function groupWeeksByCycle(
  weekNumbers: readonly number[],
  cycles: readonly ProgramCycle[],
): CycleWeekGroup[] {
  if (!Array.isArray(weekNumbers)) return [];
  const usable = usableCycles(cycles);
  const weeks = [...new Set(weekNumbers.filter(isPositiveInteger))].sort((a, b) => a - b);

  const groups = new Map<ProgramCycle | number, CycleWeekGroup>();
  for (const week of weeks) {
    const cycle = findCycleForWeek(usable, week);
    // Unassigned weeks are keyed by how many cycles lie wholly before them: two such weeks share
    // a run only if no cycle sits between them, even when that cycle has none of the given weeks.
    const key = cycle ?? usable.filter((c) => cycleEndWeek(c) < week).length;
    const group = groups.get(key);
    if (group) group.weeks.push(week);
    else groups.set(key, { cycle, weeks: [week] });
  }
  return [...groups.values()];
}

export type CycleWeekState = "done" | "partial" | "missed" | "current" | "upcoming" | "unplanned";

export interface CycleWeekProgress {
  week: number; // program week number
  weekInCycle: number; // 1-based
  planned: number; // training days planned that week
  done: number; // training days completed that week (capped at planned)
  state: CycleWeekState;
}

function countFor(byWeek: Readonly<Record<number, number>> | null | undefined, week: number): number {
  const value = byWeek?.[week];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * One entry per week of the cycle, for the segmented progress strip.
 * plannedByWeek / doneByWeek map a program week number to a count of training days; a missing week counts as 0.
 * State: 'unplanned' when planned is 0; otherwise for weeks before currentWeek: 'done' when done >= planned,
 * 'partial' when 0 < done < planned, 'missed' when done is 0; for currentWeek: 'done' when done >= planned,
 * else 'current'; for weeks after currentWeek: 'upcoming'.
 */
export function summarizeCycleWeeks(
  cycle: ProgramCycle,
  input: {
    currentWeek: number;
    plannedByWeek: Readonly<Record<number, number>>;
    doneByWeek: Readonly<Record<number, number>>;
  },
): CycleWeekProgress[] {
  if (usableCycles([cycle]).length === 0) return [];
  const { currentWeek, plannedByWeek, doneByWeek } = input ?? ({} as typeof input);

  const progress: CycleWeekProgress[] = [];
  for (let i = 0; i < cycle.weekCount; i += 1) {
    const week = cycle.startWeek + i;
    const planned = countFor(plannedByWeek, week);
    // Extra completions (a bonus session) must not push a strip past 100%.
    const done = Math.min(countFor(doneByWeek, week), planned);

    let state: CycleWeekState;
    if (planned === 0) state = "unplanned";
    else if (week === currentWeek) state = done >= planned ? "done" : "current";
    else if (week > currentWeek || !Number.isFinite(currentWeek)) state = "upcoming";
    else if (done >= planned) state = "done";
    else state = done > 0 ? "partial" : "missed";

    progress.push({ week, weekInCycle: i + 1, planned, done, state });
  }
  return progress;
}

/** Cycles that share at least one week with [startWeek, startWeek + weekCount - 1]. */
export function findOverlappingCycles(
  cycles: readonly ProgramCycle[],
  startWeek: number,
  weekCount: number,
): ProgramCycle[] {
  // Deliberately not validateCycleRange: a caller asking about a 13-week proposal should still
  // learn what it would collide with, and the range check reports the length problem separately.
  if (!isPositiveInteger(startWeek) || !isPositiveInteger(weekCount)) return [];
  const end = startWeek + weekCount - 1;
  return usableCycles(cycles)
    .filter((c) => c.startWeek <= end && cycleEndWeek(c) >= startWeek)
    .sort(compareByStart);
}
