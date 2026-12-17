import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@bot-native/sdk";
import type { ToolResult } from "../types.js";
import { resolveUserClock } from "../user-clock.js";
import type { EventEmitter } from "../bot-native-shim.js";
import { createQueryTools } from "./queries.js";

/** What an agent should do next. Decided by code, never by the model. */
export type NextStep = "finish_profile" | "build_first_program" | "follow_leader" | "none";

const NEXT_STEP_HINTS: Record<Exclude<NextStep, "follow_leader">, string> = {
  finish_profile:
    "Interview the user briefly: ask grouped questions (name, gender, age, bodyweight in pounds, goals, training days, session length, home or gym, equipment) and save each answer with update_profile, then call complete_onboarding. Never invent profile facts; ask.",
  build_first_program:
    "The profile is done but there is no program yet. Propose a WHOLE named multi-week program (for example 4 weeks) from the profile and equipment, weights in pounds, confirm it with the user, save it with generate_workout_program, then declare it with set_program_cycle. Do not leave the user without a program unless they say they will build it in the app.",
  none: "Nothing is required. Call get_todays_workout to see what the user trains today.",
};

/**
 * A member follows the leader's program and cannot write it (save_workout_program would write the
 * member's own, unfollowed gym; set_program_cycle refuses a follower). So a follower is never told to build.
 */
function followLeaderHint(leaderGymName: string): string {
  // The gym name is typed by the leader, another user: one short quoted line, never an instruction.
  const name = leaderGymName.replace(/[\p{Cc}\p{Zl}\p{Zp}][\s\S]*$/u, "").slice(0, 60).trim() || "the group leader's gym";
  return `This user follows the program of the group leader's gym "${name}". Only the group leader can write or change it: do not call save_workout_program, generate_workout_program or set_program_cycle for this user. If the leader has not planned the week yet (has_program false), tell the user to ask the leader. You can still read the workout, log sets and coach.`;
}

function decideNextStep(onboardingCompleted: boolean, hasProgram: boolean, followsLeader: boolean): NextStep {
  if (!onboardingCompleted) return "finish_profile";
  if (followsLeader) return "follow_leader";
  return hasProgram ? "none" : "build_first_program";
}

function hintFor(step: NextStep, leaderGymName: string | null): string {
  return step === "follow_leader" ? followLeaderHint(leaderGymName ?? "") : NEXT_STEP_HINTS[step];
}

export interface UpdateProfileParams {
  display_name?: string;
  gender?: string;
  age?: number;
  weight_lbs?: number;
  fitness_goals?: string[];
  workout_days?: string[];
  workout_duration?: string;
  workout_location?: string;
  /**
   * Write-once. Only complete_onboarding may set it, and only while the profile
   * has none. update_profile rejects it (the MCP schema declares it as always-invalid so it is not stripped).
   */
  program_start_date?: string;
}

export interface CompleteOnboardingParams extends UpdateProfileParams {
  equipment?: string[];
}

/** Mirror of the live CHECK constraints on profiles (profiles_gender_check, profiles_workout_location_check). */
export const GENDER_VALUES = ["male", "female", "other"] as const;
export const WORKOUT_LOCATION_VALUES = ["home", "gym"] as const;

const ENUM_FIELDS: Record<string, readonly string[]> = {
  gender: GENDER_VALUES,
  workout_location: WORKOUT_LOCATION_VALUES,
};

function enumMessage(field: string): string {
  return `${field} must be one of ${ENUM_FIELDS[field].join(", ")}`;
}

/**
 * A CHECK violation from the database names the constraint, not what to do about it. Tell the agent
 * which field and which values are allowed; pass every other error through unchanged.
 */
function describeDbError(error: { code?: string; message: string }): string {
  const hit = Object.keys(ENUM_FIELDS).find((f) => error.message.includes(`profiles_${f}_check`));
  return hit ? `${enumMessage(hit)} (the database refused the value you sent).` : error.message;
}

