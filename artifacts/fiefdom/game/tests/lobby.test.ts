import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Lobby, ABANDON_MS } from '../docker/lobby.mjs';

interface FakeConnection {
  data: Record<string, unknown>;
  onMessage: ((msg: Record<string, unknown>) => void) | null;
  onClose: (() => void) | null;
  messages: Record<string, unknown>[];
  send(msg: Record<string, unknown>): void;
  sendRaw(text: string): void;
}

function connection() {
  const conn: FakeConnection = {
    data: {},
    onMessage: null,
    onClose: null,
    messages: [],
    send(msg) { this.messages.push(msg); },
    sendRaw(text) { this.messages.push(JSON.parse(text)); },
  };
  return {
    conn,
    send: (msg: Record<string, unknown>) => conn.onMessage?.(msg),
  };
}

function startedPair(mode: 'versus' | 'coop' = 'versus') {
  const lobby = new Lobby();
  const host = connection();
  const guest = connection();
  lobby.attach(host.conn, { id: 'host-id', username: 'host' });
  lobby.attach(guest.conn, { id: 'guest-id', username: 'guest' });
  host.send({
    t: 'create', name: 'validation test', map: { name: 'test map', seed: 1 },
    mode, aiLords: 0, maxPlayers: 2, difficulty: 'normal',
  });
  const match = host.conn.messages.find(message => message.t === 'match') as
    { match: { id: string } };
  guest.send({ t: 'join', id: match.match.id });
  guest.send({ t: 'ready', on: true });
  host.send({ t: 'start', seats: [{ x: 10, z: 10 }, { x: 20, z: 20 }] });
  host.conn.messages.length = 0;
  guest.conn.messages.length = 0;
  return { host, guest };
}

test('legitimate hostile damage is routed only to the target owner', () => {
  const { host, guest } = startedPair();
  host.send({
    t: 'sim', k: 'hit', g: 1, to: 1, kind: 'u', i: 7, n: 18,
  });
  const hits = guest.conn.messages.filter(message => message.t === 'sim');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].from, 0);
  assert.equal(hits[0].g, 1);
  assert.equal(hits[0].n, 18);
});

test('a loser\'s dead is still relayed after their over has ended the match', () => {
  const { host, guest } = startedPair();
  guest.send({ t: 'over', win: false });
  guest.send({ t: 'sim', k: 'dead', g: 1 });
  assert.equal(host.conn.messages.filter(m => m.t === 'out').length, 1);
  assert.deepEqual(host.conn.messages.filter(m => m.t === 'sim').map(m => m.k), ['dead']);
});

test('self, misaddressed and oversized hit reports are dropped', () => {
  const { host, guest } = startedPair();
  const attacks = [
    { t: 'sim', k: 'hit', g: 0, to: 0, kind: 'u', i: 7, n: 18 },
    { t: 'sim', k: 'hit', g: 1, to: 0, kind: 'u', i: 7, n: 18 },
    { t: 'sim', k: 'hit', g: 1, to: 1, kind: 'u', i: 7, n: 257 },
    { t: 'sim', k: 'hit', g: 1, to: 1, kind: 'unknown', i: 7, n: 18 },
  ];
  for (const attack of attacks) host.send(attack);
  assert.equal(guest.conn.messages.some(message => message.t === 'sim'), false);
});

test('friendly-fire hit reports are dropped in co-op matches', () => {
  const { host, guest } = startedPair('coop');
  host.send({
    t: 'sim', k: 'hit', g: 1, to: 1, kind: 'b', i: 3, n: 20,
  });
  assert.equal(guest.conn.messages.some(message => message.t === 'sim'), false);
});

// --- the synchronised start (protocol 2) -------------------------------------

function startedPair2(hostProto = 2, guestProto = 2) {
  const lobby = new Lobby();
  const host = connection();
  const guest = connection();
  lobby.attach(host.conn, { id: 'host-id', username: 'host' });
  lobby.attach(guest.conn, { id: 'guest-id', username: 'guest' });
  if (hostProto >= 2) host.send({ t: 'proto', v: hostProto });
  if (guestProto >= 2) guest.send({ t: 'proto', v: guestProto });
  host.send({
    t: 'create', name: 'sync test', map: { name: 'test map', seed: 1 },
    mode: 'versus', aiLords: 0, maxPlayers: 2, difficulty: 'normal', private: true,
  });
  const invite = host.conn.messages.find(m => m.t === 'invite') as { token: string };
  guest.send({ t: 'joinInvite', invite: invite.token });
  guest.send({ t: 'ready', on: true });
  host.send({ t: 'start', seats: [{ x: 10, z: 10 }, { x: 20, z: 20 }] });
  return { lobby, host, guest };
}

const said = (c: ReturnType<typeof connection>, t: string) => c.conn.messages.filter(m => m.t === t);

test('hello announces the protocol revision', () => {
  const { host } = startedPair2();
  assert.equal((said(host, 'hello')[0] as { proto: number }).proto, 2);
});

