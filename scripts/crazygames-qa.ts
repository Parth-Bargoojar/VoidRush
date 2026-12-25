/**
 * TURBINE RUSH — CrazyGames build verification.
 *
 * Plays the build in `dist-crazygames/` the way CrazyGames shows it: inside a
 * frame on another site, at their smallest desktop size and on a phone. Checks
 * that the website's extras are gone, and that a crash can be revived once.
 * Run `npm run e2e:crazygames`.
 */

import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { chromium, type Frame, type Page } from 'playwright';
import { preview } from 'vite';

const DIST = path.resolve('dist-crazygames');
const OUT_DIR = path.resolve('artifacts/crazygames-qa');
const GAME_PORT = 4186;
const HOST_PORT = 4187;
const GAME_URL = `http://localhost:${GAME_PORT}/`;
/** Left unsteered, this run crashes after about 14 s: long enough to revive. */
const SEED = 5;

const failures: string[] = [];
function check(ok: boolean, label: string): void {
  console.info(`    ${ok ? 'ok   ' : 'FAIL '} ${label}`);
  if (!ok) failures.push(label);
}

const diagnostics = (frame: Frame): Promise<Record<string, number | string>> =>
  frame.evaluate('window.voidrushDiagnostics()');

const reached = (frame: Frame, state: string): Promise<unknown> =>
  frame.waitForFunction(`window.voidrushDiagnostics?.().state === '${state}'`, undefined, {
    timeout: 60_000,
  });

/** Records any attempt to do what an embedded game must not. */
const WATCH = `
  window.__fullscreenAsked = 0;
  for (const name of ['requestFullscreen', 'webkitRequestFullscreen']) {
    if (!Element.prototype[name]) continue;
    Element.prototype[name] = function () { window.__fullscreenAsked += 1; return Promise.reject(new Error('refused')); };
  }`;

async function embed(page: Page): Promise<Frame> {
  await page.addInitScript(WATCH);
  await page.goto(`http://127.0.0.1:${HOST_PORT}/`);
  const frame = page.frame({ url: (url) => url.port === String(GAME_PORT) });
  if (!frame) throw new Error('the game frame did not load');
  await reached(frame, 'MENU');
  return frame;
}

