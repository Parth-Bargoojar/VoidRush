/**
 * TURBINE RUSH — makes the two preview videos CrazyGames asks for, in store/:
 * 16:9 and 2:3, silent, opening on the cover. Everything after the cover is the
 * real game, flown by a pilot and filmed frame by frame. Needs a GPU, and
 * ffmpeg on the path: `npm run videos`, or `npm run videos landscape`.
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createServer } from 'vite';
import { COVERS, drawCover, type CoverArt } from './store-cover';
import type { Shot } from './store-film';

const OUT_DIR = path.resolve('store');
const PORT = 4177;
const FPS = 60;
/** Shots filmed at once, each in a browser of its own. */
const CAMERAS = 3;

/** Every shot starts and ends as the ship clears an obstacle, so cuts fall on the beat. */
const SHOTS: readonly Shot[] = [
  { seed: 5, from: 31.3, to: 34.85, theme: 'spectrum', streak: 'comet', opening: true },
  { seed: 20, from: 54.45, to: 57.4, theme: 'ember', streak: 'sparks', crashAt: 52.32 },
  { seed: 81, from: 57.62, to: 60.14, theme: 'monolith', streak: 'comet' },
  { seed: 9, from: 131.77, to: 134.38, theme: 'glacier', streak: 'comet' },
  { seed: 20, from: 78.2, to: 80.5, theme: 'spectrum', streak: 'plasma' },
  { seed: 42, from: 158.82, to: 162.54, theme: 'neon', streak: 'prism' },
];

/** The page's size and how far it is enlarged, which sets how big the HUD is. */
const FORMATS = [
  { id: 'landscape', name: 'video-landscape-1920x1080', width: 1024, height: 576, ratio: 1.875, cover: 0 },
  { id: 'portrait', name: 'video-portrait-1080x1620', width: 540, height: 810, ratio: 2, cover: 1 },
] as const;
type Format = (typeof FORMATS)[number];

const dataUrl = (png: Buffer): string => `data:image/png;base64,${png.toString('base64')}`;

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)),
    );
  });
}

const launch = (): Promise<Browser> =>
  chromium.launch({ channel: 'chromium', args: ['--enable-gpu', '--ignore-gpu-blocklist'] });

/** Films one shot into `dir` as numbered pictures. Returns how many. */
async function filmShot(format: Format, shot: Shot, art: CoverArt, dir: string): Promise<number> {
  const browser = await launch();
  try {
    const page = await browser.newPage({
      viewport: { width: format.width, height: format.height },
      deviceScaleFactor: format.ratio,
    });
    page.on('pageerror', (error) => console.error(error.message));
    await page.route('**/film-set', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(`http://localhost:${PORT}/film-set`);
    const frames = await page.evaluate<number, [Shot, unknown]>(
      async ([wanted, layers]) => {
        const set = await import(/* @vite-ignore */ ['', 'scripts', 'store-film.tsx'].join('/'));
        return set.film(wanted, layers);
      },
      [
        shot,
        shot.opening
          ? { picture: dataUrl(art.picture), title: dataUrl(art.title), end: art.end }
          : null,
      ],
    );
    await mkdir(dir, { recursive: true });
    for (let i = 0; i < frames; i += 1) {
      await page.evaluate('window.nextFrame()');
      const picture = await page.screenshot({ type: 'jpeg', quality: 96 });
      await writeFile(path.join(dir, `${String(i).padStart(4, '0')}.jpg`), picture);
    }
    return frames;
  } finally {
    await browser.close();
  }
}

const server = await createServer({
  server: { port: PORT, strictPort: true, hmr: false },
  logLevel: 'error',
});
await server.listen();
const html = await server.transformIndexHtml(
  '/film-set',
  '<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body></body></html>',
);
const work = await mkdtemp(path.join(tmpdir(), 'turbine-rush-film-'));
try {
  await mkdir(OUT_DIR, { recursive: true });
  const wanted = FORMATS.filter((f) => !process.argv[2] || f.id === process.argv[2]);
  const still = await launch();
  const arts = await Promise.all(
    wanted.map((f) =>
      drawCover(
        still,
        `http://localhost:${PORT}`,
        COVERS[f.cover]!,
        (f.width * f.ratio) / COVERS[f.cover]!.width,
      ),
    ),
  );
  await still.close();

  const queue = wanted.flatMap((format, f) =>
    SHOTS.map((shot, s) => ({ format, shot, art: arts[f]!, dir: path.join(work, format.id, String(s)) })),
  );
  await Promise.all(
    Array.from({ length: CAMERAS }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const frames = await filmShot(job.format, job.shot, job.art, job.dir);
        console.info(`filmed ${path.relative(work, job.dir)}: ${frames} frames`);
      }
    }),
  );

  for (const format of wanted) {
    const inputs = SHOTS.flatMap((_, s) => [
      '-framerate', String(FPS), '-i', path.join(work, format.id, String(s), '%04d.jpg'),
    ]);
    const joined = SHOTS.map((_, s) => `[${s}:v]`).join('');
    await run('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error', ...inputs,
      '-filter_complex',
      `${joined}concat=n=${SHOTS.length}:v=1:a=0,` +
        'scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p[v]',
      '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '17',
      // CrazyGames takes 50 MB at most.
      '-maxrate', '17M', '-bufsize', '34M', '-profile:v', 'high',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-movflags', '+faststart', path.join(OUT_DIR, `${format.name}.mp4`),
    ]);
    console.info(`wrote store/${format.name}.mp4`);
  }
} finally {
  await server.close();
  if (process.env.KEEP_FRAMES) console.info(`frames kept in ${work}`);
  else await rm(work, { recursive: true, force: true });
}
