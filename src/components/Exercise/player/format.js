/**
 * The compressed motion container (ADR-010). One `.swm` file is a gzip stream of:
 * "SWM1", uint32 header length, JSON header, padding to 4 bytes, payload.
 * scripts/motion/encode.mjs writes it; this reads it back into the arrays the player expects.
 */

const GZIP = [0x1f, 0x8b];
const MAGIC = 'SWM1';

/** A missing file on this host answers index.html with status 200, so the bytes are checked. */
export class MotionFormatError extends Error {}

const startsWith = (bytes, values) => values.every((value, i) => bytes[i] === value);
const hasMagic = (bytes) => startsWith(bytes, [...MAGIC].map((c) => c.charCodeAt(0)));

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Undoes the byte shuffle: all low bytes first, then all high bytes. */
function words(payload, offset, count) {
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) out[i] = payload[offset + i] | (payload[offset + count + i] << 8);
  return out;
}

/** int16 per channel with one float32 scale each, stored as differences between neighbouring rows. */
function dequantise(payload, offset, stride, count) {
  const scales = new Float32Array(payload.slice(offset, offset + 4 * stride).buffer);
  const deltas = words(payload, offset + 4 * stride, count);
  const rows = count / stride;
  const out = new Float32Array(count);
  for (let c = 0; c < stride; c++) {
    let value = 0;
    for (let r = 0; r < rows; r++) {
      value = ((value + deltas[c * rows + r]) << 16) >> 16;
      out[r * stride + c] = value * scales[c];
    }
  }
  return out;
}

/** A joint stored as quaternion + position, back to the 3x4 matrix (row by row) the skin uses. */
function matrices(joints) {
  const out = new Float32Array((joints.length / 7) * 12);
  for (let i = 0, k = 0; i < joints.length; i += 7, k += 12) {
    const length = Math.hypot(joints[i], joints[i + 1], joints[i + 2], joints[i + 3]) || 1;
    const x = joints[i] / length;
    const y = joints[i + 1] / length;
    const z = joints[i + 2] / length;
    const w = joints[i + 3] / length;
    out.set([
      1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), joints[i + 4],
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), joints[i + 5],
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), joints[i + 6],
    ], k);
  }
  return out;
}

/** Floats kept exactly: all first bytes, then all second bytes, and so on. */
function floats(payload, offset, count) {
  const out = new Uint8Array(4 * count);
  for (let i = 0; i < count; i++) for (let b = 0; b < 4; b++) out[4 * i + b] = payload[offset + b * count + i];
  return new Float32Array(out.buffer);
}

function decodeArray(payload, { type, offset, count, stride }) {
  if (type === 'u8') return payload.slice(offset, offset + count);
  if (type === 'f32') return floats(payload, offset, count);
  if (type === 'n8') return Float32Array.from(new Int8Array(payload.slice(offset, offset + count).buffer), (v) => v / 127);
  if (type === 'u16') {
    const out = words(payload, offset, count);
    for (let i = 1; i < count; i++) out[i] = (out[i] + out[i - 1]) & 0xffff;
    return out;
  }
  if (type === 'q16') return dequantise(payload, offset, stride, count);
  if (type === 'joints') return matrices(dequantise(payload, offset, stride, count));
  throw new MotionFormatError(`Unknown array type "${type}"`);
}

/** { header, buffer }: header.layout names each array as [offset, bytes] in buffer. */
export async function decodeMotion(input) {
  let bytes = new Uint8Array(input);
  // A server may already have undone the gzip in transit.
  if (!hasMagic(bytes)) {
    if (!startsWith(bytes, GZIP)) throw new MotionFormatError('Not a motion file');
    bytes = await gunzip(bytes);
  }
  if (!hasMagic(bytes) || bytes.byteLength < 8) throw new MotionFormatError('Not a motion file');
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  const start = Math.ceil((8 + size) / 4) * 4;
  if (start > bytes.byteLength) throw new MotionFormatError('Damaged motion file');
  const { arrays, ...header } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + size)));
  const payload = bytes.subarray(start);

  const decoded = arrays.map((array) => [array.name, decodeArray(payload, array)]);
  // A rig used by an exact clip carries its skin weights bit for bit (ADR-010): put them back.
  const weights = decoded.find(([name]) => name === 'weights')?.[1];
  if (weights) {
    const bind = decoded.find(([name]) => name === 'bind')[1];
    weights.forEach((weight, i) => (bind[4 * i + 3] = weight));
  }
  const align = (n) => Math.ceil(n / 16) * 16;
  const buffer = new ArrayBuffer(decoded.reduce((sum, [, data]) => sum + align(data.byteLength), 0));
  const layout = {};
  let at = 0;
  for (const [name, data] of decoded) {
    new Uint8Array(buffer, at, data.byteLength).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    layout[name] = [at, data.byteLength];
    at += align(data.byteLength);
  }
  return { header: { ...header, layout }, buffer };
}