async function main(): Promise<void> {
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });
  console.info('TURBINE RUSH CrazyGames build verification\n');

  console.info('  [package]');
  const files = (await readdir(DIST, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
  let bytes = 0;
  for (const file of files) bytes += (await stat(path.join(file.parentPath, file.name))).size;
  check(bytes < 20e6, `${files.length} files, ${(bytes / 1e6).toFixed(2)} MB (limit 20 MB on mobile)`);
  check(
    files.every((f) => /\.(html|js|css|mp3)$/.test(f.name) && !/^(sw|workbox)/.test(f.name)),
    'no service worker, manifest, icons or share images',
  );

  const host = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<!doctype html><meta name="viewport" content="width=device-width">
      <style>body{margin:0}iframe{display:block;border:0;width:100vw;height:100vh}</style>
      <iframe allow="autoplay; gamepad; accelerometer; gyroscope" src="${GAME_URL}?qa=1&seed=${SEED}"></iframe>`);
  });
  await new Promise<void>((resolve) => host.listen(HOST_PORT, resolve));
  const server = await preview({
    mode: 'crazygames',
    preview: { port: GAME_PORT, strictPort: true, open: false },
    logLevel: 'error',
  });
  const browser = await chromium.launch({
    channel: 'chromium',
    args: ['--enable-gpu', '--ignore-gpu-blocklist'],
  });
  const errors: string[] = [];
  const outside = new Set<string>();
  const watch = (page: Page): void => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && ![String(GAME_PORT), String(HOST_PORT)].includes(url.port)) {
        outside.add(url.href);
      }
    });
  };

  const desktop = async (): Promise<void> => {
    const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
    watch(page);
    const frame = await embed(page);
    check((await frame.locator('[aria-label*="ullscreen"]').count()) === 0, 'desktop: no fullscreen button in the menu');
    check((await frame.locator('.pwa-install, .pwa-banner').count()) === 0, 'desktop: no install or update prompt');
    check((await frame.locator('.menu__hint').innerText()).includes('P to pause'), 'desktop: menu shows P as the pause key');
    await page.screenshot({ path: path.join(OUT_DIR, '01-menu.png') });

    await frame.locator('button', { hasText: 'Credits' }).click();
    const credits = await frame.locator('.modal').innerText();
    check(!/offline|seed/i.test(credits), 'desktop: credits do not mention offline play or the address');
    await frame.locator('.modal__footer button').click();

    await frame.locator('.button--play').click();
    await reached(frame, 'PLAYING');
    await page.keyboard.press('p');
    await reached(frame, 'PAUSED');
    check(true, 'desktop: P pauses');
    check((await frame.locator('button', { hasText: /fullscreen/i }).count()) === 0, 'desktop: no fullscreen button while paused');
    await page.keyboard.press('p');
    await reached(frame, 'PLAYING');
    check(true, 'desktop: P resumes');

    await reached(frame, 'GAME_OVER');
    const crashed = await diagnostics(frame);
    check(crashed.canRevive === 1, `desktop: a ${crashed.time} s run offers a revive`);
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT_DIR, '02-revive.png') });
    const fits = await frame.evaluate<boolean>(
      `[...document.querySelectorAll('.modal__footer button')].every((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && b.scrollWidth <= b.clientWidth; })`,
    );
    check(fits, 'desktop: every results button is fully on screen');
    check(
      await frame.evaluate<boolean>(`document.activeElement?.textContent === 'Revive'`),
      'desktop: Revive has the keyboard focus',
    );
    await page.keyboard.press('Enter');
    await reached(frame, 'PLAYING');
    const revived = await diagnostics(frame);
    check(
      Number(revived.score) >= Number(crashed.score) && Number(revived.time) >= Number(crashed.time),
      `desktop: the run carries on (score ${crashed.score} -> ${revived.score})`,
    );
    check(revived.phase === 'FLYING' && revived.impact === 0, 'desktop: flying again with the crash effects gone');
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT_DIR, '03-revived.png') });

    await reached(frame, 'GAME_OVER');
    const again = await diagnostics(frame);
    check(Number(again.time) > Number(crashed.time) + 1, 'desktop: the revived run got further');
    check((await frame.locator('button', { hasText: 'Revive' }).count()) === 0, 'desktop: no second revive');
    const stats = JSON.parse(
      (await frame.evaluate<string>(`localStorage.getItem('voidrush-stats')`)) ?? '{}',
    ) as { totalRuns?: number; bestScore?: number };
    check(stats.totalRuns === 1, 'desktop: a revived run counts once');
    check(stats.bestScore === again.score, 'desktop: the best score is the final score');

    check((await frame.evaluate<number>('window.__fullscreenAsked')) === 0, 'desktop: fullscreen was never requested');
    check(
      (await frame.evaluate<number>('navigator.serviceWorker.getRegistrations().then((r) => r.length)')) === 0,
      'desktop: no service worker registered',
    );
    await page.close();
  };

  const phone = async (): Promise<void> => {
    const context = await browser.newContext({
      viewport: { width: 740, height: 360 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    watch(page);
    const frame = await embed(page);
    check((await frame.locator('[aria-label*="ullscreen"]').count()) === 0, 'phone: no fullscreen button');
    await frame.locator('.button--play').tap();
    await reached(frame, 'PLAYING');
    const label = await frame.evaluate<string>(`getComputedStyle(document.querySelector('.hud__label')).fontSize`);
    check(parseFloat(label) >= 11, `phone: smallest HUD label is ${label} (minimum 11px)`);
    await reached(frame, 'GAME_OVER');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT_DIR, '04-phone-revive.png') });
    const box = await frame.locator('button', { hasText: 'Revive' }).boundingBox();
    check(box !== null && box.y >= 0 && box.y + box.height <= 360, 'phone: Revive is fully on screen');
    await frame.locator('button', { hasText: 'Revive' }).tap();
    await reached(frame, 'PLAYING');
    check(true, 'phone: Revive carries the run on');
    check((await frame.evaluate<number>('window.__fullscreenAsked')) === 0, 'phone: fullscreen was never requested');
    await context.close();
  };

  try {
    console.info('  [embedded]');
    await Promise.all([desktop(), phone()]);
    check(errors.length === 0, `no console errors (${errors.length} found)`);
    for (const error of errors) console.error(`      ${error}`);
    check(outside.size === 0, `nothing is loaded from other sites (${[...outside].join(', ') || 'none'})`);
  } finally {
    await browser.close();
    await server.close();
    host.closeAllConnections();
    host.close();
  }

  if (failures.length > 0) {
    console.error(`\n  ${failures.length} CrazyGames check(s) failed`);
    process.exit(1);
  }
  console.info('\n  all CrazyGames checks passed');
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
