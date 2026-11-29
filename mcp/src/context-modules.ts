// Context modules for buildContextBundleFromModules.
// Each module knows how to load its slice of SwolTracker state and
// summarize it in a few sentences. The SDK's bundle builder handles
// priority ordering and token-budget trimming.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ContextModule } from "@bot-native/sdk";
import { parseCalendarDate, formatWeekRange } from "./week-calc.js";
import { resolveUserClock, weekWindowFor } from "./user-clock.js";
import type { UserClock } from "./user-clock.js";
import { classifySet, consecutiveOutcomeStreak, sessionOutcome } from "../../shared/set-outcome.js";
import type { LoggedSetOutcome } from "../../shared/set-outcome.js";
import { resolveCyclePosition } from "../../shared/program-cycle.js";
import {
  oneLine,
  positionLabel,
  presentCurrentCycle,
  presentLastCycle,
  readGymCyclesOrEmpty,
  weeksAgo,
} from "./program-cycles.js";
import type { CurrentMax, ProgramDay, WorkoutProgramRow } from "./types.js";

export interface ContextDeps {
  supabase: SupabaseClient;
  userId: string;
}

// ── Shared helpers ─────────────────────────────────────────

type PrimaryGym = { id: string; name: string | null } | null;

interface BuildLookups {
  clock?: Promise<UserClock>;
  gym?: Promise<PrimaryGym>;
}

// The SDK loads every module in parallel with the same `deps` object, and
// several modules need the user's clock and primary gym. Keying the lookups
// on that object makes the first module start each read and the rest await
// the same in-flight promise (the promise is cached, not the value, so
// parallel callers cannot race past an empty cache).
//
// The cache is deliberately scoped to one deps object, which callers build
// fresh for every bundle. It must never be module-level or keyed by user id:
// serverless instances outlive requests, so a longer-lived clock would show
// yesterday's date after midnight, and a cache that spans requests is one
// bug away from serving one user's gym or profile to another. A WeakMap lets
// the entry go away with the request.
const buildLookups = new WeakMap<ContextDeps, BuildLookups>();

function lookupsFor(deps: ContextDeps): BuildLookups {
  let lookups = buildLookups.get(deps);
  if (!lookups) {
    lookups = {};
    buildLookups.set(deps, lookups);
  }
  return lookups;
}

// A rejected lookup stays cached for the build on purpose: every module that
// needs it fails with the same error, as each did when it ran its own read,
// and the SDK's Promise.all fails the bundle either way.
function resolveClock(deps: ContextDeps): Promise<UserClock> {
  const lookups = lookupsFor(deps);
  lookups.clock ??= resolveUserClock(deps.supabase, deps.userId);
  return lookups.clock;
}

async function readPrimaryGym(deps: ContextDeps): Promise<PrimaryGym> {
  const { data } = await deps.supabase
    .from("gym_members")
    .select("gym_id, gyms(name)")
    .eq("user_id", deps.userId)
    .order("joined_at", { ascending: true })
    .order("gym_id", { ascending: true })
    .limit(1);
  const row = data?.[0] as {
    gym_id?: string;
    gyms?: { name?: string } | Array<{ name?: string }> | null;
  } | undefined;
  if (!row?.gym_id) return null;
  const joined = Array.isArray(row.gyms) ? row.gyms[0] : row.gyms;
  const name = typeof joined?.name === "string" && joined.name.length > 0 ? joined.name : null;
  return { id: row.gym_id, name };
}

function resolvePrimaryGym(deps: ContextDeps): Promise<PrimaryGym> {
  const lookups = lookupsFor(deps);
  lookups.gym ??= readPrimaryGym(deps);
  return lookups.gym;
}

async function resolveGymId(deps: ContextDeps): Promise<string | null> {
  return (await resolvePrimaryGym(deps))?.id ?? null;
}

async function resolveCurrentWeek(deps: ContextDeps): Promise<number> {
  return (await resolveClock(deps)).currentWeek;
}

// ── P10: Current program (today's workout) ────────────────

function programWeekLabel(data: Record<string, unknown>): string {
  if (
    typeof data.week_start === "string" &&
    typeof data.week_end === "string" &&
    data.week_number != null
  ) {
    return `Week ${data.week_number} (${formatWeekRange(parseCalendarDate(data.week_start), parseCalendarDate(data.week_end))})`;
  }
  return `Week ${data.week}`;
}

