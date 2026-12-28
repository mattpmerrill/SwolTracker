// Rebuilds public/motion/ from a copy of cihataykas/talktofit-3d-exercises (MIT). ADR-010.
//
//   node scripts/build-motion.mjs <source folder> [--commit f28f0b3] [--no-stills] [--only id,id]
//
// Writes the compressed clips, rigs and equipment, the manifest, the licence texts, one still
// picture per movement and body (headless Chromium through playwright), and the name index
// src/lib/exerciseMotionIndex.js. Nothing is downloaded: the source folder is the only input.
// --no-stills keeps the pictures that are there; --only redraws just those movements' pictures.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeMotion } from '../src/components/Exercise/player/format.js';
import { Skin } from '../src/components/Exercise/player/skin.js';
import { Asset } from '../src/components/Exercise/player/asset.js';
import { encodeMotion } from './motion/encode.mjs';
import { OVERRIDES } from './motion/overrides.mjs';
import { EXACT } from './motion/exact.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public/motion');
const BUDGET_BYTES = 45 * 1024 * 1024;
const SEXES = ['male', 'female'];
/** About 13 bits a channel: around a millimetre on the skin, and a sixth smaller than 16 bits. */
const STEPS = 4500;

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
if (!args[0] || args[0].startsWith('--')) {
  console.error('usage: node scripts/build-motion.mjs <source folder> [--commit sha] [--no-stills] [--only ids]');
  process.exit(1);
}
const SOURCE = resolve(args[0]);
const COMMIT = option('--commit', 'f28f0b3');
const ONLY = option('--only', '')?.split(',').filter(Boolean);
const STILLS = !args.includes('--no-stills');

// ── Scope ────────────────────────────────────────────────────────────────────
// Left out: suspension straps, swimming, outdoor running and riding, stretches, mobility drills and
// range-of-motion or performance tests, and the incline walk (walks are never matched).
const OUTDOOR = new Set([
  'long-run', 'tempo-run', 'running-intervals', 'running-cooldown', 'hill-climb-repeats', 'trail-run', 'hiking',
  'steady-state-ride', 'cycling-warmup', 'cycling-cooldown', 'cycling-intervals', 'cycling-sprint',
  'incline-treadmill-walk',
]);
const KEPT_FROM_MOBILITY = new Set(['neck-curl', 'neck-extension']);
const inScope = ({ id, set }) =>
  !id.startsWith('suspension-') &&
  !/(^|-)(swim|stroke)(-|$)/.test(id) &&
  !OUTDOOR.has(id) &&
  !/(^|-)(test|stretch)(-|$)/.test(id) &&
  (set !== 'q_mobility' || KEPT_FROM_MOBILITY.has(id));

// Also left out, to stay inside the size budget: the movements a lifter is least likely to be given.
const LEAST_LIKELY = new Set(
  `loaded-wrist-flexor-eccentric loaded-wrist-extensor-eccentric controlled-forearm-pronation-supination
  anti-gravity-press arm-circles-front-back plate-pinch overhead-hold-with-load
  smith-machine-single-arm-shoulder-press-seated-side-on snap-down-landing 2-to-1-landing hip-circles
  hip-hinge-drill hip-hinge-speed-romanian-deadlift romanian-deadlift-hamstring-sweeps
  barbell-spinal-jefferson-curl bodyweight-spinal-jefferson-curl dumbbell-spinal-jefferson-curl
  kettlebell-spinal-jefferson-curl banded-eccentric-tibialis-raise backpack-curls backpack-row
  towel-doorframe-row towel-isometric-curls goblet-squat-prying-hold bradford-press cuban-press`.split(/\s+/),
);

