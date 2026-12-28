/**
 * A small server and browser for the write tests. The real logs repository talks to a fake Supabase
 * client; every request waits until the test answers it, in whatever order and way it chooses.
 */
import { createLogsRepo } from '../lib/repositories/logs';
import { getExerciseLogKey } from '../utils/workout';

export const USER = 'u1';
export const GYM = 'g1';
export const WEEK = 2;
export const DAYS = ['Monday', 'Tuesday'];
export const PLANNED = 185;
/** WEEK is this week; the one before it is older than what a tab holds when it opens. */
export const WEEKS = [WEEK - 1, WEEK];

export const programWith = (reps) => Object.fromEntries(WEEKS.map((week) => [week, Object.fromEntries(DAYS.map((day) => [day, {
  focus: 'Push',
  exercises: [{ name: 'Bench', sets: 3, reps, weight_lbs: PLANNED }],
}]))]));
export const PROGRAM = programWith(5);
const SLOTS = [0, 1, 2];

// Table keys: a day of this week is just its name, one of another week carries the number.
const keyOf = (week, rest) => (Number(week) === WEEK ? rest : `${week}:${rest}`);
const partsOf = (key) => {
  const [week, rest] = key.includes(':') ? key.split(':') : [WEEK, key];
  const [day, slot] = rest.split('|');
  return { week: Number(week), day, slot: Number(slot) };
};

const ANSWERS = {
  ok: { apply: true, response: null },
  // The server took it earlier and the reply is only now being heard.
  applied: { apply: false, response: null },
  refuse: { apply: false, response: { error: { message: 'denied', code: '42501' }, status: 403 } },
  lost: { apply: false, response: { error: { message: 'TypeError: Failed to fetch' }, status: 0 } },
  lostAfter: { apply: true, response: { error: { message: 'TypeError: Failed to fetch' }, status: 0 } },
  auth: { apply: false, response: { error: { message: 'JWT expired', code: 'PGRST301' }, status: 401 } },
  busy: { apply: false, response: { error: { message: 'upstream unavailable' }, status: 503 } },
};

export function createServer() {
  const rows = new Map();
  const completions = new Map();
  const skips = new Map();
  const pending = [];
  const history = [];
  const server = { rows, completions, skips, pending, history, sessionExpired: false, from: null, onApply: null, onRequest: null };

  const dayOf = (values) => keyOf(values.week_number ?? WEEK, values.day_name);
  const applyUpsert = (table, p, request) => {
    if (table === 'workout_logs') {
      const key = `${dayOf(p)}|${p.set_index}`;
      server.onApply?.({ table, key, row: p, before: rows.get(key), request });
      rows.set(key, { completed: p.completed, weight: p.actual_weight, reps: p.actual_reps });
    } else if (table === 'workout_completions') {
      server.onApply?.({ table, key: dayOf(p), row: p, request });
      completions.set(dayOf(p), { type: p.completion_type, logged: p.logged_sets });
    } else {
      server.onApply?.({ table, key: dayOf(p), row: p, request });
      skips.set(dayOf(p), p.reason);
    }
  };
  const applyDelete = (table, filters, request) => {
    server.onApply?.({ table, key: dayOf(filters), row: filters, request, deleted: true });
    (table === 'workout_completions' ? completions : skips).delete(dayOf(filters));
  };
  /** A change made on another device: no request from any tab here. */
  server.device = (week, day, slot, completed, weight, reps) => applyUpsert('workout_logs', {
    week_number: week, day_name: day, set_index: slot, completed, actual_weight: weight, actual_reps: reps,
  }, null);

  server.from = (table) => {
    // Taken when the request is made, so a reply can be matched to the tab that asked.
    const { owner, presser } = server;
    const request = { table, kind: null, values: {}, signal: null, owner, presser };
    const builder = {
      upsert(payload) { request.kind = 'upsert'; request.values = payload; return builder; },
      delete() { request.kind = 'delete'; return builder; },
      eq(column, value) { request.values[column] = value; return builder; },
      select: () => builder,
      single: () => builder,
      abortSignal(signal) { request.signal = signal; return builder; },
      then(resolve, reject) {
        return new Promise((done) => {
          request.name = describe(request);
          request.apply = () => {
            history.push(request.name);
            if (request.kind === 'upsert') applyUpsert(table, request.values, request);
            else applyDelete(table, request.values, request);
          };
          request.settle = (how = 'ok') => {
            const index = pending.indexOf(request);
            if (index >= 0) pending.splice(index, 1);
            const answer = ANSWERS[how];
            if (answer.apply) request.apply();
            done(answer.response ?? { data: { id: 1 }, error: null, status: 200 });
          };
          request.drop = (applied = false) => {
            const index = pending.indexOf(request);
            if (index >= 0) pending.splice(index, 1);
            if (applied) request.apply();
          };
          // As fetch does: a request whose signal has already aborted never leaves.
          if (request.signal?.aborted) {
            done(ANSWERS.lost.response);
            return;
          }
          pending.push(request);
          server.onRequest?.(request);
        }).then(resolve, reject);
      },
    };
    return builder;
  };

  server.transport = {
    from: (table) => server.from(table),
    auth: {
      refreshSession: async () => (server.sessionExpired
        ? { error: { message: 'Invalid Refresh Token', status: 401 } }
        : { error: null }),
    },
  };
  server.db = {
    ...createLogsRepo(server.transport),
    logError: async () => 'err',
    getWorkoutLogsInWeekRange: async (_gym, from, to) => server.logRows(from, to ?? Infinity),
    getDayStates: async () => server.dayStates(),
  };

  /** What the server holds for a day, in the same shape as a screen. */
  server.day = (day, week = WEEK) => ({
    sets: SLOTS.map((slot) => {
      const row = rows.get(keyOf(week, `${day}|${slot}`));
      return row?.completed ? row.weight : null;
    }),
    done: completions.get(keyOf(week, day))?.type ?? null,
    skipped: skips.has(keyOf(week, day)),
  });

  /** A set that was saved before the page opened. */
  server.seed = (day, slot, weight) => rows.set(`${day}|${slot}`, { completed: true, weight });

  /** The set logs of weeks `from` to `to`, as the table holds them. */
  server.logRows = (from = 1, to = Infinity) => [...rows]
    .map(([key, row]) => ({ ...partsOf(key), row }))
    .filter(({ week }) => week >= from && week <= to)
    .map(({ week, day, slot, row }) => ({
      user_id: USER, week_number: week, day_name: day, exercise_index: 0, set_index: slot,
      completed: row.completed, actual_weight: row.weight, actual_reps: row.reps ?? 5, exercise_name: 'Bench',
    }));

  /** The completion and skipped-day rows, as the tables hold them. */
  server.dayStates = () => {
    const row = (key) => {
      const { week, day } = partsOf(key);
      return { user_id: USER, week_number: week, day_name: day };
    };
    return {
      completions: [...completions].map(([key, c]) => ({ ...row(key), completion_type: c.type, logged_sets: c.logged })),
      missed: [...skips].map(([key, reason]) => ({ ...row(key), reason })),
    };
  };

  server.snapshot = (from = 1) => {
    const exerciseLog = {};
    for (const [key, row] of rows) {
      const { week, day, slot } = partsOf(key);
      if (week < from) continue;
      exerciseLog[getExerciseLogKey(USER, week, day, 0, slot)] = {
        completed: row.completed, actualWeight: row.weight, actualReps: row.reps ?? 5, exerciseName: 'Bench',
      };
    }
    const completedWorkouts = {};
    for (const [key, c] of completions) {
      const { week, day } = partsOf(key);
      completedWorkouts[`${USER}-${week}-${day}`] = { type: c.type, loggedSets: c.logged };
    }
    const missedWorkouts = {};
    for (const [key, reason] of skips) {
      const { week, day } = partsOf(key);
      missedWorkouts[`${USER}-${week}-${day}`] = { reason };
    }
    return { exerciseLog, completedWorkouts, missedWorkouts };
  };

  return server;
}