const currentProgramModule: ContextModule<ContextDeps> = {
  key: "current_program",
  priority: 10,
  async load(deps) {
    const gym = await resolvePrimaryGym(deps);
    const clock = await resolveClock(deps);
    const { range_label: _range, ...weekFields } = weekWindowFor(clock, clock.currentWeek);
    const week = clock.currentWeek;
    const day = clock.dayName;
    const gymFields = { gym_id: gym?.id ?? null, gym_name: gym?.name ?? null };
    if (!gym) return { available: false, week, day, ...weekFields, ...gymFields };

    // Same parallel step as the program read: the cycle position costs no extra round trip.
    const [{ data: programRow }, cycles] = await Promise.all([
      deps.supabase
        .from("workout_programs")
        .select("program_data")
        .eq("gym_id", gym.id)
        .eq("week_number", week)
        .single(),
      readGymCyclesOrEmpty(deps.supabase, gym.id),
    ]);
    const position = resolveCyclePosition(cycles, week);
    const lastCycle = presentLastCycle(position);
    const cycleFields = {
      cycle: presentCurrentCycle(position),
      ...(lastCycle ? { last_cycle: lastCycle } : {}),
    };

    if (!programRow) return { available: false, week, day, ...weekFields, ...gymFields, ...cycleFields };

    const program = (programRow as Pick<WorkoutProgramRow, "program_data">).program_data;
    const today: ProgramDay | undefined = program[day];
    if (!today) {
      return { available: true, week, day, rest_day: true, ...weekFields, ...gymFields, ...cycleFields };
    }

    return {
      available: true,
      week,
      day,
      focus: today.focus,
      exercise_count: today.exercises.length,
      exercises: today.exercises.map((ex: any) => ({
        name: ex.name,
        sets: ex.sets,
        reps: ex.reps,
      })),
      ...weekFields,
      ...gymFields,
      ...cycleFields,
    };
  },
  summarize(data) {
    const cycle = cycleSentence(data);
    const tail = cycle ? ` ${cycle}` : "";
    if (!data.available) return `No active program yet.${tail}`;
    const label = programWeekLabel(data);
    if (data.rest_day) return `Today (${label}, ${data.day}) is a rest day.${tail}`;
    return `Today: ${label} ${data.day} — ${data.focus}, ${data.exercise_count} exercises.${tail}`;
  },
};

// One short sentence: the bundle has a token budget, and the goal stays in `data`.
function cycleSentence(data: Record<string, unknown>): string {
  const cycle = data.cycle as {
    name: string;
    week_in_cycle: number;
    week_count: number;
    status: "active" | "final_week";
  } | null | undefined;
  if (cycle) {
    const final = cycle.status === "final_week" ? " (final week)" : "";
    return `${positionLabel(cycle)} of "${oneLine(cycle.name)}"${final}.`;
  }
  const last = data.last_cycle as { name: string; weeks_since_end: number } | undefined;
  if (last) {
    return `Last program "${oneLine(last.name)}" ended ${weeksAgo(last.weeks_since_end)}.`;
  }
  return "";
}

// ── P9: Recent logs (last 7 days) ──────────────────────────

const recentLogsModule: ContextModule<ContextDeps> = {
  key: "recent_logs",
  priority: 9,
  async load(deps) {
    const clock = await resolveClock(deps);
    // Lookback is calendar days in the user's zone, not the UTC process date.
    const cutoff = parseCalendarDate(clock.today);
    cutoff.setDate(cutoff.getDate() - 7);

    const { data } = await deps.supabase
      .from("workout_logs")
      .select("exercise_name, actual_weight, actual_reps, completed_at, day_name, week_number")
      .eq("user_id", deps.userId)
      .eq("completed", true)
      .gte("completed_at", cutoff.toISOString())
      .order("completed_at", { ascending: false })
      .limit(200);

    const logs = (data ?? []) as Array<{
      exercise_name: string;
      actual_weight: number;
      actual_reps: number | string;
      completed_at: string;
      day_name: string;
      week_number: number;
    }>;

    const sessionKeys = new Set(logs.map((l) => `${l.week_number}::${l.day_name}`));
    const loadedLogs = logs.filter((l) => (l.actual_weight || 0) > 0);
    const countSource = loadedLogs.length > 0 ? loadedLogs : logs;
    const exerciseCounts = new Map<string, number>();
    for (const log of countSource) {
      exerciseCounts.set(log.exercise_name, (exerciseCounts.get(log.exercise_name) ?? 0) + 1);
    }

    return {
      session_count: sessionKeys.size,
      set_count: logs.length,
      top_exercises: Array.from(exerciseCounts.entries())
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5)
        .map(([name, sets]) => ({ name, sets })),
    };
  },
  summarize(data) {
    if (data.set_count === 0) return "No training activity in the last 7 days.";
    const top = (data.top_exercises as Array<{ name: string; sets: number }>)
      .slice(0, 3)
      .map((e) => `${e.name}×${e.sets}`)
      .join(", ");
    return `Last 7 days: ${data.session_count} sessions, ${data.set_count} sets. Top: ${top}.`;
  },
};

