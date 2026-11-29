import { db } from './supabase';

/**
 * The cycles read answers `null` when it failed (for example the table is not migrated yet), and
 * that must not look like "this gym has no program". Keep both facts in the state.
 */
export function resolveProgramCycles(rows) {
  return Array.isArray(rows)
    ? { programCycles: rows, programCyclesLoaded: true }
    : { programCycles: [], programCyclesLoaded: false };
}

// Cycles are an add-on to the program: a read that rejects must degrade to "could not load"
// instead of taking the caller (bootstrap, a reload, a group join) down with it.
export async function readProgramCycles(gymId) {
  try {
    return await db.getProgramCycles(gymId);
  } catch (error) {
    console.error('Error loading program cycles:', error);
    return null;
  }
}
