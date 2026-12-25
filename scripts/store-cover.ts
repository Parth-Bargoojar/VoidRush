/**
 * TURBINE RUSH — how the store covers are drawn: the game's turbine seen from
 * beside its axis in the real engine, with the title over it. CrazyGames allows
 * no words but the title, no icons and no borders. Used by store-covers.ts, and
 * by store-videos.ts, as a video has to open on its cover.
 */

import type { Browser } from 'playwright';
import { RUSH, TURBINE, type Letters } from '../src/ui/lettering';

export interface Cover {
  name: string;
  width: number;
  height: number;
  /** The camera: distance to the fan, offset from the axis, yaw, pitch, field of view. */
  view: readonly [distance: number, x: number, y: number, yaw: number, pitch: number, fov: number];
  /** Moves the picture across the frame, in fractions of it. */
  shift: readonly [x: number, y: number];
  /** The title's centre and width, in fractions of the frame, and its tilt. */
  title: readonly [x: number, y: number, width: number, tilt: number];
}

export const COVERS: readonly Cover[] = [
  { name: 'cover-landscape-1920x1080', width: 1920, height: 1080, view: [13, 6, -4, 0.45, 0.28, 85], shift: [0.18, 0], title: [0.292, 0.54, 0.5, -7] },
  { name: 'cover-portrait-800x1200', width: 800, height: 1200, view: [13, 6, -4, 0.45, 0.28, 96], shift: [-0.09, -0.15], title: [0.5, 0.79, 0.86, -7] },
  { name: 'cover-square-800x800', width: 800, height: 800, view: [13, 6, -4, 0.45, 0.28, 92], shift: [-0.03, -0.17], title: [0.5, 0.735, 0.78, -7] },
];

/**
 * Runs in the page. Plain JavaScript in a string, as the modules it loads are
 * served by Vite rather than resolved from here. Leaves the frame on the stage
 * and returns where the tunnel's far end is in it.
 */
const capture = (cover: Cover): string => `(async () => {
  const [{ Game }, { Renderer }, { DEFAULT_SETTINGS }, { Vector3 }] = await Promise.all([
    import('/src/game/Game.ts'),
    import('/src/rendering/Renderer.ts'),
    import('/src/persistence/SettingsStorage.ts'),
    import('/node_modules/.vite/deps/three.js'),
  ]);
  const { width: W, height: H, view, shift } = ${JSON.stringify(cover)};
  const canvas = document.getElementById('stage');
  const renderer = new Renderer(canvas);
  renderer.applySettings({ ...DEFAULT_SETTINGS, quality: 'ultra', cameraShake: 0 });
  renderer.resize(W, H);
  renderer.setLook('spectrum', 'comet');
  const [distance, x, y, yaw, pitch, fov] = view;
  const { camera, cameraController } = renderer;
  const update = cameraController.update.bind(cameraController);
  cameraController.update = (...args) => {
    update(...args);
    camera.position.set(x, y, 0);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.fov = fov;
    camera.setViewOffset(W, H, -shift[0] * W, -shift[1] * H, W, H);
    camera.updateMatrixWorld();
  };

  const game = new Game({ seed: 11 });
  game.startRun(11);
  let fan;
  while (!fan) {
    game.step(1 / 120);
    const next = game.world.active
      .filter((o) => o.state === 'APPROACHING')
      .sort((a, b) => a.zeroDistance - b.zeroDistance)[0];
    if (game.phase !== 'FLYING' || game.time > 120) throw new Error('the run ended before the shot');
    if (!next) continue;
    if (next.type === 'FAN' && next.zeroDistance - game.distance <= distance) fan = next;
    game.player.x += (next.plannedX - game.player.x) * 0.03;
    game.player.y += (next.plannedY - game.player.y) * 0.03;
  }
  // The fan alone, in the opening phase's blue and gold: the colours of the logo.
  game.world.active.splice(0, game.world.active.length, fan);
  game.world.energy.clear(game.distance);
  game.state.tier = 'INTRO';
  renderer.render(game, 4, false);
  for (let i = 0; i < 8; i += 1) renderer.render(game, 0.2, false);
  const frame = document.createElement('canvas');
  frame.width = canvas.width;
  frame.height = canvas.height;
  frame.getContext('2d').drawImage(canvas, 0, 0);
  window.frame = frame;
  const end = new Vector3(0, 0, -400).project(camera);
  return [(end.x + 1) / 2, (1 - end.y) / 2];
})()`;

/** Streaks the picture outward from the tunnel's end, and lights it from there. */
const compose = (cover: Cover, end: readonly number[]): string => `(() => {
  const W = ${cover.width * 2}, H = ${cover.height * 2};
  const cx = ${end[0]} * W, cy = ${end[1]} * H, reach = Math.hypot(W, H) / 2;
  const { frame } = window;
  const layer = () => {
    const made = document.createElement('canvas');
    made.width = W;
    made.height = H;
    return [made, made.getContext('2d')];
  };
  const [blur, b] = layer();
  const STEPS = 120;
  for (let i = 0; i < STEPS; i += 1) {
    const s = 1 + (i / STEPS) * 0.13;
    b.globalAlpha = 1 / (i + 1);
    b.drawImage(frame, cx - cx * s, cy - cy * s, W * s, H * s);
  }
  b.globalAlpha = 1;
  b.globalCompositeOperation = 'destination-in';
  const mask = b.createRadialGradient(cx, cy, reach * 0.7, cx, cy, reach * 1.05);
  mask.addColorStop(0, 'rgba(0,0,0,0)');
  mask.addColorStop(1, 'rgba(0,0,0,1)');
  b.fillStyle = mask;
  b.fillRect(0, 0, W, H);

  const o = document.getElementById('out').getContext('2d');
  o.filter = 'brightness(1.22) contrast(1.1) saturate(1.28)';
  o.drawImage(frame, 0, 0, W, H);
  o.drawImage(blur, 0, 0);
  o.filter = 'none';
  // Blue light pouring out of the tunnel.
  o.globalCompositeOperation = 'screen';
  const light = o.createRadialGradient(cx, cy, 0, cx, cy, reach * 1.1);
  light.addColorStop(0, 'rgba(225,248,255,1)');
  light.addColorStop(0.05, 'rgba(150,226,255,.92)');
  light.addColorStop(0.16, 'rgba(40,150,255,.55)');
  light.addColorStop(0.45, 'rgba(16,84,230,.28)');
  light.addColorStop(1, 'rgba(10,56,190,.18)');
  o.fillStyle = light;
  o.fillRect(0, 0, W, H);
})()`;

