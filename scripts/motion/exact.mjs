// Clips whose paths are kept bit for bit (float32), found by scripts/motion/measure.mjs.
//
// An arm raised overhead can sit exactly half a turn from the chest. The source's skin blend then
// picks a side from the last decimals, so 13-bit rounding moved single vertices by up to 14 cm.
// No finer rounding cured it; the exact numbers do (measured before: 14 cm, after: 5 mm). The rigs these clips use also carry their skin
// weights exactly. Run measure.mjs after any change to the encoder or the source.
export const EXACT = {
  'kettlebell-halo-male': ['good', 'tempo'],
  'towel-hang-female': ['neck'],
};
