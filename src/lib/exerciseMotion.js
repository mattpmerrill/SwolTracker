/**
 * Which library movement shows a program's exercise, and where its files are (ADR-010).
 *
 * Showing the wrong movement is worse than showing none, so a name matches only exactly: after
 * spelling out DB/KB/BB, plurals and punctuation, it is a movement's own name or one of the
 * hand-written aliases below. No substring or word-overlap matching. `exerciseIdentityKey` in
 * shared/exercises.ts is not used on purpose: its alias table merges lifts that look different
 * (glute bridge and hip thrust, split squat and Bulgarian split squat).
 */
import { MOTION_IDS, MOTION_NAMES, MOTION_VERSION } from './exerciseMotionIndex.js';

/** Id → the other names that mean exactly this movement, or are its everyday default. */
export const MOTION_ALIASES = {
  'barbell-romanian-deadlift': ['romanian deadlift', 'rdl', 'barbell rdl'],
  'barbell-squat': ['barbell back squat', 'back squat', 'squat', 'bb back squat'],
  'front-squat': ['barbell front squat'],
  'barbell-deadlift': ['deadlift', 'conventional deadlift'],
  'barbell-bench-press': ['bench press', 'flat bench press', 'flat barbell bench press'],
  'barbell-incline-bench-press': ['incline bench press', 'incline barbell press'],
  'barbell-close-grip-bench-press': ['close grip bench press'],
  'barbell-overhead-press': ['overhead press', 'ohp', 'military press', 'standing overhead press'],
  'cable-rope-face-pulls': ['face pull', 'cable face pull'],
  'barbell-bent-over-row': ['barbell row', 'bent over barbell row', 'barbell bent over row'],
  'barbell-hip-thrust': ['hip thrust'],
  'barbell-thruster': ['thruster'],
  'barbell-power-snatch': ['power snatch'],
  'power-clean-no-overhead-press': ['power clean'],
  'ez-bar-skullcrusher': ['skull crusher', 'skullcrusher'],
  'dumbbell-incline-bench-press': ['incline dumbbell press', 'incline dumbbell bench press'],
  'dumbbell-bench-press': ['dumbbell bench', 'flat dumbbell bench press'],
  'floor-press': ['dumbbell floor press'],
  'barbell-push-press': ['push press'],
  'dumbbell-single-arm-row': ['dumbbell row', 'one arm dumbbell row', 'single arm dumbbell row'],
  'dumbbell-row-bilateral': ['bent over dumbbell row'],
  'dumbbell-seated-overhead-press': ['dumbbell shoulder press', 'seated dumbbell shoulder press'],
  'standing-dumbbell-overhead-press': ['dumbbell overhead press', 'standing dumbbell shoulder press'],
  'dumbbell-lateral-raise': ['lateral raise', 'side lateral raise'],
  'dumbbell-rear-delt-fly': ['bent over lateral raise'],
  'dumbbell-front-raise': ['front raise'],
  'dumbbell-curl': ['dumbbell bicep curl'],
  'dumbbell-hammer-curl': ['hammer curl'],
  'dumbbell-concentration-curl': ['concentration curl'],
  'dumbbell-incline-curl': ['incline dumbbell curl'],
  'dumbbell-skullcrusher': ['lying dumbbell tricep extension'],
  'dumbbell-seated-overhead-tricep-extension': ['seated dumbbell tricep extension'],
  'dumbbell-tricep-kickback': ['tricep kickback'],
  'dumbbell-goblet-squat': ['goblet squat', 'light goblet squat'],
  'dumbbell-stiff-leg-deadlift': ['stiff legged dumbbell deadlift'],
  'dumbbell-step-up-low': ['dumbbell step up'],
  'dumbbell-alternating-forward-lunge': ['dumbbell lunge'],
  'dumbbell-walking-lunges': ['dumbbell walking lunge'],
  'dumbbell-farmer-carry': ['farmer carry', 'farmers carry', 'farmers walk'],
  'dumbbell-suitcase-carry': ['suitcase carry'],
  'arnold-press': ['dumbbell arnold press'],
  'seated-dumbbell-arnold-press': ['seated arnold press'],
  'dumbbell-romanian-deadlift': ['dumbbell rdl'],
  'heel-elevated-goblet-squat': ['goblet squat heel elevated'],
  'banded-lateral-walk': ['lateral band walk'],
  'sled-push-pull': ['sled push', 'weight sled push'],
  'single-legged-romanian-deadlifts': ['single leg romanian deadlift'],
  'bodyweight-reverse-lunge': ['reverse lunge'],
  'bodyweight-step-up': ['step up', 'box step up'],
  'bodyweight-russian-twist': ['russian twist'],
  'machine-seated-cable-row': ['seated cable row', 'cable row', 'seated row'],
  'cable-low-single-arm-lateral-raise': ['cable lateral raise'],
  'cable-bar-pushdown': ['tricep pushdown', 'cable tricep pushdown'],
  'kneeling-cable-crunch': ['cable crunch'],
  'machine-leg-press': ['leg press'],
  'machine-leg-extension': ['leg extension'],
  'lying-leg-curl': ['leg curl'],
  'standing-calf-raise-machine': ['standing calf raise', 'calf raise'],
  'machine-45-degree-back-extension': ['45 degree back extension', '45° back extension'],
  'parallel-bar-dips': ['dips', 'chest dips'],
  'pull-ups': ['pull ups or band assisted'],
  'push-up': ['push ups to failure'],
  'front-plank-on-elbows': ['plank', 'forearm plank', 'plank hold'],
  'elbow-side-plank': ['side plank'],
  'hollow-body-hold': ['hollow hold'],
  'lying-straight-leg-raise': ['leg raise'],
  'l-sit-hold-parallel-bars': ['l sit hold'],
  supermans: ['superman hold'],
  'stability-ball-leg-curl': ['yoga ball hamstring curl'],
  'wall-ball': ['wall ball throw', 'wall ball shot'],
  'assault-bike': ['assault bike finisher', 'assault bike emom', 'assault bike easy ride', 'assault bike intervals'],
  'steady-state-rowing-machine': ['rower', 'rowing machine', 'rower finisher', 'rower easy', 'light rowing'],
  'rowing-intervals': ['rower intervals', 'rowing emom'],
  'rowing-sprint': ['rower sprint'],
  'treadmill-run': ['treadmill intervals', 'treadmill sprint'],
};