// ── P8: Maxes ─────────────────────────────────────────────

const maxesModule: ContextModule<ContextDeps> = {
  key: "maxes",
  priority: 8,
  async load(deps) {
    const { data } = await deps.supabase
      .from("current_user_maxes")
      .select("exercise_name, weight_lbs")
      .eq("user_id", deps.userId);

    const maxes: Record<string, number> = {};
    (data as CurrentMax[] | null)?.forEach((m) => {
      maxes[m.exercise_name] = m.weight_lbs;
    });

    const sorted = Object.entries(maxes).sort(([, a], [, b]) => b - a);
    return {
      count: sorted.length,
      top: sorted.slice(0, 5).map(([name, weight]) => ({ name, weight })),
    };
  },
  summarize(data) {
    if (data.count === 0) return "No 1RM records yet.";
    const top = (data.top as Array<{ name: string; weight: number }>)
      .slice(0, 3)
      .map((m) => `${m.name} ${m.weight}lb`)
      .join(", ");
    return `${data.count} 1RMs on file. Top: ${top}.`;
  },
};

// ── P7: Streak ────────────────────────────────────────────

const streakModule: ContextModule<ContextDeps> = {
  key: "streak",
  priority: 7,
  async load(deps) {
    const gymId = await resolveGymId(deps);
    if (!gymId) return { current: 0, longest: 0 };

    const { data } = await deps.supabase
      .from("workout_completions")
      .select("week_number")
      .eq("user_id", deps.userId)
      .eq("gym_id", gymId)
      .order("week_number", { ascending: true });

    const weeks = [...new Set((data ?? []).map((c: any) => c.week_number as number))].sort(
      (a, b) => a - b
    );
    if (weeks.length === 0) return { current: 0, longest: 0 };

    let longest = 1;
    let run = 1;
    for (let i = 1; i < weeks.length; i++) {
      if (weeks[i] === weeks[i - 1] + 1) {
        run++;
        longest = Math.max(longest, run);
      } else {
        run = 1;
      }
    }

    const currentWeek = (await resolveClock(deps)).currentWeek;
    const weekSet = new Set(weeks);
    let current = 0;
    for (let w = currentWeek; w >= 1; w--) {
      if (weekSet.has(w)) current++;
      else break;
    }

    return { current, longest };
  },
  summarize(data) {
    if (data.current === 0) return `No active streak (longest: ${data.longest}w).`;
    return `${data.current}-week streak 🔥 (longest: ${data.longest}w).`;
  },
};

// ── P6: Unread coach notes ─────────────────────────────────

const unreadCoachNotesModule: ContextModule<ContextDeps> = {
  key: "unread_coach_notes",
  priority: 6,
  async load(deps) {
    const { data } = await deps.supabase.rpc("get_unread_user_messages", {
      p_user_id: deps.userId,
      p_limit: 10,
    });
    const messages = (data ?? []) as Array<{ content: string; message_created_at: string }>;
    return {
      count: messages.length,
      latest_preview: messages[0]?.content?.slice(0, 120) ?? null,
    };
  },
  summarize(data) {
    if (data.count === 0) return "No unread user notes.";
    return `${data.count} unread user note${data.count === 1 ? "" : "s"}. Latest: "${data.latest_preview}"`;
  },
};

// ── P5: Gym equipment ──────────────────────────────────────

const sessionNotesModule: ContextModule<ContextDeps> = {
  key: "session_notes",
  priority: 3,
  async load(deps) {
    const week = await resolveCurrentWeek(deps);
    const fromWeek = Math.max(1, week - 3);
    const { data } = await deps.supabase
      .from("session_notes")
      .select("week_number, day_name, label, text")
      .eq("user_id", deps.userId)
      .gte("week_number", fromWeek)
      .order("week_number", { ascending: false })
      .limit(10);
    return { notes: (data ?? []) as Array<{ week_number: number; day_name: string; label: string | null; text: string }> };
  },
  summarize(data) {
    const notes = data.notes as Array<{ week_number: number; day_name: string; label: string | null; text: string }>;
    if (notes.length === 0) return "No session notes on file.";
    return notes.map((n) => `- W${n.week_number} ${n.day_name}: ${n.text}`).join("\n");
  },
};

