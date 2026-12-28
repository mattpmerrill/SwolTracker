import { MOTION_BASE, MOTION_VERSION } from '../../../lib/exerciseMotion';
import { fetchOk } from './asset';

let pending = null;

/** Muscles, mistakes and view of every movement. A failed or wrong answer is never kept. */
export function loadManifest() {
  if (!pending) {
    pending = fetchOk(`${MOTION_BASE}/manifest.json?v=${MOTION_VERSION}`).then(async (response) => {
      // A missing file answers index.html with status 200, which is not JSON.
      const manifest = await response.json();
      if (!manifest?.exercises) throw new Error('Not the motion manifest');
      // Offline, the service worker may answer with the copy from before an update. Use it, but ask
      // again next time: movements added since are not in it.
      if (manifest.version !== MOTION_VERSION) pending = null;
      return manifest;
    });
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