const SHORTHAND = { db: 'dumbbell', kb: 'kettlebell', bb: 'barbell', banded: 'band' };
/** Implements whose place in a name carries no meaning: "Incline Dumbbell Press" is "Dumbbell Incline Press". */
const IMPLEMENTS = ['barbell', 'dumbbell', 'kettlebell'];
/**
 * Notes in brackets that do not change which movement it is. Every name comes from a person or an
 * agent and is drawn for the whole gym, so no pattern here may have two ways to read the same text:
 * that is what lets a short line stall the page.
 */
const AMOUNT = '\\d+(?: ?(?:m|min|sec|s|reps?))?';
const HARMLESS_NOTE = new RegExp(`^(?:zone \\d|optional|heavy|light|easy|calories|${AMOUNT}(?: ?[x-] ?${AMOUNT})*)$`);
/** A note that says one side at a time, which on a two-sided lift is a different movement. */
const SIDE_NOTE = /^(?:each|per) (?:leg|side|arm)$/;
/** More than one movement, or a list of them. */
const COMBINED = /[+&/:;,]|\b(or|and|amrap)\b/;

/** Movements done one side at a time or alternating, so "each leg" only counts the reps. */
export const ONE_SIDED = new Set(`
  alternating-barbell-forward-lunges forward-lunge dumbbell-alternating-forward-lunge dumbbell-goblet-forward-lunge plate-forward-lunge barbell-reverse-lunge bodyweight-reverse-lunge bodyweight-alternating-reverse-lunges dumbbell-reverse-lunge dumbbell-goblet-reverse-lunge bodyweight-deficit-reverse-lunge dumbbell-goblet-alternating-curtsy-lunge kettlebell-alternating-curtsy-lunge walking-lunge barbell-walking-lunge dumbbell-walking-lunges kettlebell-walking-lunges walking-lunge-with-twist
  barbell-split-squat dumbbell-goblet-split-squat split-squat-isometric-hold front-foot-elevated-split-squat barbell-bulgarian-split-squat bulgarian-split-squat dumbbell-bulgarian-split-squat dumbbell-goblet-bulgarian-split-squat kettlebell-assisted-bulgarian-split-squat smith-machine-bulgarian-split-squat
  bodyweight-step-up dumbbell-step-up-low dumbbell-step-up-high step-up-with-knee-drive barbell-step-up-knee-drive barbell-front-rack-step-up-knee-drive single-leg-step-down pistol-squat assisted-pistol-squat single-leg-barbell-squat-low-box
  machine-45-degree-single-leg-press single-leg-press cable-single-leg-laying-leg-curl single-legged-romanian-deadlifts single-leg-dumbbell-romanian-deadlift single-leg-dumbbell-romanian-deadlift-deficit single-leg-glute-bridge single-leg-slider-leg-curl single-leg-standing-calf-raise dumbbell-single-leg-calf-raise single-leg-hop single-leg-bound skater-bound banded-clamshell cable-kickback glute-kickback-machine fire-hydrants
  jumping-lunges banded-lateral-walk
  dumbbell-suitcase-carry kettlebell-suitcase-carry roman-chair-45-degree-side-bend dumbbell-side-bend cable-side-bend
  dumbbell-single-arm-chest-press lever-incline-single-arm-chest-press single-arm-cable-fly cable-standing-single-arm-chest-press single-arm-dumbbell-overhead-press dumbbell-single-arm-neutral-overhead-press standing-alternating-dumbbell-overhead-press single-arm-kettlebell-military-press-to-side single-arm-landmine-press
  band-single-arm-lateral-raise cable-low-single-arm-lateral-raise leaning-single-arm-dumbbell-lateral-raise lying-single-arm-lateral-raise dumbbell-lying-single-arm-rear-lateral-raise single-arm-incline-lateral-raise dumbbell-single-arm-upright-row
  alternating-hammer-curl dumbbell-standing-single-arm-curl dumbbell-standing-single-arm-hammer-curl dumbbell-concentration-curl dumbbell-single-arm-incline-bench-preacher-curl cable-single-arm-rope-pushdown single-arm-tricep-extension cable-tricep-kickback
  dumbbell-single-arm-row kettlebell-single-arm-row dumbbell-row-unilateral kettlebell-row-single single-arm-landmine-row cable-seated-single-arm-row cable-single-arm-underhand-grip-row cable-single-arm-neutral-grip-row cable-single-arm-rear-delt-row cable-single-arm-high-row-bench-supported hammer-strength-single-arm-high-row hammer-strength-single-arm-iso-lateral-row single-arm-lat-pulldown
  dead-bug dead-bug-weighted dumbbell-russian-twist bodyweight-russian-twist mountain-climber bird-dog elbow-side-plank dumbbell-side-plank side-plank-lateral-raise copenhagen-plank cable-wood-chopper standing-high-to-low-cable-chop cable-standing-low-to-high-wood-chopper band-wood-chopper pallof-press cable-pallof-press
  dumbbell-single-arm-clean-and-press dumbbell-turkish-get-up kettlebell-turkish-get-up dumbbell-windmill kettlebell-windmill
`.trim().split(/\s+/));

