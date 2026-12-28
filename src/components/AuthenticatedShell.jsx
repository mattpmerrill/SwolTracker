import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from './Toast';
import { useAdmin } from '../hooks/useAdmin';
import { useProgramBuilderLauncher } from '../hooks/useProgramBuilderLauncher';
import { useFirstProgram } from '../hooks/useFirstProgram';
import { useBrowserTimeZone } from '../hooks/useBrowserTimeZone';
import { useExerciseSwap } from '../hooks/useExerciseSwap';
import { useAgentChat } from '../hooks/useAgentChat';
import { useChadChat } from '../hooks/useChadChat';
import { useCheckin } from '../hooks/useCheckin';
import { useBuddyActions } from '../hooks/useBuddyActions';
import { useMaxesActions } from '../hooks/useMaxesActions';
import { useProfileActions } from '../hooks/useProfileActions';
import { useAppNavigation } from '../hooks/useAppNavigation';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { useBlockScores } from '../hooks/useBlockScores';
import { useProgram, useWorkoutLog } from '../contexts';
import { ROUTES, parseCheckinLink } from '../lib/routes';
import { CHECKIN_SHELVED } from '../../shared/checkin-contract';

import { Header, BottomNav } from './Layout';
import ScreenRouter from './ScreenRouter';
import FirstProgramScreen from './FirstProgram/FirstProgramScreen';
import AppModals from './AppModals';
import OfflineSyncBanner from './OfflineSyncBanner';
import PwaInstallHint from './PwaInstallHint';
import EstimatedPrBanner from './Workout/EstimatedPrBanner';
import PushOptInPrompt from './PushOptInPrompt';
import { buildProgramStatus } from '../lib/programOverview';
import { nextProgramStartWeek } from '../lib/programWrapUp';
import { getTodayDayName } from '../utils/date';
import { epleyE1RM, roundToNearestFive, isEstimatedPr, resolveMaxKey, buildStrengthTrends } from '../utils/e1rm';

/**
 * Authenticated app chrome. Tab + settings/admin overlays are URL-driven
 * (see useAppNavigation). Domain state lives in ProgramContext /
 * WorkoutLogContext; this owns social, profile, and remaining modal UI state.
 */
