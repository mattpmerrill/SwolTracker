import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../lib/supabase';
import { reloadProgram } from '../lib/reloadProgram';
import {
  FIRST_PROGRAM_NEED,
  firstProgramChoices,
  firstProgramEntry,
  readDismissal,
  resolveFirstProgramNeed,
  watchForProgram,
  writeDismissal,
} from '../lib/firstProgram';

const deviceStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

/**
 * The First Program prompt: whether to show it, which of its two views is open, and the wait for a
 * program an agent is writing. The rules are in lib/firstProgram.js; this holds the state and wires
 * the builder and the database to them.
 *
 * @param {object} args
 * @param {string} args.userId
 * @param {object} args.bundle the bootstrap bundle (gym role, group role, whether any program week exists)
 * @param {object} args.workoutProgram the weeks the app holds now: a program saved this session counts at once
 * @param {number} args.actualCurrentWeek
 * @param {string|null} args.programGymId the gym whose program is read (a member's is the leader's)
 * @param {'agent'|'manual'|null} args.source how the person just finished onboarding, when they just did
 * @param {Function} args.openBuilder useProgramBuilderLauncher's open
 * @param {Function} args.setWorkoutProgram
 * @param {Function} args.applyProgramCycles
 */
export function useFirstProgram({
  userId, bundle, workoutProgram, actualCurrentWeek, programGymId, source, openBuilder, setWorkoutProgram, applyProgramCycles,
}) {
  const [dismissed, setDismissed] = useState(() => readDismissal(deviceStorage(), userId));
  const [view, setView] = useState('choose');
  const [found, setFound] = useState(false);
  const [status, setStatus] = useState({ checking: false, failed: false });
  const watcherRef = useRef(null);

  const inMemory = Object.keys(workoutProgram ?? {}).length > 0;
  const hasProgramWeeks = found || inMemory || bundle?.hasProgramWeeks === true ? true : bundle?.hasProgramWeeks ?? null;
  const need = resolveFirstProgramNeed({
    onboarded: Boolean(bundle),
    ownsGym: Boolean(bundle?.gymId) && bundle?.gymRole === 'owner',
    groupRole: bundle?.groupRole ?? 'independent',
    groupRoleKnown: bundle?.groupRoleKnown === true,
    hasProgramWeeks,
    dismissed,
  });
  const show = need === FIRST_PROGRAM_NEED.YES;

  // The latest values, for the callbacks that outlive a render (the watcher, the builder opener).
  const latest = useRef({});
  latest.current = { programGymId, setWorkoutProgram, applyProgramCycles, openBuilder, actualCurrentWeek };

  const openWriter = useCallback((opener = null) => {
    const { startWeek, ...options } = firstProgramEntry(latest.current.actualCurrentWeek);
    latest.current.openBuilder(startWeek, { ...options, opener });
  }, []);

  // Someone who just filled in the form goes straight into the builder: that is the step they are on.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!show || source !== 'manual' || autoOpened.current) return;
    autoOpened.current = true;
    openWriter();
  }, [show, source, openWriter]);

  // While the waiting view is open: look for the agent's program, and leave when it appears.
  useEffect(() => {
    if (!show || view !== 'waiting') return undefined;
    const watcher = watchForProgram({
      check: async () => {
        const { programGymId: gymId, setWorkoutProgram: setProgram, applyProgramCycles: setCycles } = latest.current;
        const has = await db.hasProgramWeeks(gymId);
        if (has === true) await reloadProgram({ programGymId: gymId, setWorkoutProgram: setProgram, applyProgramCycles: setCycles });
        return has;
      },
      onFound: () => setFound(true),
      onStatus: setStatus,
    });
    watcherRef.current = watcher;
    return () => {
      watcher.stop();
      watcherRef.current = null;
      setStatus({ checking: false, failed: false });
    };
  }, [show, view]);

  const dismiss = useCallback(() => {
    writeDismissal(deviceStorage(), userId);
    setDismissed(true);
  }, [userId]);

  const checkNow = useCallback(() => watcherRef.current?.checkNow(), []);
  const waitForAgent = useCallback(() => setView('waiting'), []);
  const backToChoices = useCallback(() => setView('choose'), []);

  return {
    show,
    view,
    choices: useMemo(() => firstProgramChoices(source), [source]),
    checking: status.checking,
    failed: status.failed,
    writeNow: openWriter,
    waitForAgent,
    backToChoices,
    checkNow,
    dismiss,
  };
}
