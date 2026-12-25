/**
 * TURBINE RUSH — makes the three covers CrazyGames asks for, in store/. Needs a
 * GPU to draw at full quality: `npm run covers`
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { COVERS, drawCover } from './store-cover';

const OUT_DIR = path.resolve('store');
const PORT = 4176;

const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  await mkdir(OUT_DIR, { recursive: true });
  for (const cover of COVERS) {
    const art = await drawCover(browser, `http://localhost:${PORT}`, cover);
    await writeFile(path.join(OUT_DIR, `${cover.name}.png`), art.cover);
    console.info(`wrote store/${cover.name}.png`);
  }
} finally {
  await browser.close();
  await server.close();
}
