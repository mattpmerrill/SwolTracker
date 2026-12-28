import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOverloadRecommendations } from '../hooks/useOverloadRecommendations';
import {
  shouldPromptWeekEndReview,
  summarizeWeekTraining,
  buildWeekEndNotes,
} from '../lib/programContinuity';
import { getWeekSessionNotes } from '../lib/sessionNotes';
import { buildSquadStatuses } from '../lib/squadStatus';
import { buildProgramStrip } from '../lib/programOverview';
import { getWeekDates, getTodayDayName } from '../utils/date';
import { weekDateRange } from '../utils/programWeekLabel';
import { unlockRestAudio } from '../utils/restCue';
import { buildDaySections } from '../utils/workoutBlocks';
import { dayHasLoggedSet, getCoachNotes } from '../utils/blockScoreEntry';
import { dayBodyKind, noWorkoutView } from '../utils/workoutEmptyState';
import { buildLedger, currentExerciseIndex, isExerciseOpen, isLastOpenSet, programDayName, programToday } from '../utils/sessionView';
import { figureBody } from '../lib/exerciseMotion';
import { REST_BAR_HEIGHT } from '../components/Workout/RestTimer';
import { useExerciseAccordion } from '../components/Workout/useExerciseAccordion';
import { useRevealNextSet } from '../components/Workout/useRevealNextSet';
import StrayTapGuard from '../components/Workout/StrayTapGuard';
import {
  SessionHeading,
  SessionFinish,
  ExerciseCard,
  CoachNotesCard,
  WorkoutBlockCard,
  RestTimer,
  NoWorkoutState,
  RestDayState,
  WeekEndReviewCard,
  SquadStrip,
} from '../components/Workout';
import { ProgramStrip, ProgramWrapUpCard, ProgramCompleteState, ProgramReviewHost } from '../components/Program';
import { useProgramWrapUp } from '../hooks/useProgramWrapUp';
import { useFinishMoment } from '../hooks/useFinishMoment';
import { useProgramReviewLauncher } from '../hooks/useProgramReviewLauncher';
import CoachNoteCard from '../components/AgentChat/CoachNoteCard';
import CoachBoardEntry from '../components/AgentChat/CoachBoardEntry';
import ChadEntry from '../components/Chad/ChadEntry';
import ChadCheckinCard from '../components/Chad/ChadCheckinCard';
import ChadMissedDayCard from '../components/Chad/ChadMissedDayCard';
import { checkinChatSeed } from '../utils/checkinView';
import PostWorkoutCoachPrompt from '../components/AgentChat/PostWorkoutCoachPrompt';

/**
 * Workout tab screen composition
 */
