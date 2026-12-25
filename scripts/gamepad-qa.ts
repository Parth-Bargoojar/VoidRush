/**
 * TURBINE RUSH — game controller verification in a real browser.
 *
 * Serves the production build, replaces `navigator.getGamepads` with a
 * scriptable virtual pad (standard mapping, like an Xbox or PlayStation pad in
 * Chrome), and plays through every screen with it: menu navigation, steering,
 * pause and resume, settings tabs and sliders, game over and restart. Then it
 * repeats the core of it with a non-standard (generic DirectInput) pad.
 *
 * Run with `npm run e2e:gamepad`. Headless Chromium has no GPU here, so it
 * renders on SwiftShader at low quality; only behaviour is asserted.
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type ConsoleMessage, type Page } from 'playwright';
import { preview, type PreviewServer } from 'vite';

const QA_SETTINGS = {
  quality: 'low',
  masterVolume: 0,
  musicVolume: 0,
  sfxVolume: 0,
  movementSensitivity: 1,
  effectsIntensity: 0.6,
  fov: 75,
  bloom: false,
  bloomIntensity: 1,
};

/** Installs a virtual pad before the app boots. Runs in the page. */
const VIRTUAL_PAD = `
(() => {
  const makeButtons = (n) => Array.from({ length: n }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = {
    id: 'Virtual Controller (STANDARD GAMEPAD)',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons: makeButtons(17),
    vibrationActuator: {
      type: 'dual-rumble',
      effects: [],
      playEffect(type, params) { this.effects.push({ type, ...params }); return Promise.resolve('complete'); },
      reset() { return Promise.resolve('complete'); },
    },
  };
  window.__pad = pad;
  window.__setNonStandard = () => {
    pad.mapping = '';
    pad.axes = [0, 0, 0, 0, 0, 0, 0, 0, 0, 3.2857];
    pad.buttons = makeButtons(12);
  };
  Object.defineProperty(Navigator.prototype, 'getGamepads', {
    configurable: true,
    value: () => [pad.connected ? pad : null, null, null, null],
  });
})();
`;

const OUT_DIR = path.resolve('artifacts/gamepad-qa');
const failures: string[] = [];

/** Best-effort screenshot for a human to look over; never fails the run. */
async function shoot(page: Page, name: string): Promise<void> {
  try {
    await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), timeout: 60_000 });
  } catch {
    console.info(`      (screenshot ${name} skipped)`);
  }
}
const consoleErrors: string[] = [];

function check(ok: boolean, message: string): void {
  if (ok) console.info(`    ok    ${message}`);
  else {
    console.error(`    FAIL  ${message}`);
    failures.push(message);
  }
}

type Diagnostics = Record<string, number | string>;

async function diag(page: Page): Promise<Diagnostics> {
  return page.evaluate<Diagnostics>(
    `(() => (window.voidrushDiagnostics ? window.voidrushDiagnostics() : {}))()`,
  );
}

/** Waits for a couple of animation frames, so the game loop has polled the pad. */
async function frames(page: Page, count = 3): Promise<void> {
  await page.evaluate(
    `new Promise((resolve) => { let n = ${count}; const tick = () => (--n <= 0 ? resolve() : requestAnimationFrame(tick)); requestAnimationFrame(tick); })`,
  );
}

async function setButton(page: Page, index: number, down: boolean): Promise<void> {
  await page.evaluate(
    `window.__pad.buttons[${index}] = { pressed: ${down}, touched: ${down}, value: ${down ? 1 : 0} }`,
  );
}

/** A short press and release of one button. */
async function tap(page: Page, index: number): Promise<void> {
  await setButton(page, index, true);
  await frames(page, 2);
  await setButton(page, index, false);
  await frames(page, 2);
}

async function setAxes(page: Page, x: number, y: number): Promise<void> {
  await page.evaluate(`window.__pad.axes[0] = ${x}; window.__pad.axes[1] = ${y};`);
}