function describe({ table, kind, values }) {
  if (table === 'workout_logs') return `${values.completed ? 'set' : 'unset'}:${values.day_name}:${values.set_index}@${values.actual_weight}`;
  if (table === 'workout_completions') return `${kind === 'delete' ? 'reopen' : values.completion_type}:${values.day_name}`;
  return `${kind === 'delete' ? 'unskip' : 'skip'}:${values.day_name}`;
}

export const tapData = (weight = PLANNED) => ({
  exerciseName: 'Bench', prescribedWeight: PLANNED, actualWeight: weight, prescribedReps: 5, actualReps: 5,
});

/** What a lifter sees for a day in one tab. */
export function screenOf(hook, day, week = WEEK) {
  return {
    sets: SLOTS.map((slot) => {
      const entry = hook.exerciseLog[getExerciseLogKey(USER, week, day, 0, slot)];
      return entry?.completed ? entry.actualWeight : null;
    }),
    done: hook.completedWorkouts[`${USER}-${week}-${day}`]?.type ?? null,
    skipped: Boolean(hook.missedWorkouts[`${USER}-${week}-${day}`]),
  };
}

/** localStorage with the two ways it can stop working. `onWrite` tells the other tabs. */
export function createStorage(onWrite = () => {}) {
  const map = new Map();
  const storage = {
    mode: 'ok',
    map,
    get length() { if (storage.mode === 'blocked') throw new Error('SecurityError'); return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { if (storage.mode === 'blocked') throw new Error('SecurityError'); return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      // A full store still takes a value no bigger than the one it replaces.
      const grows = !map.has(k) || String(v).length > map.get(k).length;
      // 'tight': only the live version's one array (and its probe) still fit.
      const squeezed = storage.mode === 'tight' && !['swoltracker-offline-queue', '__storage_test__'].includes(k);
      if (storage.mode === 'blocked' || squeezed || (storage.mode === 'full' && grows)) throw new Error('QuotaExceededError');
      map.set(k, String(v));
      onWrite(k);
    },
    removeItem(k) {
      if (storage.mode === 'blocked') throw new Error('SecurityError');
      if (map.delete(k)) onWrite(k);
    },
    clear() {
      map.clear();
      onWrite(null);
    },
  };
  return storage;
}

/** navigator.locks, as far as `ifAvailable` requests go. */
export function createLocks() {
  const held = new Map();
  return {
    held,
    forTab: (tab) => ({
      async request(name, _options, run) {
        if (held.has(name)) return run(null);
        held.set(name, tab);
        try {
          return await run({ name });
        } finally {
          if (held.get(name) === tab) held.delete(name);
        }
      },
    }),
    /** A closed tab gives its locks back. */
    release(tab) {
      for (const [name, owner] of held) if (owner === tab) held.delete(name);
    },
  };
}
