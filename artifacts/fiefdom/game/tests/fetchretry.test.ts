import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AssetLoadError, fetchBytes, fetchJson, fetchOptionalBytes } from '../src/engine/fetchRetry';

const realFetch = globalThis.fetch;
const quiet = console.warn;
const fast = { delays: [1, 1] };

function stub(responses: (() => Promise<Response>)[]) {
  let calls = 0;
  globalThis.fetch = (async () => {
    const r = responses[Math.min(calls, responses.length - 1)];
    calls++;
    return r();
  }) as typeof fetch;
  return () => calls;
}

const ok = (body: string) => () => Promise.resolve(new Response(body, { status: 200 }));
const fail = () => Promise.reject(new TypeError('Failed to fetch'));

test('a download that fails twice is retried and then succeeds', async t => {
  console.warn = () => {};
  t.after(() => { globalThis.fetch = realFetch; console.warn = quiet; });
  const calls = stub([fail, () => Promise.resolve(new Response('x', { status: 502 })), ok('{"a":1}')]);
  assert.deepEqual(await fetchJson('/m.json', fast), { a: 1 });
  assert.equal(calls(), 3);
});

test('after the retries it fails with the URL, instead of hanging', async t => {
  console.warn = () => {};
  t.after(() => { globalThis.fetch = realFetch; console.warn = quiet; });
  const calls = stub([fail]);
  await assert.rejects(fetchBytes('/assets/models/wall.glb', fast), (e: unknown) =>
    e instanceof AssetLoadError && e.url === '/assets/models/wall.glb' && /tried 3 times/.test(e.message));
  assert.equal(calls(), 3);
});

test('a 404 is an answer: optional downloads get null, required ones fail at once', async t => {
  t.after(() => { globalThis.fetch = realFetch; });
  const calls = stub([() => Promise.resolve(new Response('', { status: 404 }))]);
  assert.equal(await fetchOptionalBytes('/a.anim.bin', fast), null);
  await assert.rejects(fetchBytes('/a.bin', fast), AssetLoadError);
  assert.equal(calls(), 2);
});

test('a download that stops sending is aborted and retried', async t => {
  console.warn = () => {};
  t.after(() => { globalThis.fetch = realFetch; console.warn = quiet; });
  let calls = 0;
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    calls++;
    if (calls > 1) return Promise.resolve(new Response('done'));
    // Never answers until aborted, like a stalled connection.
    return new Promise((_res, rej) => {
      init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    });
  }) as typeof fetch;
  const buf = await fetchBytes('/stalled.png', { ...fast, idleMs: 20 });
  assert.equal(new TextDecoder().decode(buf), 'done');
  assert.equal(calls, 2);
});