async function waitState(page: Page, state: string, timeout = 20_000): Promise<boolean> {
  try {
    await page.waitForFunction(
      `window.voidrushDiagnostics && window.voidrushDiagnostics().state === '${state}'`,
      undefined,
      { timeout, polling: 50 },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Waits until the ship has moved past `target` on an axis. Waiting for the
 * movement rather than a fixed time keeps a busy computer from failing this.
 */
async function moved(page: Page, axis: 'playerX' | 'playerY', sign: 1 | -1, target: number): Promise<void> {
  await page
    .waitForFunction(
      `(window.voidrushDiagnostics().${axis} - ${target}) * ${sign} > 0`,
      undefined,
      { timeout: 4_000, polling: 30 },
    )
    .catch(() => undefined); // the check that follows reports it
}

async function focusedText(page: Page): Promise<string> {
  return page.evaluate<string>(
    `(() => { const el = document.activeElement; if (!el || el === document.body) return ''; return (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim(); })()`,
  );
}

const A = 0;
const B = 1;
const LB = 4;
const RB = 5;
const START = 9;
const UP = 12;
const DOWN = 13;
const LEFT = 14;
const RIGHT = 15;

async function main(): Promise<void> {
  console.info('TURBINE RUSH controller verification (virtual standard gamepad)\n');
  await mkdir(OUT_DIR, { recursive: true });
  let server: PreviewServer | null = null;
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    server = await preview({ preview: { port: 4175, strictPort: true, open: false }, logLevel: 'error' });
    const base = server.resolvedUrls?.local[0] ?? 'http://localhost:4175/';
    const url = `${base}${base.endsWith('/') ? '' : '/'}?qa=1&seed=20260812`;

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.addInitScript(
      `if (!localStorage.getItem('voidrush-settings')) localStorage.setItem('voidrush-settings', ${JSON.stringify(
        JSON.stringify(QA_SETTINGS),
      )})`,
    );
    await context.addInitScript(VIRTUAL_PAD);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('console', (message: ConsoleMessage) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error: Error) => consoleErrors.push(`pageerror: ${error.message}`));

    await page.goto(url);
    check(await waitState(page, 'MENU'), 'boots to the main menu');
    await frames(page, 5);

    /* ---- main menu ---------------------------------------------------- */
    console.info('\n  main menu');
    check((await diag(page)).gamepads === 1, 'virtual controller detected');
    check((await focusedText(page)) === 'Play', 'Play is focused on load');
    const hint = await page.textContent('.menu__hint');
    check(Boolean(hint?.includes('Left stick')), `menu hint describes the controller ("${hint?.trim()}")`);

    await tap(page, DOWN);
    const afterDown = await focusedText(page);
    check(
      afterDown.startsWith('Daily challenge'),
      `D-pad down moves focus to Daily challenge (got "${afterDown}")`,
    );
    check(
      (await page.evaluate<string | undefined>('document.body.dataset.input')) === 'gamepad',
      'controller focus ring is enabled',
    );
    await shoot(page, '01-menu-focus');
    // The links below are two by two.
    for (const [button, way, next] of [
      [DOWN, 'down', 'Missions'],
      [RIGHT, 'right', 'Shop'],
      [LEFT, 'left', 'Missions'],
      [DOWN, 'down', 'Settings'],
      [RIGHT, 'right', 'Credits'],
    ] as const) {
      await tap(page, button);
      const got = await focusedText(page);
      check(got.startsWith(next), `D-pad ${way} moves on to ${next} (got "${got}")`);
    }
    await tap(page, A);
    check(await waitState(page, 'CREDITS'), 'A opens Credits');
    await tap(page, B);
    check(await waitState(page, 'MENU'), 'B closes Credits');
    await frames(page, 3);
    check((await focusedText(page)) === 'Play', 'focus returns to Play');

    // Stick navigation: down then up.
    await setAxes(page, 0, 0.9);
    await frames(page, 2);
    await setAxes(page, 0, 0);
    await frames(page, 2);
    check((await focusedText(page)).startsWith('Daily challenge'), 'left stick down navigates');
    await setAxes(page, 0, -0.9);
    await frames(page, 2);
    await setAxes(page, 0, 0);
    await frames(page, 2);
    check((await focusedText(page)) === 'Play', 'left stick up navigates');

    /* ---- steering ---------------------------------------------------- */
    console.info('\n  steering');
    await tap(page, A);
    check(await waitState(page, 'PLAYING'), 'A on Play starts a run');

    const start = await diag(page);
    await setAxes(page, 1, 0);
    await moved(page, 'playerX', 1, Number(start.playerX) + 0.5);
    const right = await diag(page);
    await setAxes(page, 0, 0);
    check(right.state === 'PLAYING', 'still flying after steering right');
    check(
      Number(right.playerX) > Number(start.playerX) + 0.5,
      `left stick right moves the ship right (x ${start.playerX} → ${right.playerX})`,
    );

    await setAxes(page, 0, -1);
    await moved(page, 'playerY', 1, Number(right.playerY) + 0.5);
    const up = await diag(page);
    await setAxes(page, 0, 0);
    check(
      Number(up.playerY) > Number(right.playerY) + 0.5,
      `left stick up moves the ship up (y ${right.playerY} → ${up.playerY})`,
    );

    await setButton(page, LEFT, true);
    await moved(page, 'playerX', -1, Number(up.playerX) - 0.5);
    const left = await diag(page);
    await setButton(page, LEFT, false);
    check(
      Number(left.playerX) < Number(up.playerX) - 0.5,
      `D-pad left moves the ship left (x ${up.playerX} → ${left.playerX})`,
    );

    // Let the ship coast to rest after the last move, then rest the stick
    // slightly off centre, as a worn stick does.
    await page.waitForTimeout(800);
    const rest0 = await diag(page);
    await page.waitForTimeout(400);
    const rest1 = await diag(page);
    console.info(`      control, no input: (${rest0.playerX}, ${rest0.playerY}) → (${rest1.playerX}, ${rest1.playerY})`);
    await setAxes(page, 0.1, -0.12); // stick drift
    await page.waitForTimeout(300);
    const before = await diag(page);
    await page.waitForTimeout(400);
    const after = await diag(page);
    console.info(`      with drift: (${before.playerX}, ${before.playerY}) → (${after.playerX}, ${after.playerY})`);
    await setAxes(page, 0, 0);
    check(
      Math.abs(Number(after.playerX) - Number(before.playerX)) < 0.01 &&
        Math.abs(Number(after.playerY) - Number(before.playerY)) < 0.01,
      'stick drift inside the dead zone does not move the ship',
    );

    // A and B do nothing in a run.
    await tap(page, A);
    await tap(page, B);
    check((await diag(page)).state === 'PLAYING', 'A and B do not interrupt a run');

    /* ---- pause ------------------------------------------------------- */
    console.info('\n  pause');
    // A fresh run on a course an unsteered ship survives for about 14 s: the
    // steering above can leave it seconds from a crash.
    await page.goto(url.replace(/seed=\d+/, 'seed=5'));
    check(await waitState(page, 'MENU'), 'menu before the pause checks');
    await frames(page, 5);
    await tap(page, A);
    check(await waitState(page, 'PLAYING'), 'a fresh run for the pause checks');
    await tap(page, START);
    check(await waitState(page, 'PAUSED'), 'Start pauses');
    await frames(page, 3);
    check((await focusedText(page)) === 'Resume', 'Resume is focused in the pause menu');
    const pausedSteps = Number((await diag(page)).steps);
    await setAxes(page, 1, 0);
    await page.waitForTimeout(300);
    await setAxes(page, 0, 0);
    await frames(page, 3);
    check(Number((await diag(page)).steps) === pausedSteps, 'simulation stays frozen while paused');
    // Moving the stick while paused navigated; put focus back on Resume.
    await tap(page, START);
    check(await waitState(page, 'PLAYING'), 'Start resumes');
    await tap(page, START);
    check(await waitState(page, 'PAUSED'), 'Start pauses again');
    await tap(page, B);
    check(await waitState(page, 'PLAYING'), 'B resumes from the pause menu');

    /* ---- settings from pause ----------------------------------------- */
    console.info('\n  settings');
    await tap(page, START);
    check(await waitState(page, 'PAUSED'), 'paused for settings');
    await frames(page, 3);
    for (let i = 0; i < 6 && (await focusedText(page)) !== 'Settings'; i += 1) await tap(page, DOWN);
    check((await focusedText(page)) === 'Settings', 'D-pad reaches Settings in the pause menu');
    await tap(page, A);
    check(await waitState(page, 'SETTINGS'), 'A opens Settings');
    await frames(page, 3);

    const selectedTab = async (): Promise<string> =>
      page.evaluate<string>(`(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent || '').trim()`);
    const firstTab = await selectedTab();
    await tap(page, RB);
    const secondTab = await selectedTab();
    check(secondTab !== firstTab && secondTab !== '', `RB switches tab (${firstTab} → ${secondTab})`);
    await tap(page, LB);
    check((await selectedTab()) === firstTab, 'LB switches back');

    // Controls tab shows the controller map.
    while ((await selectedTab()) !== 'Controls') await tap(page, RB);
    const controllerNote = await page.evaluate<boolean>(
      `[...document.querySelectorAll('.section-title')].some((h) => h.textContent === 'Controller')`,
    );
    check(controllerNote, 'Controls tab lists the controller buttons');
    const vibrationEnabled = await page.evaluate<boolean>(
      `(() => { const t = [...document.querySelectorAll('button[role="switch"]')].find((b) => b.textContent.includes('Vibration')); return Boolean(t && !t.disabled); })()`,
    );
    check(vibrationEnabled, 'Vibration switch is available with a rumble-capable controller');

    // Focus is on the tab just selected; walk down to the first slider.
    await frames(page, 2);
    let isRange = false;
    for (let i = 0; i < 20 && !isRange; i += 1) {
      await tap(page, DOWN);
      isRange = await page.evaluate<boolean>(
        `document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'range'`,
      );
    }
    check(isRange, 'D-pad reaches a slider');
    await shoot(page, '02-settings-controls-slider-focus');
    const sliderId = await page.evaluate<string>('document.activeElement.id');
    const valueBefore = await page.evaluate<string>('document.activeElement.value');
    await tap(page, RIGHT);
    await frames(page, 2);
    const valueAfter = await page.evaluate<string>(`document.getElementById('${sliderId}').value`);
    check(
      Number(valueAfter) !== Number(valueBefore),
      `D-pad right adjusts ${sliderId} (${valueBefore} → ${valueAfter})`,
    );
    await tap(page, LEFT);
    await frames(page, 2);
    const restored = await page.evaluate<string>(`document.getElementById('${sliderId}').value`);
    check(Number(restored) === Number(valueBefore), 'D-pad left adjusts it back');
    const focusStayed = await page.evaluate<string>('document.activeElement.id');
    check(focusStayed === sliderId, 'left/right on a slider does not move focus');

    // Walk the whole list down and back up. Every control focused on the way
    // must be scrolled fully into view, never left under the sticky tab bar.
    const visibleInPanel = `(() => {
      const el = document.activeElement;
      const body = el && el.closest('.modal__body');
      if (!body || el.closest('.tabs')) return true;
      const r = el.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      const tabs = body.querySelector('.tabs');
      const top = tabs ? Math.max(b.top, tabs.getBoundingClientRect().bottom) : b.top;
      return r.top >= top - 1 && r.bottom <= b.bottom + 1;
    })()`;
    const hidden: string[] = [];
    const visited: string[] = [];
    for (const direction of [DOWN, UP]) {
      let last = '';
      for (let i = 0; i < 25; i += 1) {
        await tap(page, direction);
        await page.waitForTimeout(150);
        const label = await focusedText(page);
        if (label === last) break;
        last = label;
        visited.push(label);
        if (!(await page.evaluate<boolean>(visibleInPanel))) hidden.push(label);
      }
    }
    check(visited.length > 6, `walked ${visited.length} controls down and up`);
    check(hidden.length === 0, `every focused control fully visible (hidden: ${hidden.join(', ') || 'none'})`);

    await page.evaluate(
      `[...document.querySelectorAll('.section-title')].find((h) => h.textContent === 'Controller')?.scrollIntoView({ block: 'center' })`,
    );
    await shoot(page, '03-settings-controller-map');

    // B closes Settings from anywhere in it.
    await tap(page, B);
    check(await waitState(page, 'PAUSED'), 'B leaves Settings back to the pause menu');
    await frames(page, 3);
    await tap(page, START);
    check(await waitState(page, 'PLAYING'), 'Start resumes after settings');

    /* ---- game over, held stick, restart ------------------------------ */
    console.info('\n  game over');
    // Hold the stick left until the run ends: pinned to the wall, the ship
    // crashes. A direction held into the results screen must not move focus.
    await setAxes(page, -1, 0);
    const ended = await waitState(page, 'GAME_OVER', 180_000);
    check(ended, 'run ends in GAME_OVER');
    if (ended) {
      const effects = await page.evaluate<number>('window.__pad.vibrationActuator.effects.length');
      check(effects > 0, `controller rumbled on impact (${effects} effect(s))`);
      await page.waitForTimeout(1200); // well past the hold-to-repeat delay
      // Revive when this run may be carried on, otherwise Restart.
      check(
        await page.evaluate<boolean>(
          `document.activeElement?.matches('.screen--results .button--primary') ?? false`,
        ),
        `held stick does not move focus on the results screen (focus: "${await focusedText(page)}")`,
      );
      await setAxes(page, 0, 0);
      await page.waitForTimeout(500); // results buttons arm after 450 ms
      await tap(page, A);
      check(await waitState(page, 'PLAYING'), 'A flies on from the results screen');
    }

    /* ---- back to the menu -------------------------------------------- */
    await tap(page, START);
    check(await waitState(page, 'PAUSED'), 'paused');
    await frames(page, 3);
    for (let i = 0; i < 8 && (await focusedText(page)) !== 'Main Menu'; i += 1) await tap(page, DOWN);
    await tap(page, A);
    check(await waitState(page, 'MENU'), 'Main Menu from the pause menu');

    /* ---- non-standard controller ------------------------------------- */
    console.info('\n  non-standard controller');
    await page.evaluate('window.__setNonStandard()');
    await frames(page, 4);
    await frames(page, 3);
    check((await focusedText(page)) === 'Play', 'Play focused');
    await page.evaluate('window.__pad.axes[9] = 0.142857'); // hat down
    await frames(page, 2);
    await page.evaluate('window.__pad.axes[9] = 3.2857'); // neutral
    await frames(page, 2);
    check((await focusedText(page)).startsWith('Daily challenge'), 'hat D-pad navigates on a generic pad');
    await page.evaluate('window.__pad.axes[9] = -1'); // hat up
    await frames(page, 2);
    await page.evaluate('window.__pad.axes[9] = 3.2857');
    await frames(page, 2);
    await tap(page, 0);
    check(await waitState(page, 'PLAYING'), 'button 0 starts a run on a generic pad');
    const g0 = await diag(page);
    await setAxes(page, 1, 0);
    await moved(page, 'playerX', 1, Number(g0.playerX) + 0.5);
    const g1 = await diag(page);
    await setAxes(page, 0, 0);
    check(Number(g1.playerX) > Number(g0.playerX) + 0.5, 'generic pad stick steers');
    await tap(page, 9);
    check(await waitState(page, 'PAUSED'), 'generic pad Start pauses');

    /* ---- disconnect ----------------------------------------------------- */
    await page.evaluate('window.__pad.connected = false');
    await frames(page, 3);
    check((await diag(page)).gamepads === 0, 'disconnect is noticed');

    /* ---- keyboard still works --------------------------------------- */
    await page.keyboard.press('Escape');
    check(await waitState(page, 'PLAYING'), 'keyboard Escape still resumes');
    const k0 = await diag(page);
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(400);
    await page.keyboard.up('KeyD');
    const k1 = await diag(page);
    check(Number(k1.playerX) > Number(k0.playerX) + 0.3, 'keyboard still steers');
    check(
      (await page.evaluate<string | undefined>('document.body.dataset.input')) === undefined,
      'keyboard use clears the controller focus ring',
    );

    check(consoleErrors.length === 0, `no console errors (${consoleErrors.length})`);
    for (const error of consoleErrors) console.error(`      ${error}`);
  } finally {
    await browser.close();
    if (server) await new Promise<void>((resolve) => server!.httpServer.close(() => resolve()));
  }

  console.info(`\n${failures.length === 0 ? 'PASS' : `FAIL (${failures.length})`}`);
  if (failures.length > 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
