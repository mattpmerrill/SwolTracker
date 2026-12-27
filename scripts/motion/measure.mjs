// Checks every form of every clip in public/motion/ against the source, at every frame (ADR-010).
//
//   node scripts/motion/measure.mjs <source folder> [shard/of]
//
// Run it after changing the encoder, the source or the list in exact.mjs. It takes about half an hour
// in one process; `0/8` to `7/8` side by side take a few minutes. It prints every form whose worst
// vertex is more than LIMIT_MM from the source and exits with 1 if there is one.
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Asset } from '../../src/components/Exercise/player/asset.js';
import { decodeMotion } from '../../src/components/Exercise/player/format.js';
import { Skin } from '../../src/components/Exercise/player/skin.js';

/** Plain rounding stays near a millimetre; more than this is a vertex that jumped. */
const LIMIT_MM = 6;

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../public/motion');
const [source, shard = '0/1'] = process.argv.slice(2);
if (!source) {
  console.error('usage: node scripts/motion/measure.mjs <source folder> [shard/of]');
  process.exit(1);
}
const [index, of] = shard.split('/').map(Number);
const SOURCE = resolve(source);

async function packed(path) {
  const { header, buffer } = await decodeMotion(readFileSync(join(OUT, `${path}.swm`)));
  return new Asset(header, buffer);
}

function original(header, bytes) {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new Asset(header, copy.buffer);
}

const rigs = new Map();
const cached = (key, make) => rigs.get(key) ?? rigs.set(key, make()).get(key);

const { exercises } = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
const clips = Object.keys(exercises)
  .sort()
  .flatMap((id) => ['male', 'female'].map((sex) => [id, sex]))
  .filter((_, i) => i % of === index);

let worstOfAll = 0;
let bad = 0;
for (const [id, sex] of clips) {
  const bytes = readFileSync(join(SOURCE, 'data/clips', `${id}-${sex}.bin`));
  const start = bytes.readUInt32LE(4);
  const header = JSON.parse(bytes.toString('utf8', 8, start));
  const rig = header.rig;
  const sourceRig = cached(`source ${rig}`, () =>
    original(
      JSON.parse(readFileSync(join(SOURCE, 'data/rigs', `${rig}.json`), 'utf8')),
      readFileSync(join(SOURCE, 'data/rigs', `${rig}.bin`)),
    ),
  );
  const a = new Skin(original(header, bytes.subarray(start)), sourceRig);
  const b = new Skin(await packed(`clips/${id}-${sex}`), await cached(rig, () => packed(`rigs/${rig}`)));
  // Only the forms the sheet offers.
  for (const mode of ['good', ...exercises[id].mistakes.map((mistake) => mistake.id)]) {
    let worst = 0;
    for (let frame = 0; frame < a.frames; frame++) {
      a.pose(frame, { [mode]: 1 });
      b.pose(frame, { [mode]: 1 });
      for (let k = 0; k < a.points.length; k += 3) {
        const off = (a.points[k] - b.points[k]) ** 2 + (a.points[k + 1] - b.points[k + 1]) ** 2 + (a.points[k + 2] - b.points[k + 2]) ** 2;
        if (off > worst) worst = off;
      }
    }
    const mm = Math.sqrt(worst) * 1000;
    worstOfAll = Math.max(worstOfAll, mm);
    if (mm > LIMIT_MM) {
      bad += 1;
      console.log(`${id}-${sex} ${mode}: ${mm.toFixed(1)} mm`);
    }
  }
}
console.log(`${clips.length} clips: largest ${worstOfAll.toFixed(1)} mm, ${bad} forms over ${LIMIT_MM} mm`);
if (bad) process.exitCode = 1;
