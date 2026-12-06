import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchRuntime, noticeIsWarning } from '../src/net/match';
import type { MatchView } from '../src/net/protocol';
import type { Net } from '../src/net/socket';

const net = { on: () => () => {}, onStatus: () => {} } as unknown as Net;
const view = {
  id: 'm-7f3a', map: { name: 'x', seed: 0 }, mode: 'ffa', difficulty: 'normal', aiLords: 2,
  players: [{ slot: 0, username: 'thomas', team: 1, host: true }, { slot: 1, username: 'anna', team: 2 }],
  seats: null,
} as unknown as MatchView;

test('every client names the AI lords the same, and another match names them differently', () => {
  const names = (you: number) => {
    const m = new MatchRuntime(view, you, net);
    return [0, 1, 2, 3].map(g => m.nameOfGlobal(g));
  };
  assert.deepEqual(names(0), names(1));
  assert.equal(names(0)[0], 'thomas');
  assert.match(names(0)[2], / the Blue$/);
  assert.match(names(0)[3], / the Violet$/);
  const other = new MatchRuntime({ ...view, id: 'm-0001' } as MatchView, 0, net);
  assert.notEqual(other.nameOfGlobal(2), names(0)[2]);
});

test('a rival who reports a loss is marked beaten even without their dead message', () => {
  let listener: ((m: unknown) => void) | null = null;
  const live = { serverProto: 2, on: (fn: (m: unknown) => void) => { listener = fn; return () => {}; },
    onStatus: () => {}, send: () => {} } as unknown as Net;
  const m = new MatchRuntime(view, 0, live);
  listener!({ t: 'out', slot: 1, win: false });
  assert.equal(m.remote.get(1)!.defeated, true);
});

test('rivalSides puts the other humans first and the AI lords after, on every client', () => {
  assert.deepEqual(new MatchRuntime(view, 0, net).rivalSides, [1, 2, 3]);
  assert.deepEqual(new MatchRuntime(view, 1, net).rivalSides, [0, 2, 3]);
});

test('server notices reach the game and the chat panel; go starts the clock', () => {
  let listener: ((m: unknown) => void) | null = null;
  const sent: unknown[] = [];
  const live = {
    serverProto: 2,
    on: (fn: (m: unknown) => void) => { listener = fn; return () => {}; },
    onStatus: () => {},
    send: (m: unknown) => sent.push(m),
  } as unknown as Net;
  const m = new MatchRuntime(view, 1, live);
  listener!({ t: 'note', msg: 'thomas lost the connection.' });
  assert.deepEqual(m.notices, [{ text: 'thomas lost the connection.', warn: true }]);
  assert.equal(m.chat.at(-1)!.sys, true);

  let started = 0;
  assert.equal(m.announceLoaded(), true);
  assert.deepEqual(sent, [{ t: 'loaded' }]);
  m.onStart(() => { started++; });
  listener!({ t: 'wait', for: ['thomas'] });
  assert.deepEqual(m.waitingFor, ['thomas']);
  listener!({ t: 'go' });
  listener!({ t: 'go' });
  assert.equal(started, 1);
  assert.equal(m.started, true);
});

test('on a server without the synchronised start, the game begins at once', () => {
  const old = { serverProto: 1, on: () => () => {}, onStatus: () => {}, send: () => {} } as unknown as Net;
  const m = new MatchRuntime(view, 1, old);
  assert.equal(m.announceLoaded(), false);
  assert.equal(m.started, true);
});

test('when the host is out, the AI lords it ran are beaten on the other clients', () => {
  let listener: ((m: unknown) => void) | null = null;
  const live = { serverProto: 2, on: (fn: (m: unknown) => void) => { listener = fn; return () => {}; },
    onStatus: () => {}, send: () => {} } as unknown as Net;
  const m = new MatchRuntime(view, 1, live);
  listener!({ t: 'out', slot: 0, win: false, lords: [2, 3] });
  assert.equal(m.remote.get(0)!.defeated, true);
  assert.equal(m.remote.get(2)!.defeated, true);
  assert.equal(m.remote.get(3)!.defeated, true);
});

test('a notice is a warning by its key, in any language', () => {
  assert.equal(noticeIsWarning('net.lostPlaying', 'qa perdeu a conexão.'), true);
  assert.equal(noticeIsWarning('net.left', 'qa saiu.'), true);
  assert.equal(noticeIsWarning('net.back', 'qa voltou.'), false);
  assert.equal(noticeIsWarning(undefined, 'qa left.'), true);
});

test('forfeit declares my factions dead, reports the loss, leaves and goes quiet', async () => {
  const sent: Record<string, unknown>[] = [];
  const live = { serverProto: 2, on: () => () => {}, onStatus: () => {},
    send: (x: Record<string, unknown>) => sent.push(x), flush: async () => {} } as unknown as Net;
  const host = new MatchRuntime(view, 0, live);
  await host.forfeit();
  assert.deepEqual(sent.filter(x => x.k === 'dead').map(x => x.g), [0, 2, 3]);
  assert.deepEqual(sent.filter(x => x.t === 'over'), [{ t: 'over', win: false }]);
  assert.equal(sent.at(-1)!.t, 'leave');
  sent.length = 0;
  host.tick(10, () => ({ buildings: [], soldiers: [] }));
  assert.equal(sent.length, 0);
});
