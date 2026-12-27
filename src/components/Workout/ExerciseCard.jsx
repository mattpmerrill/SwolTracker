import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Loader2, ChevronDown, Play } from 'lucide-react';
import SetRow from './SetRow';
import { useLatest } from './useExerciseAccordion';
import ClampedNote from './ClampedNote';
import { resolveLoggedReps } from '../../utils/workout';
import { isBodyweightMovement, mergeNewMaxes, resolvePrescribedWeight, setWeightFieldState } from '../../utils/setWeight';
import { applyWeightCascade, overrideStorageKey } from '../../utils/weightOverrides';
import { getRestSeconds } from '../../utils/restCue';
import { getItem, setItem } from '../../utils/storage';
import { coachingLine, nextSetLabel, prescriptionLine, splitMuscles } from '../../utils/exerciseView';
import ExerciseFigure from '../Exercise/ExerciseFigure';
import { figureCaption } from '../Exercise/shownAs';
import { findMotion } from '../../lib/exerciseMotion';
import Button from '../ui/Button';
import DayMark from '../ui/DayMark';
import IconButton from '../ui/IconButton';
import { FOCUS_RING } from '../ui/styles';

import ExerciseDemoSheet from '../Exercise/LazyExerciseDemoSheet';

/**
 * One exercise in the session's accordion. Closed it is a ledger row; open it is the stage (name,
 * muscles, figure), one coaching line and the set rows. It stays mounted while closed, so weight and
 * reps overrides and the day's max snapshot survive. Which one is open is decided by the screen.
 */
