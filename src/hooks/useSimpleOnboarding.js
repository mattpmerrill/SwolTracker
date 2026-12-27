import { formatCalendarDate } from '../utils/date';
import { useState } from 'react';
import { canProceed as canProceedFor, compileData } from '../components/SimpleOnboarding/validation';

const SCREENS = ['basics', 'training', 'equipment', 'dates'];
const SAVE_FAILED = 'We could not save your answers. Check your connection and try again. Your answers are still here.';

/**
 * 4-screen grouped onboarding fallback for users without an AI agent.
 * Collects the profile in four screens (basics, training, equipment, dates) and saves it. It does not
 * write a program: `onComplete` leads to the First Program screen, which opens the program builder.
 *
 * @param {object} args
 * @param {{ name?: string, email?: string }} args.user
 * @param {() => void} args.onComplete called once the answers are saved
 * @param {(answers: object) => Promise<{ ok: boolean, message?: string }>} args.onSaveProfile
 */
export function useSimpleOnboarding({ user, onComplete, onSaveProfile }) {
  const [screenIndex, setScreenIndex] = useState(0);

  const [displayName, setDisplayName] = useState(user?.name || user?.email?.split('@')[0] || '');
  const [gender, setGender] = useState('');
  const [age, setAge] = useState(30);
  const [weight, setWeight] = useState(150);
  const [fitnessGoals, setFitnessGoals] = useState([]);
  const [workoutDays, setWorkoutDays] = useState([]);
  const [workoutDuration, setWorkoutDuration] = useState('');
  const [equipment, setEquipment] = useState([]);
  const [workoutLocation, setWorkoutLocation] = useState('');
  const [programStartDate, setProgramStartDate] = useState(() => formatCalendarDate(new Date()));

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);

  const screen = SCREENS[screenIndex];

  const fields = {
    displayName, gender, age, weight,
    fitnessGoals, workoutDays, workoutDuration,
    workoutLocation, equipment, programStartDate,
  };

  const canProceed = () => canProceedFor(screen, fields);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    let result;
    try {
      result = await onSaveProfile(compileData(fields));
    } catch (err) {
      console.error('Simple onboarding save failed:', err);
      result = { ok: false, message: SAVE_FAILED };
    }
    setSaving(false);
    if (!result?.ok) {
      setSaveError(result?.message || SAVE_FAILED);
      return;
    }
    onComplete();
  };

  const handleNext = async () => {
    if (!canProceed() || saving) return;
    if (screen === 'dates') {
      await handleSave();
      return;
    }
    setScreenIndex((i) => Math.min(i + 1, SCREENS.length - 1));
  };

  const handleBack = () => {
    if (screenIndex > 0 && !saving) setScreenIndex((i) => i - 1);
  };

  const toggleGoal = (id) => setFitnessGoals((p) => (p.includes(id) ? p.filter((g) => g !== id) : [...p, id]));
  const toggleDay = (id) => setWorkoutDays((p) => (p.includes(id) ? p.filter((d) => d !== id) : [...p, id]));
  const toggleEquipment = (id) => setEquipment((p) => (p.includes(id) ? p.filter((e) => e !== id) : [...p, id]));

  return {
    screen, screenIndex, totalScreens: SCREENS.length - 1,

    displayName, setDisplayName,
    gender, setGender,
    age, setAge,
    weight, setWeight,
    fitnessGoals, toggleGoal,
    workoutDays, toggleDay,
    workoutDuration, setWorkoutDuration,
    equipment, toggleEquipment,
    workoutLocation, setWorkoutLocation,
    programStartDate, setProgramStartDate,

    saving, saveError,

    canProceed, handleNext, handleBack,
  };
}
