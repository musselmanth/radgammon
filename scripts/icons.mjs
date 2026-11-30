// Render the app icons, favicon and social sharing image into public/ from the art in
// scripts/art/ (icon.svg, og.html), with a headless browser.
//
//   node scripts/icons.mjs
//
// Needs Playwright (npm i -D playwright; npx playwright install chromium). Set PLAYWRIGHT to the
// package's path and CHROMIUM to a browser binary to use ones installed elsewhere. Needs ffmpeg
// for favicon.ico.
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const art = path.join(here, 'art');
const out = path.join(here, '..', 'public');
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const icon = readFileSync(path.join(art, 'icon.svg'), 'utf8');

// Maskable icon: Android crops icons to shapes, keeping only the middle 80%, so the art is shrunk
// into that safe zone on the same background.
const inner = icon.replace(/<rect width="512" height="512" fill="url\(#bg\)"\/>/, '');
const maskable = inner.replace(
  /(<\/defs>)([\s\S]*)(<\/svg>)/,
  '$1<rect width="512" height="512" fill="url(#bg)"/><g transform="translate(51.2 51.2) scale(0.8)">$2</g>$3',
);
writeFileSync(path.join(art, 'icon-maskable.svg'), maskable);

/** Render an SVG string to a square PNG of the given size. */
async function png(svg, size, file) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  await page.screenshot({ path: path.join(out, file), omitBackground: true });
  await page.close();
  console.log(file);
}

await png(icon, 512, 'icon-512.png');
await png(icon, 192, 'icon-192.png');
await png(icon, 180, 'apple-touch-icon.png');
await png(icon, 48, 'favicon-48.png');
await png(icon, 32, 'favicon-32.png');
await png(maskable, 512, 'icon-maskable-512.png');
copyFileSync(path.join(art, 'icon.svg'), path.join(out, 'favicon.svg'));
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-i',
  path.join(out, 'favicon-48.png'),
  path.join(out, 'favicon.ico'),
]);
console.log('favicon.svg, favicon.ico');

// The social sharing image.
const og = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await og.goto(pathToFileURL(path.join(art, 'og.html')).href);
await og.evaluate(() => document.fonts.ready);
await og.waitForTimeout(300);
await og.screenshot({ path: path.join(out, 'og.png') });
console.log('og.png');
await browser.close();