/** The one-leg version of a two-leg movement, only where the equipment is the same. */
const ONE_LEG_VERSION = { 'glute-bridge': 'single-leg-glute-bridge' };

function singular(word) {
  if (word === 'flyes' || word === 'flies' || word === 'flye') return 'fly';
  if (/(ss|ch|sh)es$/.test(word)) return word.slice(0, -2);
  return word.length > 2 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

export function motionKey(name) {
  const words = String(name ?? '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => SHORTHAND[word] ?? singular(word));
  const front = words.filter((word) => IMPLEMENTS.includes(word));
  return [...front, ...words.filter((word) => !IMPLEMENTS.includes(word))].join(' ');
}

let table = null;

/** Key → id, built on first use. A key two movements share matches neither. */
function lookup() {
  if (table) return table;
  table = new Map();
  const add = (name, id) => {
    const key = motionKey(name);
    table.set(key, table.has(key) && table.get(key) !== id ? null : id);
  };
  for (const id of MOTION_IDS) {
    add(id, id);
    if (MOTION_NAMES[id]) add(MOTION_NAMES[id], id);
  }
  // Aliases are a person's decision, so they win over a clash of library names.
  for (const [id, names] of Object.entries(MOTION_ALIASES)) {
    for (const name of names) table.set(motionKey(name), id);
  }
  return table;
}

/** { id } of the library movement for a program's exercise name, or null when none is a true match. */
export function findMotion(name) {
  const text = String(name ?? '').toLowerCase();
  const found = (value) => {
    const id = lookup().get(motionKey(value));
    return id ? { id } : null;
  };
  // A whole alias or library name first: a few carry "or" or a bracket of their own.
  const whole = found(text);
  if (whole && !/[+&/:;,]|\bamrap\b/.test(text)) return whole;
  const notes = [...text.matchAll(/\(([^()]*)\)/g)].map((match) => match[1].replace(/\s+/g, ' ').trim());
  const bare = text.replace(/\([^()]*\)/g, ' ');
  if (!notes.length || /[()]/.test(bare) || COMBINED.test(bare)) return null;
  if (!notes.every((note) => SIDE_NOTE.test(note) || HARMLESS_NOTE.test(note))) return null;
  const match = found(bare);
  const sides = notes.filter((note) => SIDE_NOTE.test(note));
  if (!match || !sides.length || ONE_SIDED.has(match.id)) return match;
  const oneLeg = sides.some((note) => note.endsWith('arm')) ? null : ONE_LEG_VERSION[match.id];
  return oneLeg ? { id: oneLeg } : null;
}

/** Which body to draw for a user profile. */
export function figureBody(user) {
  return user?.gender === 'female' ? 'female' : 'male';
}

export const MOTION_BASE = '/motion';
export { MOTION_VERSION };

export const stillUrl = (id, body) =>
  `${MOTION_BASE}/stills/${id}-${body === 'female' ? 'female' : 'male'}.webp?v=${MOTION_VERSION}`;