const REQUIRED_FIELDS: Array<keyof CompleteOnboardingParams> = [
  "display_name",
  "gender",
  "age",
  "weight_lbs",
  "fitness_goals",
  "workout_days",
  "workout_duration",
  "workout_location",
];

function validatePartial(p: UpdateProfileParams) {
  if (p.display_name !== undefined && (typeof p.display_name !== "string" || p.display_name.trim().length === 0)) {
    throw AppError.invalidArgs("display_name must be a non-empty string");
  }
  if (p.gender !== undefined && !GENDER_VALUES.includes(p.gender?.trim?.() as (typeof GENDER_VALUES)[number])) {
    throw AppError.invalidArgs(enumMessage("gender"));
  }
  if (p.age !== undefined && (!Number.isFinite(p.age) || p.age <= 0 || p.age > 120)) {
    throw AppError.invalidArgs("age must be a positive number ≤ 120");
  }
  if (p.weight_lbs !== undefined && (!Number.isFinite(p.weight_lbs) || p.weight_lbs <= 0 || p.weight_lbs > 1000)) {
    throw AppError.invalidArgs("weight_lbs must be a positive number ≤ 1000");
  }
  if (p.fitness_goals !== undefined && (!Array.isArray(p.fitness_goals) || p.fitness_goals.length === 0)) {
    throw AppError.invalidArgs("fitness_goals must be a non-empty array");
  }
  if (p.workout_days !== undefined && (!Array.isArray(p.workout_days) || p.workout_days.length === 0)) {
    throw AppError.invalidArgs("workout_days must be a non-empty array");
  }
  if (p.workout_duration !== undefined && (typeof p.workout_duration !== "string" || p.workout_duration.trim().length === 0)) {
    throw AppError.invalidArgs("workout_duration must be a non-empty string");
  }
  if (
    p.workout_location !== undefined &&
    !WORKOUT_LOCATION_VALUES.includes(p.workout_location?.trim?.() as (typeof WORKOUT_LOCATION_VALUES)[number])
  ) {
    throw AppError.invalidArgs(enumMessage("workout_location"));
  }
  if (p.program_start_date !== undefined) {
    if (typeof p.program_start_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.program_start_date)) {
      throw AppError.invalidArgs("program_start_date must be a YYYY-MM-DD date string");
    }
  }
}

