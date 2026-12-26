import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { encodeMotion } from '../../../../scripts/motion/encode.mjs';
import { MotionFormatError, decodeMotion } from '../player/format';

const read = async (path) => decodeMotion(readFileSync(`public/motion/${path}`));
const floats = ({ header, buffer }, name) =>
  new Float32Array(buffer, header.layout[name][0], header.layout[name][1] / 4);

describe('the motion container', () => {
  it('gives back what was packed, within a step of the quantisation', async () => {
    const turned = new Float32Array([0, -1, 0, 0.5, 1, 0, 0, 1.25, 0, 0, 1, -0.75]);
    const packed = encodeMotion({ note: 'x' }, [
      ['values', 'q16', Float32Array.from([1, -2, 1.5, 0, -1, 2]), 2],
      ['joints', 'joints', turned, 1],
      ['faces', 'u16', Uint16Array.from([5, 2, 65535, 0])],
    ]);
    const out = await decodeMotion(packed);
    expect(out.header.note).toBe('x');
    floats(out, 'values').forEach((v, i) => expect(v).toBeCloseTo([1, -2, 1.5, 0, -1, 2][i], 3));
    floats(out, 'joints').forEach((v, i) => expect(v).toBeCloseTo(turned[i], 3));
    const [offset] = out.header.layout.faces;
    expect([...new Uint16Array(out.buffer, offset, 4)]).toEqual([5, 2, 65535, 0]);
  });

  it('refuses the app page that a missing file answers with', async () => {
    const page = new TextEncoder().encode('<!doctype html><html></html>');
    await expect(decodeMotion(page)).rejects.toThrow(MotionFormatError);
  });

  it('can read a clip, its rig and equipment from the built library', async () => {
    const clip = await read('clips/barbell-squat-male.swm');
    expect(floats(clip, 'depth').length).toBeGreaterThan(30);
    expect(floats(clip, clip.header.paths.good).length % 12).toBe(0);
    const rig = await read(`rigs/${clip.header.rig}.swm`);
    expect(rig.header.joints.length).toBeGreaterThan(10);
    const [name] = readdirSync('public/motion/equipment');
    expect((await read(`equipment/${name}`)).header.colors.length).toBeGreaterThan(0);
  });
});
