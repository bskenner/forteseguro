import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../', import.meta.url));
process.env.STATIC_DIR = `${dir}dist/public`;
process.env.BASE_PATH ||= '/fiefdom/';
if (!process.env.PORT) throw new Error('PORT must be supplied by the managed workflow.');
await import('../game/docker/server.mjs');