export default function WorkoutScreen({
  workoutProgram,
  currentWeek,
  currentDay,
  actualCurrentWeek,
  programStartDate,
  programCycles = [],
  programCyclesLoaded = false,
  cyclePosition = null,
  user,
  groupRole,
  groupLeader,
  groupMembers = [],
  gymId,
  completedWorkoutCount,
  onPreviousWeek,
  onNextWeek,
  onDayChange,
  onGoToCurrentWeek,
  onSelectWeek,
  onGenerateWorkout,
  onPlanProgram,
  onPlanNextProgram,
  isSetLogged,
  onLogSet,
  blockScores,
  onAddMax,
  getCompletionPercentage,
  isWorkoutComplete,
  isWorkoutPartial,
  onToggleWorkoutComplete,
  isWorkoutMissed,
  getMissedReason,
  onMarkMissed,
  onClearMissed,
  swapState,
  onRequestSwap,
  onAcceptSwap,
  onCancelSwap,
  latestCoachNote,
  onOpenAgentChat,
  onOpenChad,
  onTalkToChad,
  checkin = null,
  hasAgentKey = false,
  coachHasUnread = false,
  coachSending = false,
  onSendCoachNote,
}) {
  const [dismissedWeekEndReview, setDismissedWeekEndReview] = useState(null);
  const [sessionRest, setSessionRest] = useState(null);
  const [skipAsking, setSkipAsking] = useState(false);
  const availableWeeks = Object.keys(workoutProgram || {})
    .map((week) => Number(week))
    .filter((week) => Number.isFinite(week))
    .sort((a, b) => a - b);
  const minAvailableWeek = availableWeeks[0] || 1;
  const maxAvailableWeek = availableWeeks[availableWeeks.length - 1] || actualCurrentWeek;

  const weekDates = getWeekDates(programStartDate, currentWeek);
  const todayWorkout = workoutProgram[currentWeek]?.[currentDay];
  const hasWorkoutProgrammed = workoutProgram[currentWeek] !== undefined;
  const dayBody = dayBodyKind({ hasWorkoutProgrammed, todayWorkout });
  const coachNotes = getCoachNotes(todayWorkout);
  const daySections = useMemo(() => buildDaySections(todayWorkout), [todayWorkout]);
  const todayDayName = getTodayDayName();
  // "Today" in the strip and the overview follows the program clock, which also numbers the week, so
  // a day is never marked today and past at once.
  const clockDayName = programDayName(user?.timezone);
  const clockDate = programToday(user?.timezone);
  const isViewingToday = currentWeek === actualCurrentWeek && currentDay === clockDayName;
  const dayComplete = user?.id
    ? isWorkoutComplete(currentWeek, currentDay, user.id)
    : false;

  const finishMoment = useFinishMoment(
    `${currentWeek}-${currentDay}`,
    (fillMissing) => onToggleWorkoutComplete(currentWeek, currentDay, fillMissing),
  );

  const nextProgramWeek = actualCurrentWeek + 1;

  const {
    byExercise: overloadByExercise,
    lastByExercise,
    count: overloadCount,
  } = useOverloadRecommendations({
    userId: user?.id,
    gymId,
    currentWeek: actualCurrentWeek,
    refreshKey: completedWorkoutCount,
  });
  const weekEndSummary = useMemo(() => {
    if (!user?.id || !workoutProgram?.[actualCurrentWeek]) return null;
    return summarizeWeekTraining({
      weekProgram: workoutProgram[actualCurrentWeek],
      weekNumber: actualCurrentWeek,
      userId: user?.id,
      isWorkoutComplete,
      isWorkoutMissed,
    });
  }, [user?.id, workoutProgram, actualCurrentWeek, isWorkoutComplete, isWorkoutMissed]);

  const viewedWeek = useMemo(() => summarizeWeekTraining({
    weekProgram: workoutProgram?.[currentWeek],
    weekNumber: currentWeek,
    userId: user?.id,
    isWorkoutComplete,
    isWorkoutMissed,
  }), [workoutProgram, currentWeek, user?.id, isWorkoutComplete, isWorkoutMissed]);

  const showWeekEndReview = useMemo(() => {
    if (dismissedWeekEndReview === nextProgramWeek) return false;
    // Surface on current-week view so it doesn't interrupt history browsing
    if (currentWeek !== actualCurrentWeek) return false;
    return shouldPromptWeekEndReview({
      workoutProgram,
      actualCurrentWeek,
      todayDayName,
      userId: user?.id,
      groupRole,
      isWorkoutComplete,
      isWorkoutMissed,
      cyclesLoaded: programCyclesLoaded,
      cyclePosition,
    });
  }, [
    programCyclesLoaded,
    cyclePosition,
    dismissedWeekEndReview,
    nextProgramWeek,
    currentWeek,
    actualCurrentWeek,
    workoutProgram,
    todayDayName,
    user?.id,
    groupRole,
    isWorkoutComplete,
    isWorkoutMissed,
  ]);

  const [weekSessionNotes, setWeekSessionNotes] = useState([]);

  useEffect(() => {
    let active = true;
    getWeekSessionNotes(actualCurrentWeek, user?.id).then((rows) => {
      if (active) setWeekSessionNotes(rows);
    });
    return () => { active = false; };
  }, [actualCurrentWeek, user?.id]);

  const weekEndNotes = useMemo(() => {
    if (!weekEndSummary) return '';
    return buildWeekEndNotes({
      summary: weekEndSummary,
      weekNumber: actualCurrentWeek,
      userId: user?.id,
      getMissedReason,
      overloadCount,
      sessionNotes: weekSessionNotes,
    });
  }, [weekEndSummary, actualCurrentWeek, user?.id, getMissedReason, overloadCount, weekSessionNotes]);

  const squad = useMemo(() => {
    if (!isViewingToday) return [];
    return buildSquadStatuses({
      currentUserId: user?.id,
      userName: user?.display_name || user?.name,
      groupRole,
      groupLeader,
      groupMembers,
      week: actualCurrentWeek,
      day: clockDayName,
      isWorkoutComplete,
      isWorkoutMissed,
    });
  }, [
    isViewingToday,
    user?.id,
    user?.display_name,
    user?.name,
    groupRole,
    groupLeader,
    groupMembers,
    actualCurrentWeek,
    clockDayName,
    isWorkoutComplete,
    isWorkoutMissed,
  ]);

  // These depend on completions only, never on the set log, so tapping a set leaves their identity
  // (and the strip model memoized on them below) alone.
  const isDayDone = useCallback(
    (week, day) => isWorkoutComplete(week, day, user?.id),
    [isWorkoutComplete, user?.id],
  );
  const isDayMissed = useCallback(
    (week, day) => isWorkoutMissed(week, day, user?.id),
    [isWorkoutMissed, user?.id],
  );
  const isDayPartial = useCallback(
    (week, day) => Boolean(isWorkoutPartial?.(week, day, user?.id)),
    [isWorkoutPartial, user?.id],
  );
  // For a past day that was never finished: sets logged on it make it part done, not "not logged".
  const hasDayLogs = useCallback(
    (week, day) => getCompletionPercentage(week, day, user?.id) > 0,
    [getCompletionPercentage, user?.id],
  );

  const isOwner = groupRole !== 'member';
  const wrapUp = useProgramWrapUp({
    cyclesLoaded: programCyclesLoaded,
    cyclePosition,
    weekSummary: weekEndSummary,
    todayDayName,
    isOwner,
    actualCurrentWeek,
    workoutProgram,
    programStartDate,
    isDayDone,
  });
  const programReview = useProgramReviewLauncher();
  const onWrapUpCycle = wrapUp.decision.cycle;
  const planNextFromReview = (payload) => {
    // The builder opens next and takes focus itself, so the review does not give it back; it hands the
    // button that opened the review to the builder, which returns focus there when it closes.
    const opener = programReview.close({ restoreFocus: false });
    onPlanNextProgram?.({ ...payload, opener });
  };
  const isViewingCurrentWeek = currentWeek === actualCurrentWeek;

  const programStrip = useMemo(() => buildProgramStrip({
    week: currentWeek,
    actualCurrentWeek,
    cycles: programCycles,
    cyclesLoaded: programCyclesLoaded,
    programStartDate,
    workoutProgram,
    isDayDone,
    viewedDay: currentDay,
    isViewingToday,
    isOwner,
  }), [
    currentWeek,
    actualCurrentWeek,
    programCycles,
    programCyclesLoaded,
    programStartDate,
    workoutProgram,
    isDayDone,
    currentDay,
    isViewingToday,
    isOwner,
  ]);

  // A fresh object on every render would hand the open sheet new props on every set tap; it only
  // needs a new one when something it shows changes.
  const overview = useMemo(() => ({
    workoutProgram,
    cycles: programCycles,
    cyclesLoaded: programCyclesLoaded,
    actualCurrentWeek,
    programStartDate,
    isDayDone,
    isDayMissed,
    isDayPartial,
    hasDayLogs,
    todayDayName: clockDayName,
    todayDate: clockDate,
    isOwner,
    onSelectWeek,
    onReviewProgram: programReview.open,
    // The owner's way to plan a whole program from the sheet; a member gets a note instead.
    onPlanProgram: (opener) => onPlanProgram?.({ opener }),
  }), [
    workoutProgram,
    programCycles,
    programCyclesLoaded,
    actualCurrentWeek,
    programStartDate,
    isDayDone,
    isDayMissed,
    isDayPartial,
    hasDayLogs,
    clockDayName,
    clockDate,
    isOwner,
    onSelectWeek,
    programReview.open,
    onPlanProgram,
  ]);

  const handleAskCoachForNextWeek = async () => {
    const body = weekEndNotes
      ? `Week-end review — please plan Week ${nextProgramWeek}.\n\n${weekEndNotes}`
      : `Week-end review — please plan Week ${nextProgramWeek}.`;
    const ok = await onSendCoachNote?.(body);
    onOpenAgentChat?.();
    if (ok !== false) setDismissedWeekEndReview(nextProgramWeek);
  };

  const handleRestStart = (payload) => {
    // Nothing left to rest for. A block still to do is not in the set log, so it keeps the timer.
    const hasBlock = daySections.some((section) => section.kind === 'block');
    if (!hasBlock && isLastOpenSet(exercises, logged, payload)) {
      setSessionRest(null);
      return;
    }
    unlockRestAudio();
    setNextSetText('');
    setSessionRest({ ...payload, week: currentWeek, day: currentDay, id: Date.now() });
  };

  const rootRef = useRef(null);
  const exercises = todayWorkout?.exercises ?? [];
  const logged = (exerciseIndex, setIndex) => isSetLogged(exerciseIndex, setIndex, user.id);
  // Block movements are scored as a block, so only the plain exercises take part in the accordion.
  const currentIndex = currentExerciseIndex(
    daySections.filter((section) => section.kind !== 'block').map((section) => section.index),
    exercises,
    logged,
  );
  const accordion = useExerciseAccordion({ resetKey: `${currentWeek}-${currentDay}-${dayComplete}`, currentIndex });
  useRevealNextSet({ rest: sessionRest, currentIndex, nodes: accordion.nodes, rootRef });
  const dayMissed = Boolean(todayWorkout && isWorkoutMissed?.(currentWeek, currentDay, user.id));
  const training = dayBody === 'workout';
  const completionPercentage = training ? getCompletionPercentage(currentWeek, currentDay, user.id) : 0;
  const open = training && !dayComplete && !dayMissed;
  // Ember means "do this now", so a completed or skipped day marks no set.
  const ledger = buildLedger(exercises, logged, open ? currentIndex : -1);

  const [nextSetText, setNextSetText] = useState('');
  const restingHere = sessionRest?.week === currentWeek && sessionRest?.day === currentDay;
  // The next set of this exercise; else the next exercise; on another day, what was just done.
  const restNext = !sessionRest ? '' : !restingHere
    ? `After ${sessionRest.exerciseName}, set ${sessionRest.setIndex + 1}`
    : nextSetText || (currentIndex === null ? 'That was the last set' : `Then ${exercises[currentIndex].name}`);

  const session = (
    <>
      {!hasWorkoutProgrammed && wrapUp.complete && isViewingCurrentWeek && (
        <ProgramCompleteState
          model={wrapUp.complete}
          onReview={(opener) => programReview.open(onWrapUpCycle, opener)}
          onPlanNext={(event) => onPlanNextProgram?.({ cycle: onWrapUpCycle, review: null, opener: event?.currentTarget })}
        />
      )}

      {!hasWorkoutProgrammed && !(wrapUp.complete && isViewingCurrentWeek) && (
        <NoWorkoutState
          view={noWorkoutView({
            groupRole,
            hasAnyProgram: availableWeeks.length > 0,
            isViewingCurrentWeek,
            weekRange: weekDateRange(programStartDate, currentWeek),
            groupLeaderName: groupLeader?.name,
          })}
          groupLeaderName={groupLeader?.name}
          onPlanProgram={(event) => onPlanProgram?.({ opener: event?.currentTarget })}
          onPlanWeek={(event) => onGenerateWorkout(currentWeek, { weekCount: 1, opener: event?.currentTarget })}
          onGoToCurrentWeek={onGoToCurrentWeek}
        />
      )}

      {training && (
        <SessionHeading
          key={`${currentWeek}-${currentDay}-heading`}
          currentDay={currentDay}
          isViewingToday={isViewingToday}
          workout={todayWorkout}
          ledger={ledger}
          isWorkoutComplete={dayComplete}
          isWorkoutPartial={isWorkoutPartial?.(currentWeek, currentDay, user.id)}
          isWorkoutMissed={dayMissed}
          missedReason={getMissedReason?.(currentWeek, currentDay, user.id)}
          justFinished={finishMoment.justFinished}
          weekDone={viewedWeek.completedDays.length}
          weekPlanned={viewedWeek.scheduledDays.length}
          canSkip={open && completionPercentage === 0}
          onToggleComplete={finishMoment.reopen}
          onMarkMissed={onMarkMissed}
          onClearMissed={onClearMissed}
          onSkipOpenChange={setSkipAsking}
        />
      )}

      {isViewingToday && squad.length > 0 && (
        <SquadStrip people={squad} dayLabel={clockDayName} />
      )}

      {hasAgentKey && hasWorkoutProgrammed && dayComplete && todayWorkout?.focus !== 'Rest Day' && (
        <PostWorkoutCoachPrompt
          week={currentWeek}
          day={currentDay}
          userId={user?.id}
          focusLabel={todayWorkout?.focus}
          sending={coachSending}
          onSend={onSendCoachNote}
          onOpenFullBoard={onOpenAgentChat}
        />
      )}

      {dayBody !== 'none' && (
        dayBody === 'rest' ? (
          <RestDayState />
        ) : (
          <div className={`motion-safe:transition-opacity ${skipAsking ? 'opacity-40' : ''}`}>
            {coachNotes && (
              <CoachNotesCard
                key={`${currentWeek}-${currentDay}`}
                notes={coachNotes}
                hasLoggedSet={dayHasLoggedSet(
                  todayWorkout?.exercises,
                  (exerciseIndex, setIndex) => isSetLogged(exerciseIndex, setIndex, user.id),
                )}
              />
            )}
            {daySections.map((section) => {
              if (section.kind === 'block') {
                const { block } = section;
                return (
                  <WorkoutBlockCard
                    key={`${currentWeek}-${currentDay}-block-${block.id}`}
                    block={block}
                    movements={section.indexes.map((index) => ({ index, exercise: todayWorkout.exercises[index] }))}
                    score={blockScores?.scoreFor(block.id) ?? null}
                    previous={blockScores?.previousFor(block) ?? null}
                    programStartDate={programStartDate}
                    status={blockScores?.status}
                    historyStatus={blockScores?.historyStatus}
                    onSave={blockScores?.saveScore}
                    onRetry={blockScores?.reload}
                    userId={user?.id}
                    week={currentWeek}
                    day={currentDay}
                  />
                );
              }
              const exIdx = section.index;
              const exercise = todayWorkout.exercises[exIdx];
              const isOpen = isExerciseOpen({
                index: exIdx,
                currentIndex,
                manual: accordion.manual,
                dayComplete,
                hasAlternative: Boolean(swapState?.exerciseIndex === exIdx && swapState?.alternative),
              });
              return (
                <ExerciseCard
                  isOpen={isOpen}
                  onToggleOpen={(event) => accordion.toggle(exIdx, isOpen, event)}
                  admitLogTap={accordion.admitLogTap}
                  isCurrent={open && exIdx === currentIndex}
                  isSkipped={dayMissed}
                  onFinished={accordion.finish}
                  isResting={restingHere && sessionRest?.exerciseIndex === exIdx}
                  onNextLabel={setNextSetText}
                  body={figureBody(user)}
                  nodeRef={accordion.nodeRef(exIdx)}
                  key={`${currentWeek}-${currentDay}-${exIdx}-${exercise.name}`}
                  exercise={exercise}
                  exerciseIndex={exIdx}
                  currentWeek={currentWeek}
                  currentDay={currentDay}
                  userMaxes={user?.maxes}
                  overloadRecommendation={overloadByExercise[exercise.name.toLowerCase()]}
                  lastAvgReps={lastByExercise[exercise.name.toLowerCase()]?.avg_actual_reps}
                  isWorkoutComplete={isWorkoutComplete(currentWeek, currentDay, user.id)}
                  isSetLogged={(exerciseIndex, setIndex) => isSetLogged(exerciseIndex, setIndex, user.id)}
                  onLogSet={onLogSet}
                  onAddMax={onAddMax}
                  onRestStart={handleRestStart}
                  swapState={swapState}
                  onRequestSwap={onRequestSwap}
                  onAcceptSwap={onAcceptSwap}
                  onCancelSwap={onCancelSwap}
                />
              );
            })}
          </div>
        )
      )}

      {open && completionPercentage > 0 && (
        <SessionFinish
          key={`${currentWeek}-${currentDay}-finish`}
          ledger={ledger}
          completionPercentage={completionPercentage}
          onToggleComplete={(fillMissing) => {
            setSessionRest(null);
            finishMoment.finish(fillMissing);
          }}
          onMarkMissed={onMarkMissed}
          admitTap={accordion.admitFinishTap}
        />
      )}
    </>
  );

  // The open check-in and the missed-day offer wait on a decision, so they go first. A decided
  // check-in is only a result, and sits down beside the Chad entry.
  const checkinCard = checkin?.checkin && (
    <ChadCheckinCard
      view={checkin.checkin}
      busy={checkin.busy}
      error={checkin.error}
      focused={checkin.focusId === checkin.checkin.id}
      onDecide={(acceptIds) => checkin.decide(checkin.checkin.id, acceptIds)}
      onTalk={() => onTalkToChad?.(checkinChatSeed(checkin.checkin))}
      onDismiss={() => checkin.dismissResult(checkin.checkin.id)}
      onFocusHandled={checkin.clearFocus}
    />
  );

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-[480px] -mt-3">
      <ProgramStrip
        strip={programStrip}
        currentWeek={currentWeek}
        currentDay={currentDay}
        actualCurrentWeek={actualCurrentWeek}
        weekDates={weekDates}
        isViewingToday={isViewingToday}
        todayDayName={clockDayName}
        todayDate={clockDate}
        programStartDate={programStartDate}
        minAvailableWeek={minAvailableWeek}
        maxAvailableWeek={maxAvailableWeek}
        onPreviousWeek={onPreviousWeek}
        onNextWeek={onNextWeek}
        onDayChange={onDayChange}
        onGoToCurrentWeek={onGoToCurrentWeek}
        isWorkoutComplete={isWorkoutComplete}
        isWorkoutPartial={isWorkoutPartial}
        isWorkoutMissed={isWorkoutMissed}
        getCompletionPercentage={getCompletionPercentage}
        workoutProgram={workoutProgram}
        userId={user?.id}
        overview={overview}
      />

      {checkin?.checkin?.open && <div className="mb-4">{checkinCard}</div>}
      {checkin?.offer && (
        <div className="mb-4">
          <ChadMissedDayCard
            view={checkin.offer}
            busy={checkin.busy}
            error={checkin.error}
            focused={checkin.focusId === checkin.offer.id}
            onAnswer={(accept) => checkin.answerOffer(checkin.offer.id, accept)}
            onFocusHandled={checkin.clearFocus}
          />
        </div>
      )}

      {session}

      <StrayTapGuard admitTap={accordion.admitFinishTap}>
        {wrapUp.card && isViewingCurrentWeek && (
          <div className="mt-6">
            <ProgramWrapUpCard
              model={wrapUp.card}
              onReview={(opener) => programReview.open(onWrapUpCycle, opener)}
            />
          </div>
        )}

        {showWeekEndReview && weekEndSummary && (
          <div className="mt-6">
            <WeekEndReviewCard
              nextWeekRange={weekDateRange(programStartDate, nextProgramWeek)}
              summary={weekEndSummary}
              overloadCount={overloadCount}
              hasAgentKey={hasAgentKey}
              onReviewAndGenerate={(event) => onGenerateWorkout(nextProgramWeek, {
                weekCount: 1,
                notes: weekEndNotes,
                opener: event?.currentTarget,
              })}
              onAskCoach={handleAskCoachForNextWeek}
              onDismiss={() => setDismissedWeekEndReview(nextProgramWeek)}
            />
          </div>
        )}

        {checkin?.checkin && !checkin.checkin.open && (
          <div className="mt-4">
            {checkinCard}
          </div>
        )}
        <div className="mt-8">
          <ChadEntry onOpen={onOpenChad} />
          {hasAgentKey && (
            <CoachBoardEntry
              hasUnread={coachHasUnread}
              hasLatestNote={!!latestCoachNote}
              onOpen={onOpenAgentChat}
            />
          )}
          {latestCoachNote && (
            <CoachNoteCard note={latestCoachNote} onOpenChat={onOpenAgentChat} />
          )}
        </div>
      </StrayTapGuard>

      <ProgramReviewHost
        cycleId={programReview.cycleId}
        cycles={programCycles}
        userId={user?.id}
        isOwner={isOwner}
        onPlanNext={planNextFromReview}
        onClose={programReview.close}
      />

      {sessionRest && (
        <>
          {/* Room to scroll the last set clear of the docked timer. */}
          <div aria-hidden="true" style={{ height: REST_BAR_HEIGHT }} />
          <RestTimer
            key={sessionRest.id}
            restSeconds={sessionRest.restSeconds}
            next={restNext}
            anchorRef={rootRef}
            onDismiss={() => setSessionRest(null)}
          />
        </>
      )}
    </div>
  );
}
