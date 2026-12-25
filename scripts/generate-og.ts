/**
 * TURBINE RUSH — share image pipeline.
 *
 * Makes the 1200x630 picture shown when a link to the game is shared: a frame
 * from the real engine, a run flying at a fan, with the logo beside it. Needs a
 * GPU to draw at full quality. Re-run after changing the graphics or the logo:
 *
 *   npm run og
 */

import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { Wordmark } from '../src/ui/Wordmark';

const PUBLIC = path.resolve('public');
const WIDTH = 1200;
const HEIGHT = 630;

/** The run, and how far from the fan it is when the picture is taken. */
const SCENE = {
  seed: 11,
  obstacle: 'FAN',
  distance: 17.8,
  /** Where the tunnel's centre sits across the picture; the logo gets the rest. */
  centreX: 0.755,
};

/**
 * Runs in the page. Plain JavaScript in a string, as the modules it loads are
 * served by Vite rather than resolved from here.
 */
const CAPTURE = `(async () => {
  const [{ Game }, { Renderer }, { DEFAULT_SETTINGS }] = await Promise.all([
    import('/src/game/Game.ts'),
    import('/src/rendering/Renderer.ts'),
    import('/src/persistence/SettingsStorage.ts'),
  ]);
  const W = ${WIDTH}, H = ${HEIGHT}, scene = ${JSON.stringify(SCENE)};
  const canvas = document.getElementById('stage');
  const renderer = new Renderer(canvas);
  renderer.applySettings({ ...DEFAULT_SETTINGS, quality: 'ultra', cameraShake: 0 });
  renderer.resize(W, H);
  const controller = renderer.cameraController;
  const update = controller.update.bind(controller);
  controller.update = (...args) => {
    update(...args);
    renderer.camera.setViewOffset(W, H, (0.5 - scene.centreX) * W, 0, W, H);
  };

  const game = new Game({ seed: scene.seed });
  game.startRun(scene.seed);
  const nearest = () =>
    game.world.active
      .filter((o) => o.state === 'APPROACHING')
      .sort((a, b) => a.zeroDistance - b.zeroDistance)[0];
  for (;;) {
    const target = nearest();
    if (game.phase !== 'FLYING' || game.time > 120) throw new Error('the run ended before the shot');
    if (target) {
      if (target.type === scene.obstacle && target.zeroDistance - game.distance <= scene.distance) break;
      // Fly each opening, so the run lives long enough to get there.
      game.player.x += (target.plannedX - game.player.x) * 0.03;
      game.player.y += (target.plannedY - game.player.y) * 0.03;
    }
    game.step(1 / 120);
  }

  // Dead centre, in the opening phase's blue and gold: the colours of the logo.
  game.player.x = 0;
  game.player.y = 0;
  game.state.tier = 'INTRO';
  renderer.render(game, 4, false);
  for (let i = 0; i < 8; i += 1) renderer.render(game, 0.2, false);
  return canvas.toDataURL('image/png');
})()`;

/** Streaks the picture outward from the vanishing point, sharp in the middle. */
const COMPOSE = `(async () => {
  const W = ${WIDTH * 2}, H = ${HEIGHT * 2}, cx = W * ${SCENE.centreX}, cy = H / 2;
  const frame = document.getElementById('frame');
  await frame.decode();
  const blur = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const b = blur.getContext('2d');
  const STEPS = 40;
  for (let i = 0; i < STEPS; i += 1) {
    const s = 1 + (i / STEPS) * 0.16;
    b.globalAlpha = 1 / (i + 1);
    b.drawImage(frame, cx - cx * s, cy - cy * s, W * s, H * s);
  }
  b.globalAlpha = 1;
  b.globalCompositeOperation = 'destination-in';
  const mask = b.createRadialGradient(cx, cy, H * 0.44, cx, cy, H * 0.8);
  mask.addColorStop(0, 'rgba(0,0,0,0)');
  mask.addColorStop(1, 'rgba(0,0,0,1)');
  b.fillStyle = mask;
  b.fillRect(0, 0, W, H);
  const out = document.getElementById('out');
  const o = out.getContext('2d');
  o.drawImage(frame, 0, 0, W, H);
  o.drawImage(blur, 0, 0);
  frame.remove();
})()`;

const layout = (frame: string): string => `<!doctype html><style>
  body { margin: 0; background: #05080d; }
  .card { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden;
    font-family: 'Segoe UI', system-ui, sans-serif; }
  #out { position: absolute; inset: 0; width: 100%; height: 100%; filter: contrast(1.06) saturate(1.12); }
  .shade { position: absolute; inset: 0; background:
    linear-gradient(90deg, rgba(4,8,15,.62) 0%, rgba(4,8,15,.6) 34%, rgba(4,8,15,.3) 48%, rgba(4,8,15,0) 60%); }
  .text { position: absolute; left: 60px; top: 0; bottom: 0; width: 535px; display: flex;
    flex-direction: column; justify-content: center; }
  .wordmark { display: block; width: 100%; overflow: visible; filter: drop-shadow(0 6px 24px rgba(0,0,0,.6)); }
  .wordmark__hoop { stroke: #f4fbff;
    filter: drop-shadow(0 0 9px rgba(120,214,255,.95)) drop-shadow(0 0 32px rgba(56,170,255,.75)); }
  .line { margin: 34px 0 0; color: #fff; font-size: 37px; line-height: 1.25; font-weight: 700;
    text-shadow: 0 2px 14px rgba(0,0,0,.7); }
  .line b { color: #ffd447; font-weight: 700; }
</style>
<img id="frame" src="${frame}">
<div class="card">
  <canvas id="out" width="${WIDTH * 2}" height="${HEIGHT * 2}"></canvas>
  <div class="shade"></div>
  <div class="text">
    ${renderToStaticMarkup(createElement(Wordmark))}
    <p class="line">Dodge. Thread the gap.<br><b>Go faster.</b></p>
  </div>
</div>`;

const server = await createServer({ server: { port: 4176, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  const stage = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 2,
  });
  await stage.route('**/og-stage', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<canvas id="stage" style="display:block;width:${WIDTH}px;height:${HEIGHT}px"></canvas>`,
    }),
  );
  await stage.goto('http://localhost:4176/og-stage');
  const frame = await stage.evaluate<string>(CAPTURE);

  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  await page.setContent(layout(frame));
  await page.evaluate(COMPOSE);
  const card = page.locator('.card');

  // The page links the JPEG: chat apps skip previews that are too heavy. The
  // PNGs keep links shared before it existed working.
  await writeFile(path.join(PUBLIC, 'og-image.jpg'), await card.screenshot({ type: 'jpeg', quality: 90 }));
  const png = await card.screenshot({ type: 'png' });
  await writeFile(path.join(PUBLIC, 'og-image.png'), png);
  await writeFile(path.join(PUBLIC, 'twitter-image.png'), png);
  console.info('wrote public/og-image.jpg, og-image.png and twitter-image.png');
} finally {
  await browser.close();
  await server.close();
}
