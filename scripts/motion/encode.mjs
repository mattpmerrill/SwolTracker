// Writes the `.swm` container that src/components/Exercise/player/format.js reads.
import { gzipSync } from 'node:zlib';

const shuffle = (values) => {
  const out = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => {
    out[i] = v & 255;
    out[values.length + i] = (v >> 8) & 255;
  });
  return out;
};

/** Floats kept bit for bit, the four bytes of each in separate runs so that they compress. */
function shuffleFloats(values) {
  const bytes = Buffer.from(Float32Array.from(values).buffer);
  const out = Buffer.alloc(bytes.length);
  for (let i = 0; i < values.length; i++) for (let b = 0; b < 4; b++) out[b * values.length + i] = bytes[4 * i + b];
  return out;
}

/** int16 per channel (float32 max), difference between rows, channel by channel, byte shuffled. */
function quantise(values, stride, limit = 32767) {
  const rows = values.length / stride;
  if (!Number.isInteger(rows)) throw new Error(`${values.length} values do not divide into rows of ${stride}`);
  const scales = new Float32Array(stride);
  const deltas = new Uint16Array(values.length);
  for (let c = 0; c < stride; c++) {
    let max = 0;
    for (let r = 0; r < rows; r++) max = Math.max(max, Math.abs(values[r * stride + c]));
    scales[c] = max / limit;
    let previous = 0;
    for (let r = 0; r < rows; r++) {
      const q = scales[c] ? Math.round(values[r * stride + c] / scales[c]) : 0;
      deltas[c * rows + r] = (q - previous) & 0xffff;
      previous = q;
    }
  }
  return Buffer.concat([Buffer.from(scales.buffer), shuffle(deltas)]);
}

/** 3x4 rigid matrices to quaternion + position, keeping neighbouring poses on the same hemisphere. */
function rigidJoints(values, joints) {
  const count = values.length / 12;
  const out = new Float32Array(count * 7);
  for (let i = 0; i < count; i++) {
    const [m00, m01, m02, x, m10, m11, m12, y, m20, m21, m22, z] = values.subarray(12 * i, 12 * i + 12);
    let q;
    const trace = m00 + m11 + m22;
    if (trace > 0) {
      const s = 0.5 / Math.sqrt(trace + 1);
      q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
    } else if (m00 > m11 && m00 > m22) {
      const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
      q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
    } else if (m11 > m22) {
      const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
      q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
    } else {
      const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
      q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
    }
    const before = 7 * (i - joints);
    if (before >= 0 && q[0] * out[before] + q[1] * out[before + 1] + q[2] * out[before + 2] + q[3] * out[before + 3] < 0) {
      q = q.map((v) => -v);
    }
    out.set([...q, x, y, z], 7 * i);
  }
  return out;
}

/** True when every matrix is a pure turn and move, so a quaternion holds it without loss. */
function isRigid(values) {
  for (let i = 0; i < values.length; i += 12) {
    const row = (r) => [values[i + 4 * r], values[i + 4 * r + 1], values[i + 4 * r + 2]];
    const [a, b, c] = [row(0), row(1), row(2)];
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const stretched = [dot(a, a) - 1, dot(b, b) - 1, dot(c, c) - 1, dot(a, b), dot(a, c), dot(b, c)];
    const hand =
      a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    if (hand < 0 || stretched.some((v) => Math.abs(v) > 1e-3)) return false;
  }
  return true;
}

/**
 * header: JSON kept as it is. arrays: [name, type, data, stride]. Types: u8, u16 (delta), f32 (exact),
 * n8 (unit normals), q16 (float32, `stride` channels, optional coarser
 * `limit`), joints (3x4 rigid matrices, `stride` joints).
 */
export function encodeMotion(header, arrays) {
  const entries = [];
  const chunks = [];
  let offset = 0;
  for (const [name, type, data, stride, limit] of arrays) {
    let bytes;
    const entry = { name, type, offset, count: data.length };
    if (type === 'u8') bytes = Buffer.from(data);
    else if (type === 'f32') bytes = shuffleFloats(data);
    else if (type === 'n8') // Steps of about 4 degrees: unseen on dark steel, and they compress much better.
      bytes = Buffer.from(Int8Array.from(data, (v) => Math.round((Math.round(v * 15) * 127) / 15)).buffer);
    else if (type === 'u16') {
      bytes = shuffle(Uint16Array.from(data, (v, i) => (v - (i ? data[i - 1] : 0)) & 0xffff));
    } else if (type === 'q16') {
      bytes = quantise(data, stride, limit);
      entry.stride = stride;
    } else if (type === 'joints' && !isRigid(data)) {
      // A mirrored or stretched matrix: keep all twelve numbers.
      entry.type = 'q16';
      entry.stride = 12 * stride;
      bytes = quantise(data, 12 * stride, limit);
    } else if (type === 'joints') {
      const joints = rigidJoints(data, stride);
      bytes = quantise(joints, 7 * stride, limit);
      entry.stride = 7 * stride;
      entry.count = joints.length;
    } else throw new Error(`Unknown array type ${type}`);
    entries.push(entry);
    chunks.push(bytes);
    offset += bytes.length;
  }
  const json = Buffer.from(JSON.stringify({ ...header, arrays: entries }));
  const head = Buffer.alloc(Math.ceil((8 + json.length) / 4) * 4);
  head.write('SWM1');
  head.writeUInt32LE(json.length, 4);
  json.copy(head, 8);
  return gzipSync(Buffer.concat([head, ...chunks]), { level: 9 });
}