const paths = (letters: Letters): string =>
  letters.map(([x, d]) => `<path d="${d}" transform="translate(${x} 0)"/>`).join('');

/** The title: white steel over hazard yellow, cut deep, both lines equally wide. */
function title(): string {
  const WIDTH = 626;
  const scale = WIDTH / 394;
  const TOP = paths(TURBINE);
  const BOTTOM = `<g transform="translate(0 116) scale(${scale})">${paths(RUSH)}</g>`;
  const DEPTH = 20;
  const sides = Array.from({ length: DEPTH }, (_, i) => {
    const at = DEPTH - i;
    return `<g transform="translate(${at * 0.35} ${at})"><g fill="#0b3f8f">${TOP}</g><g fill="#b34700">${BOTTOM}</g></g>`;
  }).join('');
  return `<svg class="title" viewBox="0 0 ${WIDTH} ${116 + 100 * scale + DEPTH}" fill-rule="evenodd">
    <defs>
      <linearGradient id="steel" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#f2f9ff"/><stop offset="1" stop-color="#a9d3ff"/>
      </linearGradient>
      <linearGradient id="gold" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#fff27a"/><stop offset=".45" stop-color="#ffd01f"/><stop offset="1" stop-color="#ff9500"/>
      </linearGradient>
    </defs>
    <g stroke="#040b1c" stroke-width="26" stroke-linejoin="round" fill="#040b1c">
      <g>${TOP}<g transform="translate(0 116) scale(${scale})" stroke-width="${26 / scale}">${paths(RUSH)}</g></g>
      <g transform="translate(${DEPTH * 0.35} ${DEPTH})">${TOP}<g transform="translate(0 116) scale(${scale})" stroke-width="${26 / scale}">${paths(RUSH)}</g></g>
    </g>
    ${sides}
    <g fill="url(#steel)">${TOP}</g>
    <g fill="url(#gold)">${BOTTOM}</g>
  </svg>`;
}

const layout = ({ width, height, title: [x, y, w, tilt] }: Cover): string => `<!doctype html><style>
  body { margin: 0; background: #05080d; }
  .cover { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  #out { position: absolute; inset: 0; width: 100%; height: 100%; }
  .title { position: absolute; left: ${x * 100}%; top: ${y * 100}%; width: ${w * 100}%; overflow: visible;
    transform: translate(-50%, -50%) rotate(${tilt}deg) skewX(-9deg);
    filter: drop-shadow(0 ${width * 0.008}px ${width * 0.012}px rgba(0, 8, 30, .65)); }
</style>
<div class="cover"><canvas id="out" width="${width * 2}" height="${height * 2}"></canvas>${title()}</div>`;

export interface CoverArt {
  /** The finished cover. */
  cover: Buffer;
  /** Its two layers, at twice the size: the picture, and the title on nothing. */
  picture: Buffer;
  title: Buffer;
  /** Where the tunnel's far end is, in fractions of the frame. */
  end: readonly [x: number, y: number];
}

/** Draws a cover at `scale` times its size. `origin` is a running Vite server. */
export async function drawCover(
  browser: Browser,
  origin: string,
  cover: Cover,
  scale = 1,
): Promise<CoverArt> {
  const { width, height } = cover;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  await page.route('**/cover-stage', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<canvas id="stage" style="display:block;width:${width}px;height:${height}px"></canvas>`,
    }),
  );
  await page.goto(`${origin}/cover-stage`);
  const end = await page.evaluate<[number, number]>(capture(cover));
  await page.evaluate((html) => {
    document.documentElement.innerHTML = html;
  }, layout(cover));
  await page.evaluate(compose(cover, end));
  const shot = (): Promise<Buffer> =>
    page.locator('.cover').screenshot({ type: 'png', omitBackground: true });
  const full = await shot();
  await page.addStyleTag({ content: '.title { visibility: hidden; }' });
  const picture = await shot();
  await page.addStyleTag({
    content: 'body { background: none; } #out { display: none; } .title { visibility: visible; }',
  });
  const title = await shot();
  await page.close();

  // Drawn at twice the size, then brought down for clean edges.
  const size = { width: Math.round(width * scale), height: Math.round(height * scale) };
  const small = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
  await small.setContent(
    `<style>body{margin:0}img{display:block;width:100vw;height:100vh}</style>` +
      `<img src="data:image/png;base64,${full.toString('base64')}">`,
  );
  await small.locator('img').evaluate((img: HTMLImageElement) => img.decode());
  const done = await small.screenshot({ type: 'png' });
  await small.close();
  return { cover: done, picture, title, end };
}
