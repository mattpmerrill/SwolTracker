#!/usr/bin/env node
/** Redraws public/icons from the app mark (src/components/ui/BarbellMark.jsx). Needs playwright's chromium. */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const OUT = fileURLToPath(new URL('../public/icons/', import.meta.url));

/** A 512 square on iron; `width` is how wide the 28x20 barbell is drawn. */
function svg(width) {
  const k = width / 28;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" fill="#131416"/>
<g transform="translate(${(512 - width) / 2} ${(512 - 20 * k) / 2}) scale(${k})">
<g fill="#f1efea"><rect y="5" width="4" height="10" rx="1"/><rect x="10.5" y="8.5" width="7" height="3"/><rect x="24" y="5" width="4" height="10" rx="1"/></g>
<g fill="#ff5a1f"><rect x="5.5" width="5" height="20" rx="1"/><rect x="17.5" width="5" height="20" rx="1"/></g>
</g>
</svg>
`;
}

// Maskable icons are cropped to a circle of 80% of the square, so the barbell is drawn smaller there.
const PNGS = [
  ['icon-192.png', 192, 384],
  ['icon-512.png', 512, 384],
  ['icon-512-maskable.png', 512, 308],
  ['apple-touch-icon.png', 180, 364],
];

writeFileSync(`${OUT}favicon.svg`, svg(448));
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, width] of PNGS) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg(width)}`);
  await page.screenshot({ path: `${OUT}${name}` });
}
await browser.close();