// Left out because the source animation shows something else than the name says, found by looking at
// every picture and measuring the poses. No camera or frame fixes these.
const WRONG = new Set([
  'single-leg-hip-thrust', 'dumbbell-single-leg-hip-thrust', // both feet stay planted
  'bodyweight-alternating-lateral-lunge', 'dumbbell-lateral-lunge', // both knees bend: a wide squat
  'barbell-behind-the-back-30-degree-shrug', // the bar is in front of the body
  'neutral-grip-pull-up', // a straight bar, so no neutral grip
  'frog-pump', // the feet do not meet
  'calf-press', // the feet cannot be seen on the plate from any side
  'spider-curl', // the bar passes through the pad
  'neck-extension', // nothing to push against, face in the pad
  'single-arm-overhead-cable-extension', // the source's skin flickers by 5 cm in the good form
  'single-arm-dumbbell-snatch', // no frame reads as a snatch
  'seated-calf-raise', // the weight does not rest on the knees from any angle
  'cross-body-hammer-curl', // the curl never crosses the body
  'bear-crawl', // elbows folded deep and knees touching
  'band-external-rotation', // the band cannot be seen as a band
  'band-leg-curl', // the band anchor floats
  'cable-bench-straight-leg-kickback', // the cable runs to the hands, not the ankle
]);

// Mistake views left out: in the source itself single vertices spike 3 to 12 cm from the skin around
// them for a few frames (an arm half a turn from the chest). Measured on the source's own numbers.
const SPIKY_VIEWS = {
  'assault-bike': ['knees', 'slouch'],
  'band-shoulder-dislocates': ['neck'],
  'barbell-snatch': ['back'],
  'bird-dog': ['open'],
  'broomstick-pass-throughs': ['neck'],
  'cable-overhead-straight-bar-extensions': ['arch'],
  'cable-rope-overhead-tricep-extension': ['arch'],
  'cable-standing-low-to-high-wood-chopper': ['slouch'],
  'dumbbell-halo': ['arch', 'neck'],
  'hang-snatch': ['back'],
  'kettlebell-halo': ['arch', 'neck'],
  'kettlebell-turkish-get-up': ['look'],
  'machine-lat-pullover': ['slouch'],
  'squat-thrusts': ['back'],
};

// Mistake views left out because the picture does not show what the label says.
const UNSHOWN_VIEWS = {
  'barbell-thruster': ['half'], // "Squat is too shallow", but it goes just as deep and never stands up
  'dumbbell-thruster': ['half'],
  'kettlebell-thruster': ['half'],
  'jump-rope': ['stiff'], // under 3 cm from the good form
  'pogo-hops': ['stiff'],
  'machine-tricep-extension': ['shrug'],
  'hollow-body-hold': ['tempo'], // "Rushing the reps" of a hold that has none
};
const dropped = (id, mode) => Boolean(SPIKY_VIEWS[id]?.includes(mode) || UNSHOWN_VIEWS[id]?.includes(mode));

const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
// Names that promise more than the figure shows. The library has a separate sled pull.
const RENAMED = { 'sled-push-pull': 'Sled Push' };
const catalog = json(join(SOURCE, 'data/catalog.json'))
  .filter((entry) => inScope(entry) && !LEAST_LIKELY.has(entry.id) && !WRONG.has(entry.id))
  .map((entry) => ({ ...entry, name: RENAMED[entry.id] ?? entry.name }));

// SwolTracker's own movements have to be in the source first (scripts/motion/movements/README.md);
// building without them would delete their files.
if (!catalog.some(({ id }) => id === 'barbell-push-press')) {
  console.error('the source lacks SwolTracker\'s movements, see scripts/motion/movements/README.md');
  process.exit(1);
}

/** A source asset: the header object and each named array as bytes. */
function readSource(folder, name) {
  if (folder === 'clips') {
    const bytes = readFileSync(join(SOURCE, 'data/clips', `${name}.bin`));
    if (bytes.toString('ascii', 0, 4) !== 'TTF1') throw new Error(`${name} is not a TTF1 clip`);
    const start = bytes.readUInt32LE(4);
    return { header: JSON.parse(bytes.toString('utf8', 8, start)), bytes, start };
  }
  return {
    header: json(join(SOURCE, 'data', folder, `${name}.json`)),
    bytes: readFileSync(join(SOURCE, 'data', folder, `${name}.bin`)),
    start: 0,
  };
}

