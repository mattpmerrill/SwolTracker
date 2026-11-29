// Reading and presenting program cycles for the MCP tools and the context bundle.
// The cycle rules (position, overlap, range limits) are owned by shared/program-cycle.ts;
// this file only adds the database read and the wire shapes, so every tool that mentions a
// cycle reads the table and names the fields the same way.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cycleEndWeek,
  cycleFromRow,
  formatCyclePosition,
  type CyclePosition,
  type ProgramCycle,
} from "../../shared/program-cycle.js";

/** Exactly what cycleFromRow needs; the bundle has a token budget, so nothing more is read. */
export const CYCLE_COLUMNS = "id, gym_id, name, goal, start_week, week_count, source";

/** Throws on a failed read, so a writer never plans against a list it could not see. */
export async function readGymCycles(
  supabase: SupabaseClient,
  gymId: string,
  columns: string = CYCLE_COLUMNS,
): Promise<ProgramCycle[]> {
  const { data, error } = await supabase
    .from("program_cycles")
    .select(columns)
    .eq("gym_id", gymId);
  if (error) throw error;
  // Sorted here, not by the database, so callers get the same order from any client.
  return ((data as unknown[] | null) ?? [])
    .map(cycleFromRow)
    .filter((cycle): cycle is ProgramCycle => cycle !== null)
    .sort((a, b) => a.startWeek - b.startWeek);
}

/** " (42P01)" for a log line. A provider message can carry SQL, so only the code is kept. */
export function errorCodeSuffix(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? ` (${code})` : "";
}

/**
 * Cycles are an extra on top of the program: a missing table (an environment where migration
 * 045 is not applied yet) or a failed read must not take the bundle or the overview down.
 */
export async function readGymCyclesOrEmpty(
  supabase: SupabaseClient,
  gymId: string,
  columns: string = CYCLE_COLUMNS,
): Promise<ProgramCycle[]> {
  try {
    return await readGymCycles(supabase, gymId, columns);
  } catch (error) {
    console.warn(`program_cycles read failed${errorCodeSuffix(error)}`);
    return [];
  }
}

/** A cycle as tools return it. `week_count` and `end_week` are both given so nobody does the sum. */
export function presentCycle(cycle: ProgramCycle) {
  return {
    id: cycle.id,
    name: cycle.name,
    goal: cycle.goal,
    start_week: cycle.startWeek,
    end_week: cycleEndWeek(cycle),
    week_count: cycle.weekCount,
    source: cycle.source,
  };
}

/**
 * The cycle the current week is in, or null; status is only ever active or final_week here.
 * No id: the bundle has no use for one, and the overview adds it.
 */
export function presentCurrentCycle(position: CyclePosition) {
  if (
    (position.status !== "active" && position.status !== "final_week") ||
    !position.cycle ||
    position.weekInCycle === null ||
    position.weekCount === null ||
    position.weeksLeft === null
  ) {
    return null;
  }
  return {
    name: position.cycle.name,
    goal: position.cycle.goal,
    week_in_cycle: position.weekInCycle,
    week_count: position.weekCount,
    weeks_left: position.weeksLeft,
    status: position.status,
  };
}

/** The program that finished before the current week, when the current week is in none. */
export function presentLastCycle(position: CyclePosition) {
  if (position.status !== "ended" || !position.cycle || position.weeksSinceEnd === null) return null;
  return {
    name: position.cycle.name,
    week_count: position.cycle.weekCount,
    weeks_since_end: position.weeksSinceEnd,
  };
}

/** "Week 2 of 4" from the wire shape, through the shared formatter. */
export function positionLabel(cycle: {
  status: "active" | "final_week";
  week_in_cycle: number;
  week_count: number;
}): string {
  return formatCyclePosition({
    status: cycle.status,
    cycle: null,
    weekInCycle: cycle.week_in_cycle,
    weekCount: cycle.week_count,
    weeksLeft: null,
    weeksSinceEnd: null,
    next: null,
  });
}

/** Names come from users and agents and land in prompts, so keep them to one plain line. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").replace(/"/g, "'").trim();
}

/** "last week" / "3 weeks ago" for a count of weeks since a program ended (1 or more). */
export function weeksAgo(weeks: number): string {
  return weeks === 1 ? "last week" : `${weeks} weeks ago`;
}