export default function AuthenticatedShell({ authUser, signOut, bundle, onboardedVia = null }) {
  const toast = useToast();
  const { pending: pendingSync, online: syncOnline, blocked: syncBlocked, unsaved: syncUnsaved, busy: syncBusy, setsOnly: syncSetsOnly } = useOfflineSync({ toast, userId: authUser.id });
  const { isAdmin, adminChecked, checkAdmin } = useAdmin(authUser);
  const {
    activeTab,
    setActiveTab,
    showSettings,
    showAdmin,
    openSettings,
    closeSettings,
    openAdmin,
    closeAdmin,
    location,
    navigate,
  } = useAppNavigation();

  const {
    gymId,
    equipment,
    workoutProgram,
    setWorkoutProgram,
    programStartDate,
    currentWeek,
    setCurrentWeek,
    currentDay,
    setCurrentDay,
    actualCurrentWeek,
    programCycles,
    programCyclesLoaded,
    applyProgramCycles,
    cyclePosition,
    addEquipment,
    removeEquipment,
    goToPreviousWeek,
    goToNextWeek,
    goToCurrentWeek,
  } = useProgram();

  const {
    exerciseLog,
    logSet,
    isSetLogged,
    getCompletionPercentage,
    getTotalCompletedWorkouts,
    isWorkoutComplete,
    isWorkoutPartial,
    toggleWorkoutComplete,
    isWorkoutMissed,
    getMissedReason,
    markWorkoutMissed,
    clearWorkoutMissed,
  } = useWorkoutLog();

  const currentUser = authUser.id;

  // Raw logSet (not handleLogSet): block reps are not a 1RM attempt, so no PR check.
  const blockScores = useBlockScores({
    currentUser,
    gymId,
    currentWeek,
    currentDay,
    weekProgram: workoutProgram?.[currentWeek],
    toast,
    logSet,
  });

  const [estimatedPr, setEstimatedPr] = useState(null);
  const prCeilings = useRef({});

  const totalCompletedWorkouts = getTotalCompletedWorkouts();
  const [showPushPrompt, setShowPushPrompt] = useState(false);

  // Offer opt-in push reminders after the 2nd completed workout (once ever).
  useEffect(() => {
    if (totalCompletedWorkouts < 2) return;
    if (localStorage.getItem('swoltracker-push-prompt-shown')) return;
    setShowPushPrompt(true);
  }, [totalCompletedWorkouts]);

  // Estimated-1RM PR detection, wrapped around the logSet write. We compare
  // the set's Epley estimate against the recorded max (and this session's
  // ceiling so a slightly-better set doesn't re-fire). Never auto-saves.
  const handleLogSet = (exerciseIndex, setIndex, data) => {
    // Tapping a logged set un-logs it — never celebrate that.
    const unlogging = isSetLogged(exerciseIndex, setIndex);
    const est = unlogging ? null : epleyE1RM(data.actualWeight, data.actualReps);
    if (est != null) {
      const maxes = profiles[currentUser]?.maxes || {};
      // Key the PR under the existing max's name so a save updates that lift
      // instead of creating a split duplicate ("Bench" vs "Barbell Bench Press").
      const liftKey = resolveMaxKey(data.exerciseName, maxes);
      const currentMax = liftKey ? maxes[liftKey] : null;
      const ceilingKey = liftKey || data.exerciseName;
      const rounded = roundToNearestFive(est);
      // Only celebrate a *meaningful* PR: the estimate must clear the recorded
      // max by the margin and beat this session's ceiling. This keeps routine
      // prescribed work (e.g. 8 @ 85%) from firing every set and ratcheting the
      // recorded max upward — the bug where accepting a PR raised the next set's
      // percentage weight, which produced another "PR", and so on.
      if (isEstimatedPr(est, currentMax, prCeilings.current[ceilingKey])) {
        prCeilings.current[ceilingKey] = rounded;
        setEstimatedPr({ exerciseName: liftKey, estMax: rounded });
      }
    }
    return logSet(exerciseIndex, setIndex, data);
  };

  const [profiles, setProfiles] = useState({});
  const [showProfile, setShowProfile] = useState(false);
  const [showAddEquipment, setShowAddEquipment] = useState(false);
  const [showAddLift, setShowAddLift] = useState(false);
  const [newEquipmentName, setNewEquipmentName] = useState('');
  const [newLiftName, setNewLiftName] = useState('');
  const [newLiftWeight, setNewLiftWeight] = useState('');
  const [editingMax, setEditingMax] = useState(null);
  const [tempMaxValue, setTempMaxValue] = useState('');
  const [selectedReferenceExercise, setSelectedReferenceExercise] = useState('Bench Press');

  const [buddiesSearch, setBuddiesSearch] = useState('');
  const [groupRole, setGroupRole] = useState('independent');
  const [groupMembers, setGroupMembers] = useState([]);
  const [groupLeader, setGroupLeader] = useState(null);
  const [leaderGymId, setLeaderGymId] = useState(null);
  const [groupName, setGroupName] = useState('');
  const [editingGroupName, setEditingGroupName] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [hasAgentKey, setHasAgentKey] = useState(false);

  const agentChat = useAgentChat({ currentUser, toast });
  // Members read the leader's program, so a refresh after a Chad edit must too.
  const programGymId = groupRole === 'member' && leaderGymId ? leaderGymId : gymId;
  const chadChat = useChadChat({ currentUser, programGymId, setWorkoutProgram, applyProgramCycles, toast });
  const checkin = useCheckin({ currentUser, programGymId, setWorkoutProgram, applyProgramCycles, toast, enabled: !CHECKIN_SHELVED });

  // A check-in push opens /workout?checkin=<id> (or ?offer=<id>): refresh, ask the card to scroll
  // into view, and clear the param so a reload or a back tap does not replay it. Navigating to the
  // workout path also makes sure the workout tab is the one showing.
  const { kind: linkKind = null, id: linkId = null } = parseCheckinLink(location.search) || {};
  const { showFromLink } = checkin;
  useEffect(() => {
    if (!linkKind) return;
    showFromLink({ kind: linkKind, id: linkId });
    navigate(ROUTES.workout, { replace: true });
  }, [linkKind, linkId, showFromLink, navigate]);

  // Only the open/close state and the entry arguments live here; the builder itself loads on first open.
  const programBuilder = useProgramBuilderLauncher();
  // Set up but no program yet: this replaces the app until there is one, or until "later".
  const firstProgram = useFirstProgram({
    userId: currentUser,
    bundle,
    workoutProgram,
    actualCurrentWeek,
    programGymId,
    source: onboardedVia,
    openBuilder: programBuilder.open,
    setWorkoutProgram,
    applyProgramCycles,
  });
  const { swapState, requestSwap, clearSwap } = useExerciseSwap({ equipment, currentUser, toast });
  const buddyActions = useBuddyActions({
    currentUser,
    profiles,
    setProfiles,
    groupLeader,
    setGroupLeader,
    setGroupRole,
    setLeaderGymId,
    setWorkoutProgram,
    applyProgramCycles,
    groupMembers,
    setGroupMembers,
    setBuddiesSearch,
    setSearchResults,
    setSearchLoading,
    toast,
  });
  const maxesActions = useMaxesActions({
    currentUser,
    profiles,
    setProfiles,
    workoutProgram,
    setWorkoutProgram,
    currentWeek,
    currentDay,
    gymId,
    clearSwap,
    toast,
    setEditingMax,
    setNewLiftName,
    setNewLiftWeight,
    setShowAddLift,
  });

  const handleSaveEstimatedPr = () => {
    if (!estimatedPr) return;
    const { exerciseName, estMax } = estimatedPr;
    setEstimatedPr(null);
    maxesActions.updateMax(exerciseName, estMax);
  };

  const { handleUpdateProfile, handleUploadAvatar } = useProfileActions({
    authUser,
    currentUser,
    setProfiles,
    toast,
  });

  // Hydrate shell-owned social/profile state from bootstrap bundle.
  useEffect(() => {
    if (!bundle || bundle.kind === 'onboarding') return;
    setProfiles({ [bundle.userId]: bundle.profile });
    setGroupRole(bundle.groupRole);
    setGroupName(bundle.groupName);
    setGroupLeader(bundle.groupLeader);
    setGroupMembers(bundle.groupMembers);
    setLeaderGymId(bundle.leaderGymId);
    agentChat.setHasUnread(bundle.hasUnreadAgentMessages);
    agentChat.setLatestCoachNote(bundle.latestCoachNote);
    setHasAgentKey(bundle.hasAgentKey);
    checkAdmin(bundle.userId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when the bootstrap bundle changes
  }, [bundle, checkAdmin]);

  // Non-admins who deep-link to /admin get bounced once we know capability.
  useEffect(() => {
    if (!adminChecked) return;
    if (showAdmin && !isAdmin) closeAdmin();
  }, [showAdmin, isAdmin, adminChecked, closeAdmin]);

  const user = profiles[currentUser];
  // The browser knows the real time zone; the profile gets it when it has none or only a guess.
  useBrowserTimeZone({ userId: currentUser, profile: bundle?.profile });
  // buildStrengthTrends walks the whole exercise log; keep it off the render
  // path of every unrelated shell update.
  const strengthTrends = useMemo(
    () => buildStrengthTrends(exerciseLog, user?.id, user?.maxes, { limit: Infinity }),
    [exerciseLog, user?.id, user?.maxes],
  );

  // Progress, Settings and the profile all word the program position from this one model, so it is
  // built once per change of its inputs instead of once per surface.
  const userId = user?.id;
  const programStatus = useMemo(() => buildProgramStatus({
    week: actualCurrentWeek,
    cycles: programCycles,
    cyclesLoaded: programCyclesLoaded,
    programStartDate,
    workoutProgram,
    isDayDone: (week, day) => isWorkoutComplete(week, day, userId),
  }), [actualCurrentWeek, programCycles, programCyclesLoaded, programStartDate, workoutProgram, isWorkoutComplete, userId]);

  // Stable on its real inputs: the overview sheet rebuilds its model whenever this changes, and a
  // set tap re-renders the shell without touching any of them.
  const handleSelectWeek = useCallback((week) => {
    if (week === actualCurrentWeek) {
      goToCurrentWeek();
      return;
    }
    setCurrentWeek(week);
    setCurrentDay('Monday');
  }, [actualCurrentWeek, goToCurrentWeek, setCurrentWeek, setCurrentDay]);

  // From the program overview, at any time: a whole program starting at the current week, so the
  // builder offers "This week" or "Next week". No program is named: it follows what was trained last.
  const openProgramBuilder = programBuilder.open;
  const handlePlanProgram = useCallback(
    ({ opener }) => openProgramBuilder(actualCurrentWeek, { opener }),
    [openProgramBuilder, actualCurrentWeek],
  );

  useEffect(() => {
    if (activeTab === 'buddies' && user?.acceptedNotifications?.length > 0) {
      setProfiles((prev) => ({
        ...prev,
        [currentUser]: { ...prev[currentUser], acceptedNotifications: [] },
      }));
    }
  }, [activeTab, currentUser, user?.acceptedNotifications]);

  const handleAddEquipment = async () => {
    const result = await addEquipment(newEquipmentName);
    if (result?.ok) {
      setNewEquipmentName('');
      setShowAddEquipment(false);
    }
  };

  return (
    <div className="min-h-screen bg-ground text-chalk pb-[calc(var(--tabbar-h)+1.5rem)] lg:pl-(--rail-w)">
      <Header
        user={user}
        onSettingsClick={openSettings}
        onProfileClick={() => setShowProfile(true)}
        showCoach={hasAgentKey}
        coachUnread={agentChat.hasUnread}
        onCoachClick={agentChat.open}
        onChadClick={chadChat.open}
      />
      {/* Before main in the document, so on the desktop rail the tabs come ahead of the content. */}
      {!firstProgram.show && <BottomNav activeTab={activeTab} onTabChange={setActiveTab} user={user} />}
      <PwaInstallHint completedWorkoutCount={totalCompletedWorkouts} />

      {/* Screens that need full bleed use -mx-5 against this padding. */}
      <main className="mx-auto w-full max-w-6xl px-5 pt-3 lg:pt-8">
        <OfflineSyncBanner pending={pendingSync} setsOnly={syncSetsOnly} online={syncOnline} blocked={syncBlocked} unsaved={syncUnsaved} busy={syncBusy} />
        {firstProgram.show ? <FirstProgramScreen firstProgram={firstProgram} /> : (
          <ScreenRouter
            activeTab={activeTab}
            workoutProps={{
              workoutProgram,
              currentWeek,
              currentDay,
              actualCurrentWeek,
              programStartDate,
              programCycles,
              programCyclesLoaded,
              cyclePosition,
              user,
              groupRole,
              groupLeader,
              groupMembers,
              gymId,
              completedWorkoutCount: totalCompletedWorkouts,
              onPreviousWeek: goToPreviousWeek,
              onNextWeek: goToNextWeek,
              onDayChange: setCurrentDay,
              onGoToCurrentWeek: goToCurrentWeek,
              // From the program overview: the current week lands on today, any other on its Monday.
              onSelectWeek: handleSelectWeek,
              // The empty week and the week-end card: a short request (one week), as before.
              onGenerateWorkout: programBuilder.open,
              // From the program overview (owner): a whole program from the current week, at any time.
              onPlanProgram: handlePlanProgram,
              // From the program review and the "Program complete" state: a whole program that follows
              // this one, as long as this one was unless the lifter changes it.
              onPlanNextProgram: ({ cycle, review, opener }) => programBuilder.open(
                nextProgramStartWeek({ cycle, actualCurrentWeek }),
                { cycle, review, opener },
              ),
              isSetLogged,
              onLogSet: handleLogSet,
              blockScores,
              onAddMax: maxesActions.openQuickAddMax,
              getCompletionPercentage,
              isWorkoutComplete,
              isWorkoutPartial,
              onToggleWorkoutComplete: toggleWorkoutComplete,
              isWorkoutMissed,
              getMissedReason,
              onMarkMissed: (reason) => markWorkoutMissed(currentWeek, currentDay, reason),
              onClearMissed: () => clearWorkoutMissed(currentWeek, currentDay),
              swapState,
              onRequestSwap: requestSwap,
              onAcceptSwap: maxesActions.acceptSwap,
              onCancelSwap: clearSwap,
              latestCoachNote: agentChat.latestCoachNote,
              onOpenAgentChat: agentChat.open,
              onOpenChad: chadChat.open,
              onTalkToChad: chadChat.openWith,
              checkin,
              hasAgentKey,
              coachHasUnread: agentChat.hasUnread,
              coachSending: agentChat.sending,
              onSendCoachNote: (content) => agentChat.send(content),
            }}
            maxesProps={{
              user,
              editingMax,
              tempMaxValue,
              selectedReferenceExercise,
              onSelectReference: setSelectedReferenceExercise,
              onStartEdit: (lift, weight) => {
                setEditingMax(lift);
                setTempMaxValue(weight.toString());
              },
              onSaveEdit: (lift, val) => maxesActions.updateMax(lift, val),
              onCancelEdit: () => setEditingMax(null),
              onTempValueChange: setTempMaxValue,
              onDeleteLift: maxesActions.deleteLift,
              onOpenAddLift: () => setShowAddLift(true),
            }}
            progressProps={{
              user,
              strengthTrends,
              totalCompletedWorkouts: getTotalCompletedWorkouts(user?.id),
              programStatus,
            }}
            buddiesProps={{
              currentUser,
              user,
              profiles,
              groupRole,
              groupLeader,
              groupMembers,
              groupName,
              editingGroupName,
              buddiesSearch,
              searchResults,
              searchLoading,
              onLeaveGroup: buddyActions.leaveWorkoutGroup,
              onRemoveMember: (id) => buddyActions.removeGroupMember(
                id,
                groupMembers.find((m) => m.member_id === id)?.member_name,
              ),
              onStartEditGroupName: () => setEditingGroupName(true),
              onSaveGroupName: async () => {
                const ok = await handleUpdateProfile({ group_name: groupName });
                if (ok) setEditingGroupName(false);
              },
              onCancelEditGroupName: () => setEditingGroupName(false),
              onGroupNameChange: setGroupName,
              onAcceptInvite: buddyActions.acceptBuddyRequest,
              onDeclineInvite: buddyActions.declineBuddyRequest,
              onSearchChange: (val) => {
                setBuddiesSearch(val);
                if (val.trim()) buddyActions.searchUsersInDb(val);
                else setSearchResults([]);
              },
              onSendInvite: buddyActions.sendBuddyRequest,
              onRemoveBuddy: buddyActions.removeBuddy,
            }}
          />
        )}
      </main>

      {/* Coach Board FAB removed 2026-07-22 — triple entry was clutter.
          Primary surfaces only: Header Bot + workout CoachBoardEntry. */}

      <AppModals
        agentChat={agentChat}
        chad={chadChat}
        settings={{
          isOpen: showSettings,
          groupRole,
          groupLeader,
          currentUser,
          userId: user?.id,
          workoutProgram,
          equipment,
          programStartDate,
          programStatus,
          isAdmin,
          // Shelved check-ins have no settings card (and no status call to ask whether to show one).
          checkin: CHECKIN_SHELVED ? null : {
            status: checkin.status,
            saving: checkin.busy === 'settings',
            onSetEnabled: checkin.setEnabled,
            onRefreshStatus: checkin.refreshStatus,
          },
          onClose: closeSettings,
          onOpenProgramBuilder: programBuilder.open,
          onOpenAdmin: openAdmin,
          onOpenEquipment: () => setShowAddEquipment(true),
          onRemoveEquipment: removeEquipment,
        }}
        equipment={{
          isOpen: showAddEquipment,
          name: newEquipmentName,
          onNameChange: setNewEquipmentName,
          onAdd: handleAddEquipment,
          onClose: () => setShowAddEquipment(false),
        }}
        programBuilder={{
          entry: programBuilder.entry,
          userId: currentUser,
          gymId,
          groupRole,
          profile: profiles[currentUser],
          profiles,
          equipment,
          workoutProgram,
          cycles: programCycles,
          actualCurrentWeek,
          programStartDate,
          // The same call WorkoutScreen makes for its wrap-up decision, so "late in the week" means one thing.
          todayDayName: getTodayDayName(),
          setWorkoutProgram,
          applyProgramCycles,
          setCurrentWeek,
          setCurrentDay,
          toast,
          // Goals and training days are set in the profile; the builder links there when they are missing.
          onOpenProfile: () => setShowProfile(true),
          onClose: programBuilder.close,
        }}
        addLift={{
          isOpen: showAddLift,
          name: newLiftName,
          weight: newLiftWeight,
          onNameChange: setNewLiftName,
          onWeightChange: setNewLiftWeight,
          onAdd: () => maxesActions.addNewLift(newLiftName, newLiftWeight),
          onClose: () => setShowAddLift(false),
        }}
        admin={{ isOpen: showAdmin, onClose: closeAdmin }}
        profile={showProfile ? {
          user,
          authUser,
          onClose: () => setShowProfile(false),
          onUpdateProfile: handleUpdateProfile,
          onLogout: () => { setShowProfile(false); signOut(); },
          onUploadAvatar: handleUploadAvatar,
          equipment,
          programStartDate,
          programStatus,
        } : null}
      />

      <EstimatedPrBanner
        pr={estimatedPr}
        onSave={handleSaveEstimatedPr}
        onDismiss={() => setEstimatedPr(null)}
      />

      {showPushPrompt && <PushOptInPrompt onClose={() => setShowPushPrompt(false)} />}
    </div>
  );
}