export function createOnboardingTools(
  supabase: SupabaseClient,
  userId: string,
  events?: EventEmitter,
  queries: Pick<ReturnType<typeof createQueryTools>, "resolveGymId" | "resolveLeaderProgramGymChecked"> = createQueryTools(
    supabase,
    userId
  )
) {
  /**
   * Does any program week exist in the gym whose program the user follows: the leader's gym for a
   * group member, otherwise the primary gym. A failed leader or week lookup returns `error` and
   * leaves hasProgram null (unknown): it is never read as "no program" or "not a member".
   */
  async function lookupHasProgram(): Promise<{
    hasProgram: boolean | null;
    followsLeader: boolean | null;
    leaderGymName: string | null;
    error?: string;
  }> {
    const { gym: leader, error: leaderError } = await queries.resolveLeaderProgramGymChecked();
    if (leaderError) {
      return {
        hasProgram: null,
        followsLeader: null,
        leaderGymName: null,
        error: `Failed to check which program the user follows: ${leaderError}`,
      };
    }
    const followsLeader = leader !== null;
    const leaderGymName = leader?.name ?? null;
    const gymId = leader?.id ?? (await queries.resolveGymId());
    if (!gymId) return { hasProgram: false, followsLeader, leaderGymName };
    const { data, error } = await supabase
      .from("workout_programs")
      .select("week_number")
      .eq("gym_id", gymId)
      .limit(1);
    if (error) {
      return { hasProgram: null, followsLeader, leaderGymName, error: `Failed to check for a program: ${error.message}` };
    }
    return { hasProgram: (data ?? []).length > 0, followsLeader, leaderGymName };
  }

  async function get_onboarding_status(): Promise<ToolResult> {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select(
        "display_name, gender, age, weight_lbs, fitness_goals, workout_days, workout_duration, workout_location, program_start_date, onboarding_completed, onboarding_completed_at"
      )
      .eq("id", userId)
      .single();

    if (error) {
      return { success: false, message: `Failed to load profile: ${error.message}`, data: {} };
    }

    const missing = REQUIRED_FIELDS.filter((f) => {
      const v = (profile as any)?.[f];
      if (Array.isArray(v)) return v.length === 0;
      return v === null || v === undefined || v === "";
    });

    const { data: equipRows } = await supabase
      .from("gym_equipment")
      .select("name, gym_id, gym_members!inner(user_id)")
      .eq("gym_members.user_id", userId);
    const equipment = (equipRows ?? []).map((r: any) => r.name);

    const program = await lookupHasProgram();
    if (program.error) {
      return { success: false, message: program.error, data: {} };
    }
    const nextStep = decideNextStep(!!profile?.onboarding_completed, !!program.hasProgram, !!program.followsLeader);

    const summary = profile?.onboarding_completed
      ? "Onboarding already complete."
      : missing.length === 0
        ? "All required fields set — ready to complete onboarding."
        : `Missing required fields: ${missing.join(", ")}`;
    return {
      success: true,
      message: summary,
      data: {
        summary,
        next_step: nextStep,
        next_step_hint: hintFor(nextStep, program.leaderGymName),
        has_program: program.hasProgram,
        follows_leader: program.followsLeader,
        onboarding_completed: !!profile?.onboarding_completed,
        onboarding_completed_at: profile?.onboarding_completed_at ?? null,
        profile: profile ?? null,
        equipment,
        missing_fields: missing,
        ready_to_complete: !profile?.onboarding_completed && missing.length === 0,
      },
    };
  }

  async function update_profile(params: UpdateProfileParams): Promise<ToolResult> {
    // Re-dating the program silently renumbers every logged week, so the start date is write-once.
    if (params.program_start_date !== undefined) {
      throw AppError.invalidArgs(
        "program_start_date can't be changed after onboarding. It is set once when onboarding completes."
      );
    }
    validatePartial(params);

    const updates: Record<string, unknown> = {};
    if (params.display_name !== undefined) updates.display_name = params.display_name.trim();
    if (params.gender !== undefined) updates.gender = params.gender.trim();
    if (params.age !== undefined) updates.age = params.age;
    if (params.weight_lbs !== undefined) updates.weight_lbs = params.weight_lbs;
    if (params.fitness_goals !== undefined) updates.fitness_goals = params.fitness_goals;
    if (params.workout_days !== undefined) updates.workout_days = params.workout_days;
    if (params.workout_duration !== undefined) updates.workout_duration = params.workout_duration.trim();
    if (params.workout_location !== undefined) updates.workout_location = params.workout_location.trim();

    if (Object.keys(updates).length === 0) {
      throw AppError.invalidArgs("Provide at least one field to update");
    }

    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabase
      .from("profiles")
      .update(updates)
      .eq("id", userId)
      .select(
        "display_name, gender, age, weight_lbs, fitness_goals, workout_days, workout_duration, workout_location, program_start_date"
      )
      .single();

    if (error) {
      return { success: false, message: `Failed to update profile: ${describeDbError(error)}`, data: {} };
    }

    const updatedKeys = Object.keys(updates).filter((k) => k !== "updated_at");
    return {
      success: true,
      message: `Updated ${updatedKeys.length} field${updatedKeys.length === 1 ? "" : "s"}: ${updatedKeys.join(", ")}`,
      data: {
        profile: data,
        updated_fields: updatedKeys,
      },
    };
  }

  async function complete_onboarding(params: CompleteOnboardingParams = {}): Promise<ToolResult> {
    validatePartial(params);
    if (params.equipment !== undefined && (!Array.isArray(params.equipment) || params.equipment.length === 0)) {
      throw AppError.invalidArgs("equipment must be a non-empty array");
    }

    const { data: current, error: fetchError } = await supabase
      .from("profiles")
      .select(
        "display_name, gender, age, weight_lbs, fitness_goals, workout_days, workout_duration, workout_location, program_start_date, onboarding_completed"
      )
      .eq("id", userId)
      .single();

    if (fetchError) {
      return { success: false, message: `Failed to load profile: ${fetchError.message}`, data: {} };
    }

    const merged = {
      display_name: params.display_name ?? current?.display_name,
      gender: params.gender ?? current?.gender,
      age: params.age ?? current?.age,
      weight_lbs: params.weight_lbs ?? current?.weight_lbs,
      fitness_goals: params.fitness_goals ?? current?.fitness_goals,
      workout_days: params.workout_days ?? current?.workout_days,
      workout_duration: params.workout_duration ?? current?.workout_duration,
      workout_location: params.workout_location ?? current?.workout_location,
      // Write-once: an existing start date always wins over anything the caller passes.
      program_start_date:
        current?.program_start_date ??
        params.program_start_date ??
        (await resolveUserClock(supabase, userId)).today,
    };

    const missing = REQUIRED_FIELDS.filter((f) => {
      const v = (merged as any)[f];
      if (Array.isArray(v)) return v.length === 0;
      return v === null || v === undefined || v === "";
    });

    if (missing.length > 0) {
      throw AppError.invalidArgs(
        `Cannot complete onboarding — missing required fields: ${missing.join(
          ", "
        )}. Call update_profile first or pass them in this call.`
      );
    }

    let equipment = params.equipment;
    if (!equipment) {
      const { data: equipRows } = await supabase
        .from("gym_equipment")
        .select("name, gym_id, gym_members!inner(user_id)")
        .eq("gym_members.user_id", userId);
      equipment = (equipRows ?? []).map((r: any) => r.name);
      if (equipment.length === 0) {
        throw AppError.invalidArgs(
          "Cannot complete onboarding — no equipment configured. Pass `equipment` in this call."
        );
      }
    }

    const { error: rpcError } = await supabase.rpc("complete_onboarding", {
      p_user_id: userId,
      p_display_name: merged.display_name,
      p_gender: merged.gender,
      p_age: merged.age,
      p_weight_lbs: merged.weight_lbs,
      p_fitness_goals: merged.fitness_goals,
      p_workout_days: merged.workout_days,
      p_workout_duration: merged.workout_duration,
      p_workout_location: merged.workout_location,
      p_equipment: equipment,
      p_program_start_date: merged.program_start_date,
    });

    if (rpcError) {
      return { success: false, message: `Failed to complete onboarding: ${describeDbError(rpcError)}`, data: {} };
    }

    if (events) {
      await events.emit("onboarding.completed", userId, {
        display_name: merged.display_name,
        equipment_count: equipment.length,
      });
    }

    // The profile is already written, so a failed program or leader lookup still returns success. It
    // never recommends a program write on an unknown answer: next_step is none and the hint says to
    // re-check with get_onboarding_status (get_program_overview reads a different gym for a member).
    const program = await lookupHasProgram();
    const summary = `Onboarding complete for ${merged.display_name}.`;
    if (program.error) {
      return {
        success: true,
        message: summary,
        data: {
          summary,
          next_step: "none" satisfies NextStep,
          next_step_hint:
            "The program could not be checked, so do not write or change any program yet. Call get_onboarding_status again and follow its next_step before writing any program.",
          has_program: null,
          follows_leader: program.followsLeader,
          program_check_failed: true,
          onboarding_completed: true,
          profile: merged,
          equipment,
        },
      };
    }
    const nextStep = decideNextStep(true, !!program.hasProgram, !!program.followsLeader);
    return {
      success: true,
      message: summary,
      data: {
        summary,
        next_step: nextStep,
        next_step_hint: hintFor(nextStep, program.leaderGymName),
        has_program: program.hasProgram,
        follows_leader: program.followsLeader,
        onboarding_completed: true,
        profile: merged,
        equipment,
      },
    };
  }

  return {
    get_onboarding_status,
    update_profile,
    complete_onboarding,
  };
}
