import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { db } from '../lib/supabase';
import { useToast } from '../components/Toast';
import { validate, equipmentNameSchema } from '../lib/validation';
import { reportWriteFailure } from '../lib/errorService';
import { defaultEquipment } from '../constants';
import { calculateCurrentWeek, getTodayDayName, isValidTimeZone } from '../utils/date';
import { resolveCyclePosition } from '../../shared/program-cycle';
import { resolveProgramCycles } from '../lib/programCycleState';

const ProgramContext = createContext(null);

/**
 * Program domain: gym, equipment, weekly program, program start, week/day cursor.
 * Hydrates from the bootstrap bundle; equipment writes hit Supabase.
 */
export function ProgramProvider({ children, bundle }) {
  const toast = useToast();
  const [equipment, setEquipment] = useState(defaultEquipment);
  const [workoutProgram, setWorkoutProgram] = useState({});
  const [programStartDate, setProgramStartDate] = useState(() => new Date().toISOString());
  const [currentWeek, setCurrentWeek] = useState(1);
  const [currentDay, setCurrentDay] = useState(getTodayDayName);
  const [gymId, setGymId] = useState(null);
  // `programCyclesLoaded` is false when the read failed (e.g. migration 045 not applied): then an
  // empty list means "unknown", not "no program", and the UI must not claim the latter.
  const [programCycles, setProgramCycles] = useState([]);
  const [programCyclesLoaded, setProgramCyclesLoaded] = useState(false);

  useEffect(() => {
    if (!bundle || bundle.kind === 'onboarding') return;
    setGymId(bundle.gymId);
    if (bundle.equipment) setEquipment(bundle.equipment);
    setProgramStartDate(bundle.programStartDate);
    const loadedZone = typeof bundle.profile?.timezone === 'string' && isValidTimeZone(bundle.profile.timezone)
      ? bundle.profile.timezone
      : undefined;
    setCurrentWeek(loadedZone
      ? calculateCurrentWeek(bundle.programStartDate, { timeZone: loadedZone })
      : bundle.currentWeek);
    if (loadedZone) setCurrentDay(getTodayDayName({ timeZone: loadedZone }));
    setWorkoutProgram(bundle.workoutProgram || {});
    setProgramCycles(bundle.programCycles || []);
    setProgramCyclesLoaded(bundle.programCyclesLoaded === true);
  }, [bundle]);

  // The only way to set cycles from outside (the raw state setters stay private). It sets both
  // facts together, so a reload cannot update the list and leave `programCyclesLoaded` describing
  // an older read. `null` (a failed read) means "unknown", like at bootstrap.
  const applyProgramCycles = useCallback((rows) => {
    const next = resolveProgramCycles(rows);
    setProgramCycles(next.programCycles);
    setProgramCyclesLoaded(next.programCyclesLoaded);
  }, []);

  const profileTimeZone = bundle?.profile?.timezone;
  const timeZone = typeof profileTimeZone === 'string' && isValidTimeZone(profileTimeZone)
    ? profileTimeZone
    : undefined;

  const actualCurrentWeek = useMemo(
    () => calculateCurrentWeek(programStartDate, timeZone ? { timeZone } : undefined),
    [programStartDate, timeZone],
  );

  // After a failed read the list is empty and both resolve to 'none'; callers check
  // programCyclesLoaded to tell that apart from a gym that really has no program.
  const cyclePosition = useMemo(
    () => resolveCyclePosition(programCycles, actualCurrentWeek),
    [programCycles, actualCurrentWeek],
  );
  const viewedCyclePosition = useMemo(
    () => resolveCyclePosition(programCycles, currentWeek),
    [programCycles, currentWeek],
  );

  const maxWeekInProgram = useMemo(
    () => Math.max(
      ...Object.keys(workoutProgram || {}).map(Number).filter(Number.isFinite),
      actualCurrentWeek,
    ),
    [workoutProgram, actualCurrentWeek],
  );

  const addEquipment = useCallback(async (nameInput) => {
    const { success, data: name } = validate(equipmentNameSchema, nameInput);
    if (!success || equipment.includes(name)) return { ok: false, reason: 'invalid' };
    if (!gymId) {
      toast.error('Gym not ready yet. Try again in a moment.');
      return { ok: false, reason: 'no_gym' };
    }

    const previous = equipment;
    setEquipment((prev) => [...prev, name]);

    const saved = await db.addEquipment(gymId, name);
    if (!saved) {
      setEquipment(previous);
      await reportWriteFailure({
        db,
        toast,
        component: 'ProgramContext.jsx',
        operation: 'addEquipment',
        message: `addEquipment failed for ${name}`,
        userMessage: 'Could not save equipment. Try again.',
        context: { gymId, name },
      });
      return { ok: false, reason: 'save_failed' };
    }
    return { ok: true, name };
  }, [equipment, gymId, toast]);

  const removeEquipment = useCallback(async (item) => {
    if (!gymId) {
      toast.error('Gym not ready yet. Try again in a moment.');
      return { ok: false, reason: 'no_gym' };
    }

    const previous = equipment;
    setEquipment((prev) => prev.filter((e) => e !== item));

    const ok = await db.removeEquipment(gymId, item);
    if (ok === false) {
      setEquipment(previous);
      await reportWriteFailure({
        db,
        toast,
        component: 'ProgramContext.jsx',
        operation: 'removeEquipment',
        message: `removeEquipment failed for ${item}`,
        userMessage: 'Could not remove equipment. Try again.',
        context: { gymId, item },
      });
      return { ok: false, reason: 'save_failed' };
    }
    return { ok: true };
  }, [equipment, gymId, toast]);

  const goToPreviousWeek = useCallback(() => {
    setCurrentWeek((w) => Math.max(1, w - 1));
  }, []);

  const goToNextWeek = useCallback(() => {
    setCurrentWeek((w) => Math.min(maxWeekInProgram, w + 1));
  }, [maxWeekInProgram]);

  const goToCurrentWeek = useCallback(() => {
    setCurrentWeek(actualCurrentWeek);
    setCurrentDay(getTodayDayName(timeZone ? { timeZone } : undefined));
  }, [actualCurrentWeek, timeZone]);

  const value = useMemo(() => ({
    gymId,
    setGymId,
    equipment,
    setEquipment,
    workoutProgram,
    setWorkoutProgram,
    programStartDate,
    currentWeek,
    setCurrentWeek,
    currentDay,
    setCurrentDay,
    actualCurrentWeek,
    maxWeekInProgram,
    programCycles,
    programCyclesLoaded,
    applyProgramCycles,
    cyclePosition,
    viewedCyclePosition,
    addEquipment,
    removeEquipment,
    goToPreviousWeek,
    goToNextWeek,
    goToCurrentWeek,
  }), [
    gymId, equipment, workoutProgram, programStartDate, currentWeek, currentDay,
    actualCurrentWeek, maxWeekInProgram, programCycles, programCyclesLoaded,
    applyProgramCycles, cyclePosition, viewedCyclePosition, addEquipment, removeEquipment,
    goToPreviousWeek, goToNextWeek, goToCurrentWeek,
  ]);

  return (
    <ProgramContext.Provider value={value}>
      {children}
    </ProgramContext.Provider>
  );
}

export function useProgram() {
  const ctx = useContext(ProgramContext);
  if (!ctx) {
    throw new Error('useProgram must be used within ProgramProvider');
  }
  return ctx;
}
