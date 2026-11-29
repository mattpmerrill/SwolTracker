// Cases that pin the two week-program validators to each other: WeekProgramSchema in
// mcp/src/tools/actions.ts (zod 3) and weekProgramSchema in src/lib/programSchema.js (zod 4).
// Both suites run every case and must agree with `valid`, so a limit changed on one side only
// fails a test. Limits are written as literals on purpose: they restate the rule, they do not
// import it. Lives in __tests__ so the MCP build (tsc excludes it) never ships it.

export interface WeekProgramCase {
  name: string;
  week: unknown;
  valid: boolean;
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

type Obj = Record<string, unknown>;

const exercise = (over: Obj = {}): Obj => ({ name: "Barbell Back Squat", sets: 4, reps: "5", ...over });
const rest = (): Obj => ({ focus: "Rest Day", exercises: [] });
const day = (over: Obj = {}): Obj => ({ focus: "Lower", exercises: [exercise()], ...over });
const block = (over: Obj = {}): Obj => ({
  id: "forge",
  type: "amrap",
  title: "Forge",
  time_cap_min: 12,
  exercise_indexes: [0],
  ...over,
});

/** A full week: `monday` replaces Monday, every other day is a rest day. */
const weekWith = (monday: unknown): Obj => ({
  ...Object.fromEntries(DAYS.map((d) => [d, rest()])),
  Monday: monday,
});
const withExercise = (over: Obj): Obj => weekWith(day({ exercises: [exercise(over)] }));
const withBlocks = (blocks: unknown[], exercises: Obj[] = [exercise(), exercise({ name: "Row" }), exercise({ name: "Curl" })]): Obj =>
  weekWith(day({ exercises, blocks }));
const withoutDay = (missing: string): Obj => {
  const week = weekWith(day());
  delete week[missing];
  return week;
};
const text = (n: number): string => "x".repeat(n);

const realisticWeek: Obj = {
  Monday: {
    focus: "Upper Body (Push Focus)",
    coach_notes: "Keep two reps in reserve on the accessories.",
    exercises: [
      { name: "Barbell Bench Press", sets: 4, reps: "5", percentages: [70, 75, 80, 80], muscleGroups: "chest, triceps" },
      { name: "Barbell Row", sets: 4, reps: "8", percentages: null, note: "Pause at the chest" },
      { name: "Lateral Raises", sets: 3, reps: "12-15", weight_lbs: 15 },
    ],
  },
  Tuesday: {
    focus: "Lower Body",
    exercises: [
      { name: "Barbell Back Squat", sets: 3, reps: "3-5", percentages: [75, 80, 85] },
      { name: "Romanian Deadlift", sets: 3, reps: "8" },
    ],
  },
  Wednesday: rest(),
  Thursday: {
    focus: "Conditioning",
    exercises: [
      { name: "Kettlebell Swings", sets: 1, reps: "20" },
      { name: "Box Jumps", sets: 1, reps: "10" },
    ],
    blocks: [{ id: "swing-box", type: "for_time", title: "Swing and jump", time_cap_min: 15, exercise_indexes: [0, 1], rounds: 5 }],
  },
  Friday: { focus: "Upper Body (Pull Focus)", exercises: [{ name: "Pull-Ups", sets: 4, reps: "AMRAP" }] },
  Saturday: rest(),
  Sunday: rest(),
};

export const WEEK_PROGRAM_CASES: WeekProgramCase[] = [
  // Shape of the week
  { name: "realistic full week", week: realisticWeek, valid: true },
  { name: "seven rest days", week: weekWith(rest()), valid: true },
  { name: "rest day shape used by the app ({ focus: 'Rest Day', exercises: [] })", week: weekWith(day({ exercises: [] })), valid: true },
  { name: "empty exercises array without focus", week: weekWith({ exercises: [] }), valid: true },
  ...DAYS.map((d) => ({ name: `missing ${d}`, week: withoutDay(d), valid: false })),
  { name: "day is null", week: weekWith(null), valid: false },
  { name: "day is an array", week: weekWith([]), valid: false },
  { name: "day is a string", week: weekWith("Rest Day"), valid: false },
  { name: "week is an empty object", week: {}, valid: false },
  { name: "week is null", week: null, valid: false },
  { name: "week is an array", week: [], valid: false },
  { name: "week is a string", week: "Monday", valid: false },
  { name: "extra top-level key (Funday)", week: { ...weekWith(day()), Funday: rest() }, valid: false },
  { name: "lowercase day keys instead of Monday to Sunday", week: Object.fromEntries(DAYS.map((d) => [d.toLowerCase(), rest()])), valid: false },
  { name: "wrapped in week1", week: { week1: weekWith(day()) }, valid: false },
  { name: "unknown keys inside day, exercise and block are stripped, not rejected", week: weekWith({ ...day({ surprise: 1 }), exercises: [exercise({ extra: true })], blocks: [block({ extra: 1 })] }), valid: true },

  // Day
  { name: "exercises missing", week: weekWith({ focus: "Push" }), valid: false },
  { name: "exercises is not an array", week: weekWith({ focus: "Push", exercises: "bench" }), valid: false },
  { name: "exercises is null", week: weekWith({ focus: "Push", exercises: null }), valid: false },
  { name: "focus 80 characters", week: weekWith(day({ focus: text(80) })), valid: true },
  { name: "focus 81 characters", week: weekWith(day({ focus: text(81) })), valid: false },
  { name: "focus is a number", week: weekWith(day({ focus: 5 })), valid: false },
  { name: "coach_notes 1500 characters", week: weekWith(day({ coach_notes: text(1500) })), valid: true },
  { name: "coach_notes 1501 characters", week: weekWith(day({ coach_notes: text(1501) })), valid: false },
  { name: "50 exercises", week: weekWith(day({ exercises: Array.from({ length: 50 }, () => exercise()) })), valid: true },
  { name: "51 exercises", week: weekWith(day({ exercises: Array.from({ length: 51 }, () => exercise()) })), valid: false },

  // Exercise
  { name: "name 100 characters", week: withExercise({ name: text(100) }), valid: true },
  { name: "name 101 characters", week: withExercise({ name: text(101) }), valid: false },
  { name: "name empty", week: withExercise({ name: "" }), valid: false },
  { name: "name is only spaces (the MCP schema does not trim)", week: withExercise({ name: "   " }), valid: true },
  { name: "name missing", week: weekWith(day({ exercises: [{ sets: 3, reps: "5" }] })), valid: false },
  { name: "name is a number", week: withExercise({ name: 5 }), valid: false },
  { name: "reps 16 characters", week: withExercise({ reps: text(16) }), valid: true },
  { name: "reps 17 characters", week: withExercise({ reps: text(17) }), valid: false },
  { name: "reps is a 60-character warm-up scheme", week: withExercise({ reps: "5 warmup, 3 warmup, then 1 rep attempts until form breaks" }), valid: false },
  { name: "reps empty", week: withExercise({ reps: "" }), valid: false },
  { name: "reps is a number, not a string", week: withExercise({ reps: 5 }), valid: false },
  { name: "reps missing", week: weekWith(day({ exercises: [{ name: "Squat", sets: 3 }] })), valid: false },
  { name: "reps 16 UTF-16 units of emoji", week: withExercise({ reps: "🏋".repeat(8) }), valid: true },
  { name: "reps 18 UTF-16 units of emoji", week: withExercise({ reps: "🏋".repeat(9) }), valid: false },
  { name: "note 500 UTF-16 units of emoji", week: withExercise({ note: "🏋".repeat(250) }), valid: true },
  { name: "note 502 UTF-16 units of emoji", week: withExercise({ note: "🏋".repeat(251) }), valid: false },
  { name: "sets 1", week: withExercise({ sets: 1 }), valid: true },
  { name: "sets 20", week: withExercise({ sets: 20 }), valid: true },
  { name: "sets 21", week: withExercise({ sets: 21 }), valid: false },
  { name: "sets 0", week: withExercise({ sets: 0 }), valid: false },
  { name: "sets -1", week: withExercise({ sets: -1 }), valid: false },
  { name: "sets 3.5", week: withExercise({ sets: 3.5 }), valid: false },
  { name: "sets is the string '3'", week: withExercise({ sets: "3" }), valid: false },
  { name: "sets missing", week: weekWith(day({ exercises: [{ name: "Squat", reps: "5" }] })), valid: false },
  { name: "percentages null", week: withExercise({ percentages: null }), valid: true },
  { name: "percentages empty list", week: withExercise({ percentages: [] }), valid: true },
  { name: "percentages 1 and 200", week: withExercise({ percentages: [1, 200] }), valid: true },
  { name: "percentages 0", week: withExercise({ percentages: [0] }), valid: false },
  { name: "percentages 201", week: withExercise({ percentages: [201] }), valid: false },
  { name: "percentages 72.5", week: withExercise({ percentages: [72.5] }), valid: false },
  { name: "percentages as strings", week: withExercise({ percentages: ["70"] }), valid: false },
  { name: "percentages is a number", week: withExercise({ percentages: 70 }), valid: false },
  { name: "percentages 20 entries", week: withExercise({ percentages: Array.from({ length: 20 }, () => 70) }), valid: true },
  { name: "percentages 21 entries", week: withExercise({ percentages: Array.from({ length: 21 }, () => 70) }), valid: false },
  { name: "muscleGroups 120 characters", week: withExercise({ muscleGroups: text(120) }), valid: true },
  { name: "muscleGroups 121 characters", week: withExercise({ muscleGroups: text(121) }), valid: false },
  { name: "note 500 characters", week: withExercise({ note: text(500) }), valid: true },
  { name: "note 501 characters", week: withExercise({ note: text(501) }), valid: false },
  { name: "weight_lbs 0", week: withExercise({ weight_lbs: 0 }), valid: true },
  { name: "weight_lbs 2000", week: withExercise({ weight_lbs: 2000 }), valid: true },
  { name: "weight_lbs 2000.5", week: withExercise({ weight_lbs: 2000.5 }), valid: false },
  { name: "weight_lbs -5", week: withExercise({ weight_lbs: -5 }), valid: false },
  { name: "weight_lbs 52.5 (decimals allowed)", week: withExercise({ weight_lbs: 52.5 }), valid: true },
  { name: "weight_lbs is a string", week: withExercise({ weight_lbs: "95" }), valid: false },

  // Blocks
  { name: "block amrap with one exercise", week: withBlocks([block()]), valid: true },
  { name: "block for_time with rounds", week: withBlocks([block({ type: "for_time", rounds: 5 })]), valid: true },
  { name: "block with benchmark", week: withBlocks([block({ benchmark: "fran" })]), valid: true },
  { name: "block with notes 1000 characters", week: withBlocks([block({ notes: text(1000) })]), valid: true },
  { name: "block with notes 1001 characters", week: withBlocks([block({ notes: text(1001) })]), valid: false },
  { name: "block title 60 characters", week: withBlocks([block({ title: text(60) })]), valid: true },
  { name: "block title 61 characters", week: withBlocks([block({ title: text(61) })]), valid: false },
  { name: "block title empty", week: withBlocks([block({ title: "" })]), valid: false },
  { name: "block id 32 characters", week: withBlocks([block({ id: text(32) })]), valid: true },
  { name: "block id 33 characters", week: withBlocks([block({ id: text(33) })]), valid: false },
  { name: "block id empty", week: withBlocks([block({ id: "" })]), valid: false },
  { name: "block id with a capital letter", week: withBlocks([block({ id: "Forge" })]), valid: false },
  { name: "block id with a trailing newline", week: withBlocks([block({ id: "forge\n" })]), valid: false },
  { name: "block id with a space", week: withBlocks([block({ id: "the forge" })]), valid: false },
  { name: "block id with digits and dashes", week: withBlocks([block({ id: "wod-2" })]), valid: true },
  { name: "block benchmark with a capital letter", week: withBlocks([block({ benchmark: "Fran" })]), valid: false },
  { name: "block type not amrap or for_time", week: withBlocks([block({ type: "emom" })]), valid: false },
  { name: "block time cap 1", week: withBlocks([block({ time_cap_min: 1 })]), valid: true },
  { name: "block time cap 90", week: withBlocks([block({ time_cap_min: 90 })]), valid: true },
  { name: "block time cap 91", week: withBlocks([block({ time_cap_min: 91 })]), valid: false },
  { name: "block time cap 0", week: withBlocks([block({ time_cap_min: 0 })]), valid: false },
  { name: "block time cap 12.5", week: withBlocks([block({ time_cap_min: 12.5 })]), valid: false },
  { name: "block time cap missing", week: withBlocks([{ id: "forge", type: "amrap", title: "Forge", exercise_indexes: [0] }]), valid: false },
  { name: "block rounds 100 on for_time", week: withBlocks([block({ type: "for_time", rounds: 100 })]), valid: true },
  { name: "block rounds 101 on for_time", week: withBlocks([block({ type: "for_time", rounds: 101 })]), valid: false },
  { name: "block rounds 0 on for_time", week: withBlocks([block({ type: "for_time", rounds: 0 })]), valid: false },
  { name: "block rounds on an amrap", week: withBlocks([block({ type: "amrap", rounds: 3 })]), valid: false },
  { name: "block exercise_indexes empty", week: withBlocks([block({ exercise_indexes: [] })]), valid: false },
  { name: "block exercise_indexes missing", week: withBlocks([{ id: "forge", type: "amrap", title: "Forge", time_cap_min: 12 }]), valid: false },
  { name: "block exercise_indexes is a number", week: withBlocks([block({ exercise_indexes: 0 })]), valid: false },
  { name: "block exercise_indexes has a string", week: withBlocks([block({ exercise_indexes: ["0"] })]), valid: false },
  { name: "block exercise_indexes has a negative index", week: withBlocks([block({ exercise_indexes: [-1] })]), valid: false },
  { name: "block exercise_indexes has a fraction", week: withBlocks([block({ exercise_indexes: [0.5] })]), valid: false },
  { name: "block exercise_indexes last valid index", week: withBlocks([block({ exercise_indexes: [2] })]), valid: true },
  { name: "block exercise_indexes one past the end", week: withBlocks([block({ exercise_indexes: [3] })]), valid: false },
  { name: "block exercise_indexes listed twice", week: withBlocks([block({ exercise_indexes: [0, 0] })]), valid: false },
  { name: "block exercise_indexes overlap another block", week: withBlocks([block(), block({ id: "second", exercise_indexes: [0, 1] })]), valid: false },
  { name: "two blocks on separate exercises", week: withBlocks([block(), block({ id: "second", exercise_indexes: [1, 2] })]), valid: true },
  { name: "duplicate block ids", week: withBlocks([block(), block({ exercise_indexes: [1] })]), valid: false },
  { name: "block pointing at an exercise of a day with no exercises", week: weekWith(day({ exercises: [], blocks: [block()] })), valid: false },
  {
    name: "50 exercises all in one block",
    week: withBlocks([block({ exercise_indexes: Array.from({ length: 50 }, (_, i) => i) })], Array.from({ length: 50 }, () => exercise())),
    valid: true,
  },
  {
    name: "10 blocks",
    week: withBlocks(
      Array.from({ length: 10 }, (_, i) => block({ id: `b${i}`, exercise_indexes: [i] })),
      Array.from({ length: 10 }, () => exercise()),
    ),
    valid: true,
  },
  {
    name: "11 blocks",
    week: withBlocks(
      Array.from({ length: 11 }, (_, i) => block({ id: `b${i}`, exercise_indexes: [i] })),
      Array.from({ length: 11 }, () => exercise()),
    ),
    valid: false,
  },
  { name: "blocks is not an array", week: withBlocks("forge" as unknown as unknown[]), valid: false },
  { name: "block is null", week: withBlocks([null]), valid: false },
];