function typed({ header, bytes, start }, name, Type) {
  const [offset, size] = header.layout[name];
  const copy = new Uint8Array(size);
  copy.set(bytes.subarray(start + offset, start + offset + size));
  return new Type(copy.buffer);
}

const rigs = new Map();
const rigSource = (name) => rigs.get(name) ?? rigs.set(name, readSource('rigs', name)).get(name);
const equipmentUsed = new Set();

/** The arrays that posing these forms reads; the good form is always part of a comparison. */
function exactArrays(header, modes) {
  if (!modes) return new Set();
  const paths = ['good', ...modes].map((mode) => header.paths[mode]).filter(Boolean);
  return new Set([
    'depth',
    ...paths.flatMap((path) => [path, `${path}Bar`, `${path}Parts`, `${path}Rigid`]),
    ...modes.flatMap((mode) => [header.timings?.[mode], mode, `${mode}Ramp`]),
  ]);
}

/** Rigs under an exact clip keep their skin weights exact as well. */
const exactRigs = new Set();

function packClip(id, sex) {
  const source = readSource('clips', `${id}-${sex}`);
  const { layout, rigHash: _rigHash, water: _water, ...header } = source.header;
  const joints = rigSource(header.rig).header.joints.length;
  if (EXACT[`${id}-${sex}`]) exactRigs.add(header.rig);
  const paths = new Set(Object.values(header.paths));
  const offsets = new Set((header.offsets ?? []).flatMap((mode) => [mode, `${mode}Ramp`]));
  const moving = (header.parts ?? []).filter((part) => part.length === 4).length;
  for (const name of [header.prop, header.stationary, ...(header.pieces ?? []).map((p) => p[0]), ...(header.rigid ?? [])]) {
    if (name) equipmentUsed.add(name);
  }
  const exact = exactArrays(header, EXACT[`${id}-${sex}`]);
  const arrays = Object.keys(layout).map((name) => {
    if (name === 'faces' || /[LR]$/.test(name)) return [name, 'u16', typed(source, name, Uint16Array)];
    const data = typed(source, name, Float32Array);
    if (exact.has(name)) return [name, 'f32', data];
    if (paths.has(name)) return [name, 'joints', data, joints, STEPS];
    // Added to a pose, so not a rotation on its own: kept as twelve numbers per joint.
    if (offsets.has(name)) return [name, 'q16', data, 12 * joints, STEPS];
    if (name.endsWith('Bar')) return [name, 'q16', data, 3, STEPS];
    if (name.endsWith('Parts')) return [name, 'q16', data, 6 * moving, STEPS];
    if (name.endsWith('Rigid')) return [name, 'q16', data, 7 * header.rigid.length, STEPS];
    return [name, 'q16', data, 1];
  });
  return encodeMotion(header, arrays);
}

function packRig(name) {
  const source = rigSource(name);
  const { layout: _layout, ...header } = source.header;
  const bind = typed(source, 'bind', Float32Array);
  return encodeMotion(header, [
    ['weld', 'u16', typed(source, 'weld', Uint16Array)],
    ['indices', 'u16', typed(source, 'indices', Uint16Array)],
    ['spans', 'u8', typed(source, 'spans', Uint8Array)],
    ['bones', 'u8', typed(source, 'bones', Uint8Array)],
    ['bind', 'q16', bind, 4, STEPS],
    ...(exactRigs.has(name) ? [['weights', 'f32', bind.filter((_, i) => i % 4 === 3)]] : []),
  ]);
}

function packEquipment(name) {
  const source = readSource('equipment', name);
  const { layout: _layout, ...header } = source.header;
  return encodeMotion(header, [
    // Steps of at most a quarter of a millimetre are plenty for a machine that only stands there.
    ['positions', 'q16', typed(source, 'positions', Float32Array), 3, 8191],
    ['normals', 'n8', typed(source, 'normals', Float32Array)],
    ['indices', 'u16', typed(source, 'indices', Uint16Array)],
  ]);
}

