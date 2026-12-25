/**
 * TURBINE RUSH — progress verification.
 *
 * Drives the built website through everything that carries over between runs:
 * collecting energy, the day's missions, the results screen, buying and wearing
 * a look in the shop, and the daily challenge with its streak. Each at a desktop size, at
 * CrazyGames' smallest and on a phone on its side, with screenshots.
 * Run `npm run e2e:progress`; add `crazygames` to check that build instead.
 */

import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { preview } from 'vite';

const CRAZYGAMES = process.argv.includes('crazygames');
const OUT_DIR = path.resolve(CRAZYGAMES ? 'artifacts/progress-qa-crazygames' : 'artifacts/progress-qa');
const PORT = CRAZYGAMES ? 4189 : 4188;
/**
 * Left unsteered, this run catches a cell in its first seconds and a shield at
 * about 7 s, which takes the crash at about 10 s. The next, at 15 s, ends it.
 */
const SEED = 8478;

const failures: string[] = [];
const errors: string[] = [];

type Stored = {
  energy: number;
  theme: string;
  themes: string[];
  streak: string;
  missions: Array<{ kind: string; progress: number; done: boolean }>;
  missionDay: string | null;
  daily: { day: string | null; best: number; streak: number };
};

const diag = (page: Page): Promise<Record<string, number | string>> =>
  page.evaluate('window.voidrushDiagnostics()');
const stored = async (page: Page): Promise<Stored> =>
  JSON.parse((await page.evaluate<string>(`localStorage.getItem('voidrush-progress')`)) ?? '{}');
const reached = (page: Page, state: string): Promise<unknown> =>
  page.waitForFunction(`window.voidrushDiagnostics?.().state === '${state}'`, undefined, { timeout: 60_000 });

