import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../lib/supabase';
import { ErrorCategory, ErrorSeverity, logError } from '../lib/errorService';
import {
  buildProgramReview,
  describeReviewHeader,
  programDateBounds,
  programReviewRange,
} from '../lib/programReview';
import { describeReviewActions, shouldMarkReviewed } from '../lib/programWrapUp';

export const REVIEW_STATUS = { LOADING: 'loading', READY: 'ready', ERROR: 'error' };

/**
 * The review of one program: reads its data once when the sheet opens (never at app start, never on
 * a set tap), builds the model, and for the owner marks the program reviewed.
 *
 * The read is keyed on plain values, not on the cycle object: marking a program reviewed replaces
 * that object, and a re-read at that moment would flash the sheet back to loading.
 *
 * Marking is deliberately a side effect nobody waits for. It needs the review to have loaded (a
 * failed read means nothing was reviewed), happens once per sheet, and a failure is logged and
 * otherwise ignored: the lifter is looking at a perfectly good review.
 */
export function useProgramReviewData({
  cycle,
  userId,
  gymId,
  workoutProgram,
  programStartDate,
  actualCurrentWeek,
  isOwner,
  programCycles,
  applyProgramCycles,
}) {
  const { startWeek, weekCount } = cycle;
  const { fromWeek, toWeek } = useMemo(
    () => programReviewRange({ startWeek, weekCount, actualCurrentWeek }),
    [startWeek, weekCount, actualCurrentWeek],
  );
  const bounds = useMemo(
    () => programDateBounds(programStartDate, fromWeek, toWeek),
    [programStartDate, fromWeek, toWeek],
  );
  const fromDate = bounds?.fromDate ?? null;
  const toDate = bounds?.toDate ?? null;

  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ scope: null, status: REVIEW_STATUS.LOADING, data: null });
  const enabled = Boolean(userId && gymId);
  const scope = `${userId}|${gymId}|${fromWeek}-${toWeek}|${fromDate}|${attempt}`;

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    // The repository answers null (and has logged to the console) on a failed read; a rejection is
    // not expected from it, but the sheet must reach its error state either way.
    const fail = (originalError) => {
      logError(db, {
        category: ErrorCategory.DATABASE,
        message: 'Failed to read the program review data',
        severity: ErrorSeverity.WARNING,
        userId,
        component: 'useProgramReviewData',
        operation: 'getProgramReviewData',
        originalError,
      });
      setState({ scope, status: REVIEW_STATUS.ERROR, data: null });
    };
    const load = async () => {
      try {
        const data = await db.getProgramReviewData(userId, gymId, { fromWeek, toWeek, fromDate, toDate });
        if (!active) return;
        if (data) setState({ scope, status: REVIEW_STATUS.READY, data });
        else fail(null);
      } catch (error) {
        if (active) fail(error);
      }
    };
    load();
    return () => { active = false; };
  }, [enabled, scope, userId, gymId, fromWeek, toWeek, fromDate, toDate]);

  let current = { status: REVIEW_STATUS.ERROR, data: null };
  if (enabled) current = state.scope === scope ? state : { status: REVIEW_STATUS.LOADING, data: null };

  const header = useMemo(
    () => describeReviewHeader({ cycle, programStartDate, actualCurrentWeek }),
    [cycle, programStartDate, actualCurrentWeek],
  );
  const review = useMemo(
    () => (current.status === REVIEW_STATUS.READY
      ? buildProgramReview({ cycle, data: current.data, workoutProgram, programStartDate, actualCurrentWeek })
      : null),
    [current.status, current.data, cycle, workoutProgram, programStartDate, actualCurrentWeek],
  );
  const actions = useMemo(
    () => describeReviewActions({ cycle, actualCurrentWeek, isOwner }),
    [cycle, actualCurrentWeek, isOwner],
  );

  const cyclesRef = useRef(programCycles);
  cyclesRef.current = programCycles;
  const markedRef = useRef(new Set());
  useEffect(() => {
    if (current.status !== REVIEW_STATUS.READY) return;
    if (!shouldMarkReviewed({ cycle, actualCurrentWeek, isOwner })) return;
    if (markedRef.current.has(cycle.id)) return;
    markedRef.current.add(cycle.id);
    db.markProgramCycleReviewed(cycle.id)
      .then((updated) => {
        applyProgramCycles(cyclesRef.current.map((c) => (c.id === updated.id ? updated : c)));
      })
      .catch((error) => {
        logError(db, {
          category: ErrorCategory.DATABASE,
          message: 'Failed to mark the program as reviewed',
          severity: ErrorSeverity.WARNING,
          userId,
          component: 'useProgramReviewData',
          operation: 'markProgramCycleReviewed',
          originalError: error,
          context: { cycleId: cycle.id },
        });
      });
  }, [current.status, cycle, actualCurrentWeek, isOwner, applyProgramCycles, userId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { status: current.status, header, review, actions, retry };
}
