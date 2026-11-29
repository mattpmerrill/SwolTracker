import { db } from './supabase';
import { readProgramCycles } from './programCycleState';

/**
 * Re-read every program week for a gym and hand them to the app. Shared by the hooks that change the
 * program on the server (Chad's chat edits, check-in apply, missed-day moves). Each caller shows its
 * own toast. Same guard as bootstrap: an empty result never replaces the program.
 *
 * With `applyProgramCycles` the cycles are read in the same parallel step, so a program declared
 * mid-session shows up without a full reload; no extra round trip is added. Cycles are applied only
 * when the read succeeded: a failed read keeps what the app already knows instead of turning
 * "Week 2 of 4" into "could not load" on a network blip.
 * @returns {Promise<boolean>} true when the program was replaced
 */
export async function reloadProgram({ programGymId, setWorkoutProgram, applyProgramCycles }) {
  try {
    const [programs, cycleRows] = await Promise.all([
      db.getAllWorkoutPrograms(programGymId),
      applyProgramCycles ? readProgramCycles(programGymId) : null,
    ]);
    if (Array.isArray(cycleRows)) applyProgramCycles(cycleRows);
    if (programs && Object.keys(programs).length > 0) {
      setWorkoutProgram(programs);
      return true;
    }
    console.error('reloadProgram: getAllWorkoutPrograms returned no weeks');
    return false;
  } catch (err) {
    console.error('reloadProgram failed:', err?.message);
    return false;
  }
}