/** A local date key, `offset` days from today. */
function day(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Anything a player cannot reach or read on this screen. */
const OVERFLOW = `(() => {
  const found = [];
  const body = document.querySelector('.modal__body');
  if (body && body.scrollHeight > body.clientHeight + 1) found.push('panel scrolls by ' + (body.scrollHeight - body.clientHeight) + ' px');
  for (const el of document.querySelectorAll('.menu *, .menu__footer *, .modal *, .hud__bar *')) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || el.closest('.visually-hidden, svg')) continue;
    if (box.left < -1 || box.right > innerWidth + 1) found.push(el.className + ' is off the side');
    if (el.children.length === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < 11) found.push(el.className + ' is under 11 px');
    if (el.matches('button, .stat__value, .mission__label') && el.scrollWidth > el.clientWidth + 1) found.push(el.className + ' is cut off: ' + el.textContent);
  }
  const menu = document.querySelector('.menu');
  const foot = document.querySelector('.menu__footer');
  if (menu && foot) {
    const last = menu.lastElementChild.getBoundingClientRect();
    if (last.bottom > foot.getBoundingClientRect().top) found.push('menu runs into the footer');
    if (menu.getBoundingClientRect().top < 0) found.push('menu is off the top');
  }
  return [...new Set(found)];
})()`;

interface Size {
  name: string;
  width: number;
  height: number;
  phone?: boolean;
}

async function play(browser: Browser, size: Size): Promise<void> {
  const check = (ok: boolean, label: string): void => {
    console.info(`    ${ok ? 'ok   ' : 'FAIL '} ${size.name}: ${label}`);
    if (!ok) failures.push(`${size.name}: ${label}`);
  };
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    ...(size.phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    // The CrazyGames build ships no icon, which a browser only asks for when
    // the game is opened by itself rather than in their frame.
    const { url } = message.location();
    if (message.type() === 'error' && !(CRAZYGAMES && url.endsWith('/favicon.ico'))) {
      errors.push(`${message.text()} ${url}`);
    }
  });
  let shots = 0;
  const shoot = async (name: string, fits = true): Promise<void> => {
    // Let entrances finish before judging or photographing the screen.
    await page.waitForTimeout(900);
    const problems = await page.evaluate<string[]>(OVERFLOW);
    if (fits) check(problems.length === 0, `${name} fits${problems.length ? ` (${problems.join('; ')})` : ''}`);
    shots += 1;
    await page.screenshot({ path: path.join(OUT_DIR, `${size.name}-${shots}-${name}.png`) });
  };
  const press = (name: RegExp): Promise<void> => page.getByRole('button', { name }).click();

  /* ---- a first visit ---------------------------------------------- */
  await page.goto(`http://localhost:${PORT}/?qa=1&seed=${SEED}`);
  await reached(page, 'MENU');
  await shoot('menu');
  await press(/^play$/i);
  await reached(page, 'PLAYING');
  await page.waitForFunction('window.voidrushDiagnostics().runEnergy > 0', undefined, { timeout: 15_000 });
  check(true, 'energy is collected in flight');
  // It flies to the counter, which only then goes up.
  await page.waitForFunction(
    `document.querySelector('.hud__energy-value')?.textContent === String(window.voidrushDiagnostics().runEnergy) && document.querySelectorAll('.charge__on').length > 0`,
    undefined,
    { timeout: 5_000 },
  );
  await page.waitForTimeout(500);
  check((await page.locator('.energy-mote').count()) === 0, 'the energy reaches the counter and nothing is left behind');
  await shoot('flight');
  await page.keyboard.press('p');
  await reached(page, 'PAUSED');
  await shoot('paused');
  await page.keyboard.press('p');
  await page.waitForFunction('window.voidrushDiagnostics().shield === 1', undefined, { timeout: 20_000 });
  await page.locator('.powers .power--shield').waitFor({ timeout: 2_000 });
  await page.getByText('SHIELD: +1 LIFE').first().waitFor({ timeout: 2_000 });
  check(true, 'a shield is caught, shown and explained');
  await shoot('shield');
  await page.waitForFunction('window.voidrushDiagnostics().shield === 0', undefined, { timeout: 20_000 });
  check((await diag(page)).state === 'PLAYING', 'the shield takes a crash and the run goes on');
  await page.getByText('SHIELD SAVED YOU').first().waitFor({ timeout: 2_000 });
  await page.locator('.powers').waitFor({ state: 'detached', timeout: 2_000 });
  check(true, 'which is said, and the shield is gone');
  await reached(page, 'GAME_OVER');
  const run = await diag(page);
  let saved = await stored(page);
  check(saved.energy >= Number(run.runEnergy) && saved.energy > 0, `energy is saved (${saved.energy})`);
  check(saved.missions.some((slot) => slot.progress > 0), 'missions moved on');
  await shoot('results');

  /* ---- the day's missions ------------------------------------------- */
  await press(/main menu/i);
  await reached(page, 'MENU');
  await page.evaluate(`(() => {
    const p = JSON.parse(localStorage.getItem('voidrush-progress'));
    p.energy = 230;
    for (const slot of p.missions) slot.done = true;
    p.daily = { day: '${day(-1)}', best: 900, streak: 3 };
    localStorage.setItem('voidrush-progress', JSON.stringify(p));
    localStorage.setItem('voidrush-stats', JSON.stringify({ bestScore: 20000, bestTime: 30, bestCombo: 9, bestSpeed: 50, totalRuns: 4, totalObstaclesPassed: 9, totalNearMisses: 3 }));
  })()`);
  await page.reload();
  await reached(page, 'MENU');
  await shoot('menu-returning');
  check((await page.locator('.streak-card .streak__number').textContent()) === '3', 'the menu shows the streak');
  await press(/^missions/i);
  await reached(page, 'MISSIONS');
  check((await page.locator('.mission--done').count()) === 3, 'finished missions stay for the day');
  check(await page.getByText(/^new missions in /i).isVisible(), 'and it says when new ones come');
  await shoot('missions');
  await press(/^back$/i);
  await reached(page, 'MENU');
  const finished = (await stored(page)).missions.map((slot) => slot.kind);
  // The same save, opened a day later.
  await page.evaluate(`(() => {
    const p = JSON.parse(localStorage.getItem('voidrush-progress'));
    p.missionDay = '${day(-1)}';
    localStorage.setItem('voidrush-progress', JSON.stringify(p));
  })()`);
  await page.reload();
  await reached(page, 'MENU');
  saved = await stored(page);
  check(
    saved.missionDay === day(0) &&
      saved.missions.length === 3 &&
      saved.missions.every((slot) => !slot.done && !finished.includes(slot.kind)),
    `the next day brings three others (${saved.missions.map((slot) => slot.kind).join(', ')})`,
  );

  /* ---- shop --------------------------------------------------------- */
  await press(/^shop/i);
  await reached(page, 'SHOP');
  await press(/^neon/i);
  check(await page.getByRole('button', { name: /more needed/i }).isDisabled(), 'a look that costs too much cannot be bought');
  await shoot('tunnels-neon', false);
  check((await stored(page)).theme === 'spectrum', 'trying a tunnel on does not buy it');
  await press(/^ember/i);
  await press(/^buy/i);
  saved = await stored(page);
  check(saved.energy === 30 && saved.theme === 'ember', `Ember bought for 200 and put on (${saved.energy} left)`);
  await page.getByRole('tab', { name: /light streaks/i }).click();
  await press(/^prism/i);
  await shoot('streaks-prism', false);
  await press(/^back$/i);
  await reached(page, 'MENU');
  await page.reload();
  await reached(page, 'MENU');
  check((await diag(page)).theme === 'ember', 'the tunnel is still on after a reload');

  /* ---- daily challenge -------------------------------------------- */
  await press(/^daily challenge/i);
  await reached(page, 'DAILY');
  await shoot('daily');
  await press(/^fly$/i);
  await reached(page, 'PLAYING');
  const first = await diag(page);
  check(first.daily === day(0) && first.seed !== SEED, "today's course is flown, not the seed in the address");
  await reached(page, 'GAME_OVER');
  check((await diag(page)).canRevive === 0, 'no revive in the challenge');
  saved = await stored(page);
  check(saved.daily.day === day(0) && saved.daily.streak === 4, `the streak grows (${saved.daily.streak})`);
  check((await page.locator('.results-streak .streak__number').textContent()) === '4', 'the results show it, large');
  await shoot('daily-results');
  await press(/restart/i);
  await reached(page, 'PLAYING');
  const second = await diag(page);
  check(second.seed === first.seed && second.daily === day(0), 'Restart flies the same course again');
  const before = (await stored(page)).daily;
  await page.keyboard.press('p');
  await reached(page, 'PAUSED');
  await press(/main menu/i);
  await reached(page, 'MENU');
  check(JSON.stringify((await stored(page)).daily) === JSON.stringify(before), 'quitting leaves the daily record alone');
  await press(/^play$/i);
  await reached(page, 'PLAYING');
  check((await diag(page)).daily === '', 'PLAY goes back to a normal run');
  await context.close();
}

async function main(): Promise<void> {
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });
  console.info('TURBINE RUSH progress verification\n');
  const server = await preview({
    ...(CRAZYGAMES ? { mode: 'crazygames' } : {}),
    preview: { port: PORT, strictPort: true, open: false },
    logLevel: 'error',
  });
  const browser = await chromium.launch({
    channel: 'chromium',
    args: ['--enable-gpu', '--ignore-gpu-blocklist'],
  });
  try {
    const sizes: Size[] = [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'portal', width: 800, height: 450 },
      { name: 'phone', width: 740, height: 360, phone: true },
    ];
    const results = await Promise.allSettled(sizes.map((size) => play(browser, size)));
    for (const [i, result] of results.entries()) {
      if (result.status === 'rejected') failures.push(`${sizes[i]!.name}: ${String(result.reason)}`);
    }
    if (errors.length > 0) failures.push(`page errors: ${errors.join('; ')}`);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
  if (failures.length > 0) {
    console.error(`\n  ${failures.length} check(s) failed\n  ${failures.join('\n  ')}`);
    process.exitCode = 1;
  } else {
    console.info('\n  all progress checks passed');
  }
}

void main();
