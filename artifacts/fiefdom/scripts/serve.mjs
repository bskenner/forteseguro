import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../', import.meta.url));
process.env.STATIC_DIR = `${dir}dist/public`;
process.env.DATA_DIR ||= `${dir}data`;
process.env.BASE_PATH ||= '/fiefdom/';
if (!process.env.PORT) throw new Error('PORT must be supplied by the managed workflow.');
// A publish must not silently put accounts and saves on ephemeral storage.
if (process.env.REPLIT_DEPLOYMENT === '1') {
  throw new Error('Publishing blocked: original accounts/saves use local files. Approve and configure durable storage before publishing.');
}
await import('../game/docker/server.mjs');