export default function ExerciseCard({
  exercise,
  exerciseIndex,
  currentWeek,
  currentDay,
  userMaxes,
  overloadRecommendation,
  isWorkoutComplete,
  isSetLogged,
  onLogSet,
  onAddMax,
  onRestStart,
  swapState,
  onRequestSwap,
  onAcceptSwap,
  onCancelSwap,
  lastAvgReps = null,
  isOpen = true,
  onToggleOpen,
  isCurrent = false,
  isSkipped = false,
  onFinished,
  admitLogTap = () => true,
  isResting = false,
  onNextLabel,
  body = 'male',
  nodeRef,
}) {
  const isSwapping = swapState?.loading && swapState?.exerciseIndex === exerciseIndex;
  const hasAlternative = swapState?.exerciseIndex === exerciseIndex && swapState?.alternative;

  const storageKey = overrideStorageKey('weightOverrides', currentWeek, currentDay, exercise.name);
  const repsStorageKey = overrideStorageKey('repsOverrides', currentWeek, currentDay, exercise.name);
  const [showForm, setShowForm] = useState(false);
  const [missingFigure, setMissingFigure] = useState(null);
  const [weightOverrides, setWeightOverrides] = useState(() => getItem(storageKey) || {});
  const [repsOverrides, setRepsOverrides] = useState(() => getItem(repsStorageKey) || {});

  // Snapshot the maxes used to resolve this day's percentage weights. A mid-workout
  // max change (e.g. accepting an estimated PR) must NOT re-prescribe heavier
  // weights for the sets you haven't done yet — that was the PR/weight feedback loop.
  const [sessionMaxes, setSessionMaxes] = useState(() => userMaxes || {});
  // A lift the lifter records mid-session (in-place Add Max) is let in; one already in the snapshot is not changed.
  useEffect(() => {
    const merged = mergeNewMaxes(sessionMaxes, userMaxes);
    if (merged !== sessionMaxes) setSessionMaxes(merged);
  }, [userMaxes, sessionMaxes]);

  useEffect(() => {
    setItem(storageKey, weightOverrides);
  }, [weightOverrides, storageKey]);

  useEffect(() => {
    setItem(repsStorageKey, repsOverrides);
  }, [repsOverrides, repsStorageKey]);

  const handleWeightChange = useCallback((setIdx, newWeight) => {
    setWeightOverrides((prev) =>
      applyWeightCascade(
        prev,
        setIdx,
        newWeight,
        (i) => isSetLogged(exerciseIndex, i),
        exercise.sets,
      ),
    );
  }, [exerciseIndex, exercise.sets, isSetLogged]);

  const handleRepsChange = useCallback((setIdx, newReps) => {
    setRepsOverrides((prev) =>
      applyWeightCascade(
        prev,
        setIdx,
        newReps,
        (i) => isSetLogged(exerciseIndex, i),
        exercise.sets,
      ),
    );
  }, [exerciseIndex, exercise.sets, isSetLogged]);

  // Count how many sets are logged for this exercise
  const sets = Array.from({ length: exercise.sets }, (_, setIdx) => {
    const percentage = exercise.percentages?.[setIdx];
    const prescribedWeight = resolvePrescribedWeight(exercise, setIdx, sessionMaxes);
    const override = weightOverrides[setIdx] ?? null;
    return {
      percentage,
      prescribedWeight,
      override,
      repsOverride: repsOverrides[setIdx] ?? null,
      actualWeight: override ?? prescribedWeight,
      logged: isSetLogged(exerciseIndex, setIdx),
    };
  });
  const loggedCount = sets.filter((set) => set.logged).length;
  const totalSets = exercise.sets;
  const allDone = totalSets > 0 && loggedCount === totalSets;
  const bodyweight = isBodyweightMovement(exercise);
  const activeSet = sets.findIndex((set) => !set.logged);
  const nextLabel = nextSetLabel({
    index: activeSet,
    weight: sets[activeSet]?.actualWeight,
    reps: sets[activeSet]?.repsOverride ?? exercise.reps,
  });

  // `press` is where and when the set was pressed; a stray second tap writes nothing.
  function handleLogSet(setIdx, press) {
    const set = sets[setIdx];
    const alreadyLogged = isSetLogged(exerciseIndex, setIdx);
    const closesCard = !alreadyLogged && loggedCount + 1 === totalSets;
    const setKey = `${currentWeek}-${currentDay}-${exerciseIndex}-${setIdx}`;
    if (!admitLogTap({ ...press, setKey, index: exerciseIndex, closesCard })) return;
    onLogSet(exerciseIndex, setIdx, {
      exerciseName: exercise.name,
      actualWeight: set.actualWeight,
      prescribedWeight: set.prescribedWeight,
      actualReps: resolveLoggedReps(exercise.reps, set.repsOverride),
      prescribedReps: exercise.reps,
    });
    if (!alreadyLogged && !isWorkoutComplete) {
      onRestStart?.({
        exerciseName: exercise.name,
        exerciseIndex,
        setIndex: setIdx,
        totalSets: exercise.sets,
        restSeconds: getRestSeconds(exercise.reps),
      });
    }
    if (closesCard) onFinished?.(exerciseIndex);
  }
  // Pressing a set commits an open editor first, so the handler has to read the render after that.
  const logSet = useLatest(handleLogSet);

  // The rest timer lives on the screen; the weight it announces (overrides included) lives here.
  useEffect(() => {
    if (isResting) onNextLabel?.(nextLabel);
  }, [isResting, nextLabel, onNextLabel]);

  const coaching = coachingLine(overloadRecommendation);
  const muscles = splitMuscles(exercise.muscleGroups);
  const hasFigure = Boolean(findMotion(exercise.name));
  // Only under a picture that is there.
  const caption = missingFigure === `${exercise.name}|${body}` ? null : figureCaption(exercise.name);
  // A very long name beside the figure would run to seven lines at the full size.
  const longName = hasFigure && exercise.name.length > 28;
  const prescription = prescriptionLine({
    sets: exercise.sets,
    reps: exercise.reps,
    weights: sets.map((set) => set.actualWeight),
  });

  if (!isOpen) {
    return (
      <div ref={nodeRef} className="-mx-5 pl-5 pr-3 border-b border-line">
        <h3>
          <button
            type="button"
            data-exercise-header
            onClick={onToggleOpen}
            aria-expanded={false}
            className={`w-full min-h-[76px] py-2 flex items-center gap-3.5 text-left ${FOCUS_RING}`}
          >
            {hasFigure && (
              <span className="w-[60px] h-[60px] shrink-0 overflow-hidden rounded-thumb bg-raise">
                <ExerciseFigure name={exercise.name} body={body} className="w-full h-full" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className={`block text-base font-semibold leading-snug break-words ${isSkipped ? 'text-ash' : 'text-chalk'}`}>{exercise.name}</span>
              <span className="block text-sm text-ash type-figure break-words">{prescription}</span>
            </span>
            {allDone ? (
              <span className="shrink-0 w-11 flex justify-center">
                <DayMark state="done" className="w-6 h-6" />
                <span className="sr-only">All sets done</span>
              </span>
            ) : loggedCount > 0 ? (
              <span className="shrink-0 text-sm text-ash type-figure">{loggedCount} of {totalSets}</span>
            ) : (
              <span className="shrink-0 w-11 flex justify-center">
                <ChevronDown aria-hidden="true" className="w-5 h-5 text-ash" />
              </span>
            )}
          </button>
        </h3>
      </div>
    );
  }

  const swapButton = !hasAlternative && !isWorkoutComplete && (
    <IconButton
      label="Find alternative exercise"
      title="Find alternative exercise"
      onClick={() => onRequestSwap?.(exercise, exerciseIndex)}
      disabled={isSwapping}
    >
      {isSwapping
        ? <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" />
        : <RefreshCw aria-hidden="true" className="w-5 h-5" />}
    </IconButton>
  );

  return (
    <div ref={nodeRef}>
      <div className={`relative -mx-5 px-5 bg-raise lg:rounded-t-control ${hasFigure ? `${caption ? 'min-h-[208px] sm:min-h-[228px]' : 'min-h-[188px] sm:min-h-[208px]'} flex flex-col pt-3 pb-1` : 'py-3'}`}>
        {hasFigure && (
          <ExerciseFigure name={exercise.name} body={body} onMissing={() => setMissingFigure(`${exercise.name}|${body}`)} className={`absolute right-1 top-1 aspect-square ${longName ? 'w-[170px]' : 'w-[180px] sm:w-[200px]'} ${isSkipped ? 'opacity-40' : ''}`} />
        )}
        <div className={hasFigure ? (longName ? 'w-[52%]' : 'w-[46%]') : 'flex items-start gap-2'}>
          <h3 className="min-w-0 flex-1">
            <button
              type="button"
              data-exercise-header
              onClick={onToggleOpen}
              aria-expanded
              className={`block w-full text-left rounded ${FOCUS_RING}`}
            >
              <span className={`block type-title break-words ${isSkipped ? 'text-ash' : 'text-chalk'} ${longName ? 'text-xl' : 'text-[25px]'}`}>{exercise.name}</span>
              <span className="block mt-1 text-sm leading-snug">
                <span className={`font-semibold ${isSkipped ? 'text-ash' : 'text-ember'} ${hasFigure ? 'block' : 'mr-2'}`}>{muscles.primary}</span>
                <span className="text-ash">{muscles.secondary}</span>
              </span>
            </button>
          </h3>
          {!hasFigure && swapButton && <div className="shrink-0 -mr-2.5 -mt-1.5">{swapButton}</div>}
        </div>
        {hasFigure && (
          <div className="relative mt-auto pt-1 -ml-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowForm(true)}
              aria-haspopup="dialog"
              className={`min-h-11 px-2 inline-flex items-center gap-2 text-sm font-semibold text-chalk rounded-control hover:bg-raise-2 ${FOCUS_RING}`}
            >
              <Play aria-hidden="true" className="w-3.5 h-3.5 fill-current" />
              See the form
            </button>
            {swapButton}
          </div>
        )}
        {/* The extra height above keeps this line clear of the figure's feet. */}
        {hasFigure && caption && <p className="relative pb-1 text-right text-xs text-ash text-pretty">{caption}</p>}
      </div>

      {hasAlternative && (
        <div className="-mx-5 px-5 py-3 border-b border-line">
          <div className="flex items-center gap-3">
            {findMotion(swapState.alternative.name) && (
              <span className="w-24 h-24 shrink-0 overflow-hidden rounded-thumb bg-raise">
                <ExerciseFigure name={swapState.alternative.name} body={body} className="w-full h-full" />
              </span>
            )}
            <div className="min-w-0">
              <p className="text-base font-semibold text-chalk break-words">Swap with: {swapState.alternative.name}</p>
              <p className="text-sm text-ash break-words">{swapState.alternative.muscleGroups}</p>
            </div>
          </div>
          <div className="flex gap-2 mt-3">
            <Button onClick={() => onAcceptSwap?.(exerciseIndex, swapState.alternative)} className="flex-1">Accept</Button>
            <Button variant="quiet" onClick={() => onCancelSwap?.()} className="flex-1">Cancel</Button>
          </div>
        </div>
      )}

      {(exercise.note || coaching) && (
        <div className="-mx-5 px-5 py-2 space-y-1 border-b border-line">
          {exercise.note && <ClampedNote text={exercise.note} lines={2} className={`text-sm ${isSkipped ? 'text-ash' : 'text-chalk'}`} />}
          {coaching && (
            <p className="text-sm text-ash break-words text-pretty line-clamp-3" title={coaching.full || undefined}>
              <span className={`font-semibold ${isSkipped ? 'text-ash' : coaching.tone === 'down' ? 'text-warn' : 'text-chalk'}`}>{coaching.instruction}</span>
              {coaching.reason && ` ${coaching.reason}`}
            </p>
          )}
        </div>
      )}

      <div>
        {sets.map((set, setIdx) => {
          const weightField = setWeightFieldState({
            prescribedWeight: set.prescribedWeight,
            weightOverride: set.override,
            bodyweight,
            percentage: set.percentage,
          });

          return (
            <SetRow
              key={setIdx}
              setIndex={setIdx}
              percentage={set.percentage}
              weightField={weightField}
              prescribedWeight={set.prescribedWeight}
              weightOverride={set.override}
              reps={exercise.reps}
              repsOverride={set.repsOverride}
              isLogged={set.logged}
              isWorkoutComplete={isWorkoutComplete}
              isActive={setIdx === activeSet && !isWorkoutComplete && !isSkipped}
              isNext={isCurrent && setIdx === activeSet && !isWorkoutComplete}
              isOpenSet={setIdx === activeSet && !isWorkoutComplete}
              quiet={isSkipped}
              onLogSet={(press) => logSet.current(setIdx, press)}
              onAddMax={() => onAddMax(exercise.name)}
              onWeightChange={(newWeight) => handleWeightChange(setIdx, newWeight)}
              onRepsChange={(newReps) => handleRepsChange(setIdx, newReps)}
              lastAvgReps={lastAvgReps}
            />
          );
        })}
      </div>

      {showForm && (
        <ExerciseDemoSheet name={exercise.name} body={body} onClose={() => setShowForm(false)} />
      )}
    </div>
  );
}