// ── Data ─────────────────────────────────────────────────────────────────────
for (const folder of ['clips', 'rigs', 'equipment']) {
  rmSync(join(OUT, folder), { recursive: true, force: true });
  mkdirSync(join(OUT, folder), { recursive: true });
}
// A full redraw starts empty, so no picture of a movement that left the library stays behind.
if (STILLS && !ONLY?.length) rmSync(join(OUT, 'stills'), { recursive: true, force: true });
mkdirSync(join(OUT, 'stills'), { recursive: true });
// A redraw of a few movements must still drop the pictures of movements that left the library.
const kept = new Set(catalog.flatMap(({ id }) => SEXES.map((sex) => `${id}-${sex}.webp`)));
for (const name of readdirSync(join(OUT, 'stills'))) if (!kept.has(name)) rmSync(join(OUT, 'stills', name));

const write = (path, bytes) => writeFileSync(join(OUT, path), bytes);
for (const { id } of catalog) for (const sex of SEXES) write(`clips/${id}-${sex}.swm`, packClip(id, sex));
for (const name of rigs.keys()) write(`rigs/${name}.swm`, packRig(name));
for (const name of equipmentUsed) write(`equipment/${name}.swm`, packEquipment(name));
copyFileSync(join(SOURCE, 'LICENSE'), join(OUT, 'LICENSE-talktofit.txt'));
copyFileSync(join(SOURCE, 'data/equipment/gym3d-LICENSE.txt'), join(OUT, 'LICENSE-gym3d.txt'));

/** How far skin vertices moved through compression, over a sample of movements. */
async function measureError() {
  const load = async (path) => {
    const { header, buffer } = await decodeMotion(readFileSync(join(OUT, path)));
    return new Asset(header, buffer);
  };
  const original = (source) => {
    const copy = new Uint8Array(source.bytes.length - source.start);
    copy.set(source.bytes.subarray(source.start));
    return new Asset(source.header, copy.buffer);
  };
  let worst = 0;
  let over = 0;
  let total = 0;
  for (let i = 0; i < catalog.length; i += 9) {
    const { id } = catalog[i];
    const sex = SEXES[i % 2];
    const source = readSource('clips', `${id}-${sex}`);
    const a = new Skin(original(source), original(rigSource(source.header.rig)));
    const b = new Skin(await load(`clips/${id}-${sex}.swm`), await load(`rigs/${source.header.rig}.swm`));
    for (const mode of ['good', ...a.modes]) {
      for (let frame = 0; frame < a.frames; frame += 11) {
        a.pose(frame, { [mode]: 1 });
        b.pose(frame, { [mode]: 1 });
        for (let k = 0; k < a.points.length; k += 3) {
          const off = Math.hypot(a.points[k] - b.points[k], a.points[k + 1] - b.points[k + 1], a.points[k + 2] - b.points[k + 2]);
          worst = Math.max(worst, off);
          total += 1;
          if (off > 0.003) over += 1;
        }
      }
    }
  }
  return { worst: worst * 1000, share: over / total };
}
console.log(`data: ${catalog.length} movements, ${rigs.size} rigs, ${equipmentUsed.size} equipment files`);
const error = await measureError();
// Single vertices can jump further where the skin blend of the source sits on a knife edge.
console.log(
  `skin error after compression: largest ${error.worst.toFixed(1)} mm, ${(100 * error.share).toFixed(4)}% of vertices over 3 mm`,
);

// ── Stills ───────────────────────────────────────────────────────────────────
let previous = {};
try {
  previous = json(join(OUT, 'manifest.json')).exercises;
} catch {
  // First build: no views yet.
}
const views = Object.fromEntries(Object.entries(previous).map(([id, entry]) => [id, entry.view]));

