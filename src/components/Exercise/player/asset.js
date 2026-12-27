// Adapted from cihataykas/talktofit-3d-exercises@f28f0b3, web/src/player/asset.ts (MIT): the same
// Asset view over named arrays, but reading the compressed `.swm` files of ADR-010.
import { decodeMotion } from './format.js';

/**
 * Also used by scripts/build-motion.mjs and scripts/motion/measure.mjs, which read the source's raw files.
 * @public
 */
export class Asset {
  constructor(header, bytes) {
    this.header = header;
    this.bytes = bytes;
  }

  has(key) {
    return key in this.header.layout;
  }

  array(key, Type) {
    const span = this.header.layout[key];
    if (!span) throw new Error(`Missing section "${key}"`);
    const [offset, size] = span;
    if (offset < 0 || offset + size > this.bytes.byteLength || size % Type.BYTES_PER_ELEMENT) {
      throw new Error(`Damaged section "${key}"`);
    }
    return new Type(this.bytes, offset, size / Type.BYTES_PER_ELEMENT);
  }

  floats(key) {
    return this.array(key, Float32Array);
  }
}

const TIMEOUT_MS = 20000;

/** The whole body, read within the time limit. AbortSignal.any is too new for older iPhones. */
export async function fetchOk(url, signal) {
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timer = setTimeout(stop, TIMEOUT_MS);
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) stop();
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok) throw new Error(`${response.status} for ${url}`);
    return new Response(await response.arrayBuffer(), { headers: response.headers });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** Fetches clips, and keeps the rigs and equipment that many clips share. */
export class Library {
  constructor(base, version) {
    this.base = base;
    this.version = version;
    this.shared = new Map();
  }

  async load(path, signal) {
    const response = await fetchOk(`${this.base}/${path}.swm?v=${this.version}`, signal);
    const { header, buffer } = await decodeMotion(await response.arrayBuffer());
    return new Asset(header, buffer);
  }

  clip(id, sex, signal) {
    return this.load(`clips/${id}-${sex}`, signal);
  }

  keep(path) {
    let asset = this.shared.get(path);
    if (!asset) {
      asset = this.load(path);
      // A failed download may be tried again.
      asset.catch(() => this.shared.delete(path));
      this.shared.set(path, asset);
    }
    return asset;
  }

  rig(name) {
    return this.keep(`rigs/${name}`);
  }

  equipment(name) {
    return this.keep(`equipment/${name}`);
  }
}
