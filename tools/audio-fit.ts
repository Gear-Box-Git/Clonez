/** Prints a `mix` line for every tune, so that each part sits at the same loudness everywhere. Paste into src/audio/songs.ts. */
import { createServer } from 'vite';
import { open } from './browser';

const WANT = { lead: -27, bass: -29.5, comp: -34, arp: -36, drums: -32 }, QUIET = { puzzle: { drums: -38 }, copycat: { drums: -34.5 } } as Record<string, Partial<typeof WANT>>;
const server = await createServer({ configFile: false, cacheDir: '/tmp/clonez-audio-vite', appType: 'custom', optimizeDeps: { noDiscovery: true }, logLevel: 'error', server: { port: 5398, hmr: false, watch: null } });
server.middlewares.use('/lab', (_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html>'); });
await server.listen();
const { page, close } = await open(`${server.resolvedUrls!.local[0]}lab`);
const lines = await page.evaluate(`(async () => {
  const lab = await import('/tools/audio-lab.ts'), { SONGS } = await import('/src/audio/songs.ts'), out = {};
  for (const id of Object.keys(SONGS)) {
    const args = ['menu', 'last', 'copycat', 'puzzle', 'results'].includes(id) ? [id, undefined] : ['match', id];
    const calm = await lab.stems(...args, 0), hot = await lab.stems(...args, 0.4);
    out[id] = { ...calm, arp: hot.arp, mix: SONGS[id].mix ?? [0, 0, 0, 0, 0] };
  }
  return out;
})()`) as Record<string, Record<keyof typeof WANT, number> & { mix: number[] }>;
for (const [id, got] of Object.entries(lines)) {
  const want = { ...WANT, ...QUIET[id] };
  console.log(id, JSON.stringify((Object.keys(WANT) as (keyof typeof WANT)[]).map((k, i) => Math.round((got.mix[i] + want[k] - got[k]) * 2) / 2)));
}
await close(); await server.close(); process.exit(0);
