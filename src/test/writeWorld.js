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

export const PROGRAM = {
  [WEEK]: Object.fromEntries(DAYS.map((day) => [day, {
    focus: 'Push',
    exercises: [{ name: 'Bench', sets: 3, reps: 5, weight_lbs: PLANNED }],
  }])),
};
const SLOTS = [0, 1, 2];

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

  const dayOf = (values) => values.day_name;
  const applyUpsert = (table, p) => {
    if (table === 'workout_logs') {
      const key = `${dayOf(p)}|${p.set_index}`;
      server.onApply?.({ table, key, row: p, before: rows.get(key) });
      rows.set(key, { completed: p.completed, weight: p.actual_weight });
    } else if (table === 'workout_completions') {
      server.onApply?.({ table, key: dayOf(p), row: p });
      completions.set(dayOf(p), { type: p.completion_type, logged: p.logged_sets });
    } else {
      skips.set(dayOf(p), p.reason);
    }
  };
  const applyDelete = (table, filters) => {
    (table === 'workout_completions' ? completions : skips).delete(dayOf(filters));
  };

  server.from = (table) => {
    // Taken when the request is made, so a reply can be matched to the tab that asked.
    const owner = server.owner;
    const request = { table, kind: null, values: {}, signal: null, owner };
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
            if (request.kind === 'upsert') applyUpsert(table, request.values);
            else applyDelete(table, request.values);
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
  server.db = { ...createLogsRepo(server.transport), logError: async () => 'err' };

  /** What the server holds for a day, in the same shape as a screen. */
  server.day = (day) => ({
    sets: SLOTS.map((slot) => {
      const row = rows.get(`${day}|${slot}`);
      return row?.completed ? row.weight : null;
    }),
    done: completions.get(day)?.type ?? null,
    skipped: skips.has(day),
  });

  /** A set that was saved before the page opened. */
  server.seed = (day, slot, weight) => rows.set(`${day}|${slot}`, { completed: true, weight });

  /** The set logs as the table holds them. */
  server.logRows = () => [...rows].map(([key, row]) => {
    const [day, slot] = key.split('|');
    return {
      user_id: USER, week_number: WEEK, day_name: day, exercise_index: 0, set_index: Number(slot),
      completed: row.completed, actual_weight: row.weight, actual_reps: 5, exercise_name: 'Bench',
    };
  });

  server.snapshot = () => {
    const exerciseLog = {};
    for (const [key, row] of rows) {
      const [day, slot] = key.split('|');
      exerciseLog[getExerciseLogKey(USER, WEEK, day, 0, Number(slot))] = {
        completed: row.completed, actualWeight: row.weight, actualReps: 5, exerciseName: 'Bench',
      };
    }
    const completedWorkouts = {};
    for (const [day, c] of completions) completedWorkouts[`${USER}-${WEEK}-${day}`] = { type: c.type, loggedSets: c.logged };
    const missedWorkouts = {};
    for (const [day, reason] of skips) missedWorkouts[`${USER}-${WEEK}-${day}`] = { reason };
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
export function screenOf(hook, day) {
  return {
    sets: SLOTS.map((slot) => {
      const entry = hook.exerciseLog[getExerciseLogKey(USER, WEEK, day, 0, slot)];
      return entry?.completed ? entry.actualWeight : null;
    }),
    done: hook.completedWorkouts[`${USER}-${WEEK}-${day}`]?.type ?? null,
    skipped: Boolean(hook.missedWorkouts[`${USER}-${WEEK}-${day}`]),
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
      if (storage.mode === 'blocked' || (storage.mode === 'full' && grows)) throw new Error('QuotaExceededError');
      map.set(k, String(v));
      onWrite(k);
    },
    removeItem(k) {
      if (storage.mode === 'blocked') throw new Error('SecurityError');
      if (map.delete(k)) onWrite(k);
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