test('nobody starts until everybody has loaded, then both start together', () => {
  const { host, guest } = startedPair2();
  host.send({ t: 'loaded' });
  assert.equal(said(host, 'go').length, 0);
  assert.deepEqual((said(host, 'wait').at(-1) as { for: string[] }).for, ['guest']);
  guest.send({ t: 'loaded' });
  assert.equal(said(host, 'go').length, 1);
  assert.equal(said(guest, 'go').length, 1);
});

test('a client on the old protocol is not waited for', () => {
  const { host, guest } = startedPair2(2, 1);
  host.send({ t: 'loaded' });
  assert.equal(said(host, 'go').length, 1);
  assert.equal(said(guest, 'go').length, 1);   // harmless to an old client: ignored
});

test('loading after the start (a rejoin) is told to go at once', () => {
  const { host, guest } = startedPair2();
  host.send({ t: 'loaded' });
  guest.send({ t: 'loaded' });
  guest.conn.messages.length = 0;
  guest.send({ t: 'loaded' });
  assert.deepEqual(said(guest, 'go'), [{ t: 'go', late: true }]);
});

test('a dropped connection mid-match is reported as such, and the return too', () => {
  const { lobby, host, guest } = startedPair2();
  host.send({ t: 'loaded' });
  guest.send({ t: 'loaded' });
  guest.conn.onClose?.();
  const notes = said(host, 'note').map(n => (n as { msg: string }).msg);
  assert.match(notes.at(-1)!, /guest lost the connection/);
  const again = connection();
  lobby.attach(again.conn, { id: 'guest-id', username: 'guest' });
  const match = host.conn.messages.filter(m => m.t === 'match').at(-1) as { match: { id: string } };
  again.send({ t: 'join', id: match.match.id });
  assert.match((said(host, 'note').at(-1) as { msg: string }).msg, /guest is back/);
  assert.equal(said(again, 'begin').length, 1);
});

// --- leaving a running match ---------------------------------------------------

function playing(aiLords = 0) {
  const lobby = new Lobby();
  const host = connection();
  const guest = connection();
  lobby.attach(host.conn, { id: 'host-id', username: 'host' });
  lobby.attach(guest.conn, { id: 'guest-id', username: 'guest' });
  host.send({ t: 'proto', v: 2 });
  guest.send({ t: 'proto', v: 2 });
  host.send({
    t: 'create', name: 'leave test', map: { name: 'test map', seed: 1 },
    mode: 'versus', aiLords, maxPlayers: 2, difficulty: 'normal', private: true,
  });
  const invite = host.conn.messages.find(m => m.t === 'invite') as { token: string };
  guest.send({ t: 'joinInvite', invite: invite.token });
  guest.send({ t: 'ready', on: true });
  host.send({ t: 'start', seats: Array.from({ length: 2 + aiLords }, (_, i) => ({ x: i * 10, z: 10 })) });
  host.send({ t: 'loaded' });
  guest.send({ t: 'loaded' });
  const id = (host.conn.messages.find(m => m.t === 'begin') as { match: { id: string } }).match.id;
  host.conn.messages.length = 0;
  guest.conn.messages.length = 0;
  return { lobby, host, guest, id };
}

test('leaving a running match is a forfeit the others hear at once', () => {
  const { host, guest } = playing();
  guest.send({ t: 'leave' });
  assert.deepEqual(said(host, 'out'), [{ t: 'out', slot: 1, win: false }]);
});

test('a player who drops and never comes back forfeits after the grace period', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { host, guest } = playing();
    guest.conn.onClose?.();
    mock.timers.tick(ABANDON_MS - 1000);
    assert.equal(said(host, 'out').length, 0);
    mock.timers.tick(2000);
    assert.deepEqual(said(host, 'out'), [{ t: 'out', slot: 1, win: false }]);
    assert.equal((said(host, 'note').at(-1) as { k: string }).k, 'net.forfeitAbandoned');
  } finally { mock.timers.reset(); }
});

test('coming back within the grace period keeps the seat; a forfeited seat is not given back', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { lobby, host, guest, id } = playing();
    guest.conn.onClose?.();
    mock.timers.tick(ABANDON_MS / 2);
    const back = connection();
    lobby.attach(back.conn, { id: 'guest-id', username: 'guest' });
    back.send({ t: 'join', id });
    mock.timers.tick(ABANDON_MS * 2);
    assert.equal(said(host, 'out').length, 0);
    assert.equal(said(back, 'begin').length, 1);

    back.send({ t: 'leave' });
    const again = connection();
    lobby.attach(again.conn, { id: 'guest-id', username: 'guest' });
    again.send({ t: 'join', id });
    assert.equal(said(again, 'begin').length, 0);
    assert.equal((said(again, 'err')[0] as { k: string }).k, 'err.matchLeft');
  } finally { mock.timers.reset(); }
});

test('when the host is out, the AI lords go with them', () => {
  const { host, guest } = playing(2);
  host.send({ t: 'over', win: false });
  assert.deepEqual(said(guest, 'out'), [{ t: 'out', slot: 0, win: false, lords: [2, 3] }]);
  // A guest's loss takes nobody else down.
  const other = playing(2);
  other.guest.send({ t: 'over', win: false });
  assert.deepEqual(said(other.host, 'out'), [{ t: 'out', slot: 1, win: false }]);
});