async function renderStills() {
  const { createServer } = await import('vite');
  const { chromium } = await import('playwright');
  const server = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { port: 4199, strictPort: false },
    optimizeDeps: { include: ['three'], entries: ['scripts/motion/render.html'] },
  });
  await server.listen();
  const url = `${server.resolvedUrls.local[0]}scripts/motion/render.html`;
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
  const queue = catalog.filter((e) => !ONLY?.length || ONLY.includes(e.id));
  let done = 0;
  const worker = async () => {
    const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
    page.on('pageerror', (error) => console.error(String(error)));
    await page.goto(url);
    await page.waitForFunction('window.ready');
    // The first picture after a load can come out wrong while the canvas settles: draw one and drop it.
    let warm = false;
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const { id, muscles } = entry;
      // One view per movement, chosen on the male body, so both bodies and the viewer agree.
      let view = null;
      for (const sex of SEXES) {
        const job = { id, sex, muscles, view, override: OVERRIDES[id] };
        if (!warm) await page.evaluate((j) => window.render(j), job);
        warm = true;
        const result = await page.evaluate((j) => window.render(j), job);
        view = result.view;
        write(`stills/${id}-${sex}.webp`, Buffer.from(result.data.split(',')[1], 'base64'));
      }
      views[id] = view;
      if (++done % 50 === 0) console.log(`stills: ${done} movements`);
    }
    await page.close();
  };
  await Promise.all([worker(), worker(), worker()]);
  await browser.close();
  await server.close();
}
if (STILLS) await renderStills();

// ── Manifest and name index ──────────────────────────────────────────────────
const exercises = Object.fromEntries(
  catalog.map(({ id, name, muscles, mistakes }) => [
    id,
    {
      name,
      muscles: muscles.map((m) => [m.name, m.share]),
      mistakes: mistakes.filter((mistake) => !dropped(id, mistake.id)),
      view: views[id],
    },
  ]),
);
const files = (folder) => readdirSync(join(OUT, folder)).sort().map((name) => join(folder, name));
const hash = createHash('sha256');
let total = 0;
for (const path of ['clips', 'rigs', 'equipment', 'stills'].flatMap(files)) {
  hash.update(path);
  hash.update(readFileSync(join(OUT, path)));
  total += statSync(join(OUT, path)).size;
}
// The manifest is fetched by this value too, so a change to it alone has to move it.
hash.update(JSON.stringify(exercises));
const version = hash.digest('hex').slice(0, 10);
write('manifest.json', JSON.stringify({ source: 'cihataykas/talktofit-3d-exercises', commit: COMMIT, version, exercises }));

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const names = catalog.filter((e) => slug(e.name) !== e.id).map((e) => `  '${e.id}': ${JSON.stringify(e.name)},`);
writeFileSync(
  join(ROOT, 'src/lib/exerciseMotionIndex.js'),
  `// Generated by scripts/build-motion.mjs from ${COMMIT}. Do not edit. This is the only motion data in\n// the entry bundle: the ids, and the names that differ from their id.\nexport const MOTION_VERSION = '${version}';\n\nexport const MOTION_IDS = (\n  '${catalog.map((e) => e.id).join(' ')}'\n).split(' ');\n\nexport const MOTION_NAMES = {\n${names.join('\n')}\n};\n`,
);

total += ['manifest.json', 'LICENSE-talktofit.txt', 'LICENSE-gym3d.txt'].reduce((sum, p) => sum + statSync(join(OUT, p)).size, 0);
for (const folder of ['clips', 'rigs', 'equipment', 'stills']) {
  const bytes = files(folder).reduce((sum, p) => sum + statSync(join(OUT, p)).size, 0);
  console.log(`${folder}: ${files(folder).length} files, ${(bytes / 1048576).toFixed(1)} MB`);
}
console.log(`total: ${(total / 1048576).toFixed(1)} MB, version ${version}`);
if (total > BUDGET_BYTES) {
  console.error('over the 45 MB budget');
  process.exitCode = 1;
}