const gymEquipmentModule: ContextModule<ContextDeps> = {
  key: "gym_equipment",
  priority: 5,
  async load(deps) {
    const gymId = await resolveGymId(deps);
    if (!gymId) return { items: [] };

    const { data } = await deps.supabase
      .from("gym_equipment")
      .select("name")
      .eq("gym_id", gymId);

    return { items: (data ?? []).map((e: any) => e.name as string) };
  },
  summarize(data) {
    const items = data.items as string[];
    if (items.length === 0) return "No equipment registered for gym.";
    return `Equipment: ${items.slice(0, 10).join(", ")}${items.length > 10 ? `, +${items.length - 10} more` : ""}.`;
  },
};

// ── P4: Upcoming deload ───────────────────────────────────

const upcomingDeloadModule: ContextModule<ContextDeps> = {
  key: "upcoming_deload",
  priority: 4,
  async load(deps) {
    // Synthesize from workout_logs: any exercise the user has missed reps on
    // for 2+ consecutive sessions is a deload candidate. Mirrors the
    // get_overload_recommendations heuristic.
    const gymId = await resolveGymId(deps);
    if (!gymId) return { candidates: [] };

    const currentWeek = await resolveCurrentWeek(deps);
    const fromWeek = Math.max(1, currentWeek - 3);

    const { data } = await deps.supabase
      .from("workout_logs")
      .select("week_number, day_name, exercise_name, actual_reps, prescribed_reps")
      .eq("user_id", deps.userId)
      .eq("gym_id", gymId)
      .eq("completed", true)
      .gte("week_number", fromWeek)
      .order("week_number", { ascending: false });

    const logs = (data ?? []) as Array<{
      week_number: number;
      day_name: string;
      exercise_name: string;
      actual_reps: number | string | null;
      prescribed_reps: number | string | null;
    }>;

    // Same session rule as get_overload_recommendations: unmeasured sets are not misses.
    const sessionMap = new Map<string, { week: number; day: string; set_outcomes: LoggedSetOutcome[] }>();
    for (const log of logs) {
      const key = `${log.exercise_name}::${log.week_number}::${log.day_name}`;
      const prev = sessionMap.get(key) ?? { week: log.week_number, day: log.day_name, set_outcomes: [] };
      prev.set_outcomes.push(classifySet({
        actual_reps: log.actual_reps,
        prescribed_reps: log.prescribed_reps,
        completed: true,
      }));
      sessionMap.set(key, prev);
    }

    const byExercise = new Map<string, Array<{ week: number; day: string; outcome: LoggedSetOutcome }>>();
    for (const [key, session] of sessionMap) {
      const outcome = sessionOutcome(session.set_outcomes);
      if (outcome === "not_logged") continue;
      const [exName] = key.split("::");
      const arr = byExercise.get(exName) ?? [];
      arr.push({ week: session.week, day: session.day, outcome });
      byExercise.set(exName, arr);
    }

    const candidates: string[] = [];
    const dayOrder = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    for (const [ex, sessions] of byExercise) {
      const sorted = sessions.sort((a, b) => {
        if (a.week !== b.week) return b.week - a.week;
        return dayOrder.indexOf(b.day) - dayOrder.indexOf(a.day);
      });
      const { consecutiveMisses } = consecutiveOutcomeStreak(sorted);
      if (consecutiveMisses >= 2) candidates.push(ex);
    }

    return { candidates };
  },
  summarize(data) {
    const candidates = data.candidates as string[];
    if (candidates.length === 0) return "No deload recommended right now.";
    return `Deload candidates: ${candidates.slice(0, 3).join(", ")}${candidates.length > 3 ? `, +${candidates.length - 3}` : ""}.`;
  },
};

// ── Factory ────────────────────────────────────────────────

export function createContextModules(): Array<ContextModule<ContextDeps>> {
  return [
    currentProgramModule,
    recentLogsModule,
    maxesModule,
    streakModule,
    unreadCoachNotesModule,
    sessionNotesModule,
    gymEquipmentModule,
    upcomingDeloadModule,
  ];
}
