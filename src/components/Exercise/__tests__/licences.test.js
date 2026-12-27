import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const settings = readFileSync('src/components/Modals/SettingsModal.jsx', 'utf8');

describe('licence texts', () => {
  it('are served with the site and linked from the credits', () => {
    for (const path of ['/motion/LICENSE-talktofit.txt', '/motion/LICENSE-gym3d.txt', '/licenses/ARCHIVO-OFL.txt']) {
      expect(existsSync(`public${path}`), path).toBe(true);
      expect(settings).toContain(`href="${path}"`);
    }
  });

  it('serve the same Archivo licence as the one kept with the font', () => {
    expect(readFileSync('public/licenses/ARCHIVO-OFL.txt', 'utf8'))
      .toBe(readFileSync('src/assets/fonts/ARCHIVO-LICENSE.txt', 'utf8'));
  });
});
