// Technical protocol check, NOT a browser/gameplay test.
// Creates two disposable synthetic accounts in the DEVELOPMENT server.
// Credentials/cookies are generated in memory and never printed or archived.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const origin = 'http://localhost:80';
const suffix = randomBytes(4).toString('hex');
const clients = [];
async function account(n) {
  const response = await fetch(`${origin}/fiefdom/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username: `check${n}_${suffix}`,
      email: `check${n}_${suffix}@example.invalid`,
      password: randomBytes(24).toString('hex'),
    }),
  });
  assert.equal(response.status, 200, 'native registration');
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie, 'native session cookie');
  return cookie;
}

function connect(cookie) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${origin}/fiefdom/ws`, {
      headers: {
        Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'), Cookie: cookie,
      },
    });
    req.on('error', reject);
    req.on('response', res => reject(new Error(`WebSocket upgrade: HTTP ${res.statusCode}`)));
    req.on('upgrade', (res, socket, head) => {
      assert.equal(res.statusCode, 101);
      const queue = [];
      let buffer = Buffer.alloc(0);
      const client = {
        socket,
        send(value) {
          const payload = Buffer.from(JSON.stringify(value));
          const mask = randomBytes(4);
          const size = payload.length < 126 ? 2 : 4;
          const frame = Buffer.alloc(size + 4 + payload.length);
          frame[0] = 0x81;
          if (size === 2) frame[1] = 0x80 | payload.length;
          else { frame[1] = 0xfe; frame.writeUInt16BE(payload.length, 2); }
          mask.copy(frame, size);
          for (let i = 0; i < payload.length; i++) frame[size + 4 + i] = payload[i] ^ mask[i % 4];
          socket.write(frame);
        },
        pong(payload) {
          const mask = randomBytes(4);
          const frame = Buffer.alloc(6 + payload.length);
          frame[0] = 0x8a;
          frame[1] = 0x80 | payload.length;
          mask.copy(frame, 2);
          for (let i = 0; i < payload.length; i++) frame[6 + i] = payload[i] ^ mask[i % 4];
          socket.write(frame);
        },
        close() {
          const mask = randomBytes(4);
          const payload = Buffer.from([0x03, 0xe8]);
          const frame = Buffer.alloc(8);
          frame[0] = 0x88;
          frame[1] = 0x82;
          mask.copy(frame, 2);
          frame[6] = payload[0] ^ mask[0];
          frame[7] = payload[1] ^ mask[1];
          socket.write(frame);
          socket.end();
        },
        async wait(predicate, timeoutMs = 5000) {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            const index = queue.findIndex(predicate);
            if (index >= 0) return queue.splice(index, 1)[0];
            await new Promise(r => setTimeout(r, 15));
          }
          const pending = queue.map(m => m.t === 'match'
            ? `match:${m.match?.id ?? 'closed'}:${m.match?.players?.length ?? 0}:${m.match?.players?.map(p => p.here ? 1 : 0).join('') ?? ''}`
            : m.t).join(', ');
          throw new Error(`Timed out waiting for original protocol message; pending: ${pending || 'none'}`);
        },
        has(predicate) {
          return queue.some(predicate);
        },
      };
      function receive(data) {
        buffer = Buffer.concat([buffer, data]);
        while (buffer.length >= 2) {
          const opcode = buffer[0] & 15;
          let size = buffer[1] & 127;
          let offset = 2;
          if (size === 126) {
            if (buffer.length < 4) return;
            size = buffer.readUInt16BE(2); offset = 4;
          } else if (size === 127) {
            if (buffer.length < 10) return;
            size = Number(buffer.readBigUInt64BE(2)); offset = 10;
          }
          if (buffer.length < offset + size) return;
          const payload = buffer.subarray(offset, offset + size);
          buffer = buffer.subarray(offset + size);
          if (opcode === 1) queue.push(JSON.parse(payload.toString()));
          else if (opcode === 9) client.pong(payload);
        }
      }
      socket.on('data', receive);
      socket.on('error', () => {});
      receive(head);
      clients.push(client);
      resolve(client);
    });
    req.end();
  });
}

try {
  const aCookie = await account(1);
  const bCookie = await account(2);
  const cCookie = await account(3);
  const dCookie = await account(4);
  const a = await connect(aCookie);
  const b = await connect(bCookie);
  const c = await connect(cCookie);
  const d = await connect(dCookie);
  await a.wait(m => m.t === 'hello');
  await b.wait(m => m.t === 'hello');
  await c.wait(m => m.t === 'hello');
  await d.wait(m => m.t === 'hello');
  console.log('PASS: four authenticated WebSocket sessions through shared proxy');

  a.send({ t: 'create', name: 'Private transport check', map: { name: 'Transport check' },
    mode: 'versus', aiLords: 0, maxPlayers: 4, difficulty: 'normal', private: true });
  const privateRoom = await a.wait(m => m.t === 'match' && m.match);
  const privateId = privateRoom.match.id;
  const invitation = await a.wait(m => m.t === 'invite');
  assert.match(invitation.token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(invitation.token, privateId, 'invitation is not the sequential match id');
  assert.equal(privateRoom.match.private, true);
  assert.equal(privateRoom.match.maxPlayers, 2, 'private rooms enforce two seats');

  c.send({ t: 'sub' });
  const publicLobby = await c.wait(m => m.t === 'lobby');
  assert.ok(!publicLobby.matches.some(m => m.id === privateId), 'private room is absent from public list');
  b.send({ t: 'join', id: privateId });
  assert.match((await b.wait(m => m.t === 'err')).msg, /private match/i);
  b.send({ t: 'joinInvite', invite: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  assert.match((await b.wait(m => m.t === 'err')).msg, /invalid|expired/i);
  b.send({ t: 'joinInvite', invite: invitation.token });
  const joinedPrivate = await b.wait(m => m.t === 'match' && m.match?.players.length === 2);
  assert.equal(joinedPrivate.match.maxPlayers, 2);
  assert.ok(!b.has(m => m.t === 'invite'), 'invitation token is sent only to its creator');
  c.send({ t: 'joinInvite', invite: invitation.token });
  assert.match((await c.wait(m => m.t === 'err')).msg, /full/i);
  console.log('PASS: private invite, public-list isolation, ID rejection, and two-player limit');

  // A dropped private-room socket keeps its seat and can reclaim it by the
  // internal match ID. The ID itself never grants a new account access.
  const guestDisconnectedAt = Date.now();
  b.close();
  await a.wait(m => m.t === 'match' && m.match?.players[1]?.here === false);
  const reconnectedB = await connect(bCookie);
  await reconnectedB.wait(m => m.t === 'hello');
  reconnectedB.send({ t: 'join', id: privateId });

  await a.wait(m => m.t === 'match' && m.match?.players[1]?.here === true);
  assert.ok(Date.now() - guestDisconnectedAt < 60_000,
    'a disconnected guest can reclaim the seat before the 60-second grace period ends');
  console.log('PASS: private lobby seat survives a dropped connection and reconnect');

  reconnectedB.send({ t: 'ready', on: true });
  await a.wait(m => m.t === 'match' && m.match?.players[1]?.ready);
  a.send({ t: 'start', seats: [{ x: 30, z: 30 }, { x: 160, z: 160 }] });
  await a.wait(m => m.t === 'begin');
  await reconnectedB.wait(m => m.t === 'begin');
  a.send({ t: 'sim', seq: 1, check: 'private-a-to-b' });
  assert.equal((await reconnectedB.wait(m => m.t === 'sim' && m.check === 'private-a-to-b')).from, 0);
  await new Promise(r => setTimeout(r, 100));
  assert.ok(!c.has(m => m.t === 'sim' && m.check === 'private-a-to-b'),
    'simulation messages are not delivered to lobby watchers');
  console.log('PASS: private-room start, reconnection and isolated simulation relay');

  a.send({ t: 'leave' });
  await a.wait(m => m.t === 'match' && m.match === null);
  reconnectedB.send({ t: 'leave' });
  await reconnectedB.wait(m => m.t === 'match' && m.match === null);

  // A private room whose host and guest both disconnect must be deleted when
  // the last-seat grace period expires, including its invitation token.
  const allGoneHost = await connect(aCookie);
  const allGoneGuest = await connect(bCookie);
  await allGoneHost.wait(m => m.t === 'hello');
  await allGoneGuest.wait(m => m.t === 'hello');
  allGoneHost.send({ t: 'create', name: 'All players disconnected check',
    map: { name: 'Transport check' }, mode: 'versus', aiLords: 0, private: true });
  const allGoneRoom = await allGoneHost.wait(m => m.t === 'match'
    && m.match?.name === 'All players disconnected check');
  const allGoneInvite = await allGoneHost.wait(m => m.t === 'invite');
  allGoneGuest.send({ t: 'joinInvite', invite: allGoneInvite.token });
  await allGoneHost.wait(m => m.t === 'match' && m.match?.id === allGoneRoom.match.id
    && m.match.players.length === 2);
  const allGoneAt = Date.now();
  allGoneHost.close();
  allGoneGuest.close();

  // A private room that already started must also be deleted after its last
  // player disconnects. Keep this separate from the lobby-state cleanup above.
  const startedPrivateHost = await connect(cCookie);
  const startedPrivateGuest = await connect(dCookie);
  await startedPrivateHost.wait(m => m.t === 'hello');
  await startedPrivateGuest.wait(m => m.t === 'hello');
  c.send({ t: 'sub' });
  startedPrivateHost.send({ t: 'create', name: 'Started private cleanup check',
    map: { name: 'Transport check' }, mode: 'versus', aiLords: 0, private: true });
  const startedPrivateRoom = await startedPrivateHost.wait(m => m.t === 'match'
    && m.match?.name === 'Started private cleanup check');
  const startedPrivateInvite = await startedPrivateHost.wait(m => m.t === 'invite');
  startedPrivateGuest.send({ t: 'joinInvite', invite: startedPrivateInvite.token });
  await startedPrivateHost.wait(m => m.t === 'match'
    && m.match?.id === startedPrivateRoom.match.id && m.match.players.length === 2);
  startedPrivateGuest.send({ t: 'ready', on: true });
  await startedPrivateHost.wait(m => m.t === 'match'
    && m.match?.id === startedPrivateRoom.match.id && m.match.players[1]?.ready);
  startedPrivateHost.send({ t: 'start', seats: [{ x: 30, z: 30 }, { x: 160, z: 160 }] });
  await startedPrivateHost.wait(m => m.t === 'begin');
  await startedPrivateGuest.wait(m => m.t === 'begin');
  const playingPrivateLobby = await c.wait(m => m.t === 'lobby');
  assert.ok(!playingPrivateLobby.matches.some(row => row.id === startedPrivateRoom.match.id),
    'a started private match is absent from the public lobby');
  startedPrivateHost.close();
  startedPrivateGuest.close();
  const startedPrivateEmptyAt = Date.now();

  // A later drop by the guest must not reset the already-disconnected host's
  // deadline. Probe the invitation shortly after the host's original expiry.
  const staggerHost = await connect(aCookie);
  const staggerGuest = await connect(bCookie);
  await staggerHost.wait(m => m.t === 'hello');
  await staggerGuest.wait(m => m.t === 'hello');
  staggerHost.send({ t: 'create', name: 'Staggered disconnect check',
    map: { name: 'Transport check' }, mode: 'versus', aiLords: 0, private: true });
  const staggerRoom = await staggerHost.wait(m => m.t === 'match'
    && m.match?.name === 'Staggered disconnect check');
  const staggerInvite = await staggerHost.wait(m => m.t === 'invite');
  staggerGuest.send({ t: 'joinInvite', invite: staggerInvite.token });
  await staggerHost.wait(m => m.t === 'match' && m.match?.id === staggerRoom.match.id
    && m.match.players.length === 2);
  const hostDroppedAt = Date.now();
  staggerHost.close();
  await staggerGuest.wait(m => m.t === 'match' && m.match?.id === staggerRoom.match.id
    && m.match.players[0]?.here === false);
  await new Promise(r => setTimeout(r, 12_000));
  staggerGuest.close();

  // Verify both 60-second expiry branches concurrently: a connected host
  // releases a stale guest seat, while an absent host closes its private room.
  a.send({ t: 'create', name: 'Stale guest seat check', map: { name: 'Transport check' },
    mode: 'versus', aiLords: 0, difficulty: 'normal', private: true });
  const staleGuestRoom = await a.wait(m => m.t === 'match' && m.match?.name === 'Stale guest seat check');
  const staleGuestInvite = await a.wait(m => m.t === 'invite');
  reconnectedB.send({ t: 'joinInvite', invite: staleGuestInvite.token });
  await a.wait(m => m.t === 'match' && m.match?.id === staleGuestRoom.match.id
    && m.match.players.length === 2);
  reconnectedB.close();
  await a.wait(m => m.t === 'match' && m.match?.id === staleGuestRoom.match.id
    && m.match.players[1]?.here === false);
  const repeatedGuestDropAt = Date.now();

  c.send({ t: 'create', name: 'Absent host expiry check', map: { name: 'Transport check' },
    mode: 'versus', aiLords: 0, difficulty: 'normal', private: true });
  const absentHostRoom = await c.wait(m => m.t === 'match' && m.match?.name === 'Absent host expiry check');
  const expiredInvite = await c.wait(m => m.t === 'invite');
  d.send({ t: 'joinInvite', invite: expiredInvite.token });
  await c.wait(m => m.t === 'match' && m.match?.id === absentHostRoom.match.id
    && m.match.players.length === 2);
  c.close();
  await d.wait(m => m.t === 'match' && m.match?.id === absentHostRoom.match.id
    && m.match.players[0]?.here === false);
  const repeatedHostDropAt = Date.now();

  // Reclaim both seats near the end of the first grace period, then drop again.
  // The original timers must not release the guest seat or close the host's room.
  console.log('CHECK: repeating disconnects before the original grace periods expire');
  await new Promise(r => setTimeout(r, 45_000));
  const retryB = await connect(bCookie);
  await retryB.wait(m => m.t === 'hello');
  retryB.send({ t: 'join', id: staleGuestRoom.match.id });
  await a.wait(m => m.t === 'match' && m.match?.id === staleGuestRoom.match.id
    && m.match.players[1]?.here === true);
  retryB.close();
  await a.wait(m => m.t === 'match' && m.match?.id === staleGuestRoom.match.id
    && m.match.players[1]?.here === false);

  const retryC = await connect(cCookie);
  await retryC.wait(m => m.t === 'hello');
  retryC.send({ t: 'join', id: absentHostRoom.match.id });
  await d.wait(m => m.t === 'match' && m.match?.id === absentHostRoom.match.id
    && m.match.players[0]?.here === true);
  retryC.close();
  await d.wait(m => m.t === 'match' && m.match?.id === absentHostRoom.match.id
    && m.match.players[0]?.here === false);
  const latestDropAt = Date.now();

  await new Promise(r => setTimeout(r, Math.max(0, hostDroppedAt + 62_000 - Date.now())));
  const staggerProbe = await connect(cCookie);
  await staggerProbe.wait(m => m.t === 'hello');
  staggerProbe.send({ t: 'joinInvite', invite: staggerInvite.token });
  assert.match((await staggerProbe.wait(m => m.t === 'err')).msg, /invalid|expired/i,
    'a later guest disconnect does not extend the host seat grace period');
  staggerProbe.close();
  console.log('PASS: staggered disconnects keep each seat grace period independent');

  const firstGraceDeadline = Math.max(
    repeatedGuestDropAt + 62_000,
    repeatedHostDropAt + 62_000,
  );
  await new Promise(r => setTimeout(r, Math.max(0, firstGraceDeadline - Date.now())));
  assert.ok(!a.has(m => m.t === 'match' && m.match?.id === staleGuestRoom.match.id
    && m.match.players.length === 1),
  'an older timer does not release a guest seat during its renewed grace period');
  assert.ok(!d.has(m => m.t === 'match' && m.match === null),
    'an older timer does not close a room during its renewed grace period');

  console.log('CHECK: waiting for the renewed 60-second grace periods');
  await new Promise(r => setTimeout(r, Math.max(0, latestDropAt + 62_000 - Date.now())));
  const [releasedSeat] = await Promise.all([
    a.wait(m => m.t === 'match' && m.match?.id === staleGuestRoom.match.id
      && m.match.players.length === 1, 5000),
    d.wait(m => m.t === 'match' && m.match === null, 5000),
  ]);
  assert.equal(releasedSeat.match.players[0].username, `check1_${suffix}`);
  const reclaimedB = await connect(bCookie);
  await reclaimedB.wait(m => m.t === 'hello');
  reclaimedB.send({ t: 'joinInvite', invite: staleGuestInvite.token });
  await reclaimedB.wait(m => m.t === 'match'
    && m.match?.id === staleGuestRoom.match.id && m.match.players.length === 2);

  const reconnectedC = await connect(cCookie);
  await reconnectedC.wait(m => m.t === 'hello');
  reconnectedC.send({ t: 'joinInvite', invite: expiredInvite.token });
  assert.match((await reconnectedC.wait(m => m.t === 'err')).msg, /invalid|expired/i);
  assert.ok(Date.now() - allGoneAt >= 60_000,
    'the all-disconnected room was allowed its full cleanup grace period');
  reconnectedC.send({ t: 'joinInvite', invite: allGoneInvite.token });
  assert.match((await reconnectedC.wait(m => m.t === 'err')).msg, /invalid|expired/i,
    'the all-disconnected room invitation is rejected after cleanup');
  reconnectedC.send({ t: 'join', id: allGoneRoom.match.id });
  assert.match((await reconnectedC.wait(m => m.t === 'err')).msg, /gone/i,
    'the all-disconnected private room is removed after cleanup');
  assert.ok(Date.now() - startedPrivateEmptyAt >= 60_000,
    'the started private match is allowed its full empty-room cleanup grace period');
  reconnectedC.send({ t: 'joinInvite', invite: startedPrivateInvite.token });
  assert.match((await reconnectedC.wait(m => m.t === 'err')).msg, /invalid|expired/i,
    'the started private room invitation is rejected after cleanup');
  reconnectedC.send({ t: 'join', id: startedPrivateRoom.match.id });
  assert.match((await reconnectedC.wait(m => m.t === 'err')).msg, /gone/i,
    'the started private match ID cannot be joined after cleanup');
  c.send({ t: 'sub' });
  const lobbyAfterStartedPrivateClose = await c.wait(m => m.t === 'lobby');
  assert.ok(!lobbyAfterStartedPrivateClose.matches.some(row =>
    row.id === startedPrivateRoom.match.id),
  'the started private match remains absent from the public lobby after cleanup');
  d.send({ t: 'sub' });
  const lobbyAfterClose = await d.wait(m => m.t === 'lobby');
  const lobbyText = JSON.stringify(lobbyAfterClose);
  assert.ok(!lobbyAfterClose.matches.some(m =>
    m.id === staleGuestRoom.match.id || m.id === absentHostRoom.match.id
      || m.id === allGoneRoom.match.id),
  'private rooms, including the closed room, never appear in the public lobby');
  assert.ok(!lobbyText.includes(staleGuestInvite.token) && !lobbyText.includes(expiredInvite.token)
    && !lobbyText.includes(allGoneInvite.token) && !lobbyText.includes(startedPrivateInvite.token),
    'private invitation tokens never appear in the public lobby');
  console.log('PASS: abandoned private rooms expire from lobby and gameplay after 60 seconds');

  a.send({ t: 'leave' });
  await a.wait(m => m.t === 'match' && m.match === null);
  await reclaimedB.wait(m => m.t === 'match' && m.match === null);

  // The original public lobby and bidirectional relay remain intact.
  a.send({ t: 'create', name: 'Transport check only', map: { name: 'Transport check' },
    mode: 'versus', aiLords: 0, maxPlayers: 2, difficulty: 'normal' });
  const created = await a.wait(m => m.t === 'match' && m.match?.name === 'Transport check only');
  reclaimedB.send({ t: 'join', id: created.match.id });
  const joined = await reclaimedB.wait(m => m.t === 'match'
    && m.match?.id === created.match.id && m.match.players.length === 2);
  assert.equal(joined.match.maxPlayers, 2);
  assert.equal(joined.match.private, false);
  console.log('PASS: original two-player lobby create/join');
  reclaimedB.send({ t: 'ready', on: true });
  await a.wait(m => m.t === 'match' && m.match?.players[1]?.ready);
  a.send({ t: 'start', seats: [{ x: 30, z: 30 }, { x: 160, z: 160 }] });
  await a.wait(m => m.t === 'begin');
  await reclaimedB.wait(m => m.t === 'begin');
  a.send({ t: 'sim', seq: 1, check: 'a-to-b' });
  assert.equal((await reclaimedB.wait(m => m.t === 'sim' && m.check === 'a-to-b')).from, 0);
  reclaimedB.send({ t: 'sim', seq: 2, check: 'b-to-a' });
  assert.equal((await a.wait(m => m.t === 'sim' && m.check === 'b-to-a')).from, 1);
  console.log('PASS: start/readiness and bidirectional native sim-message relay');
  a.send({ t: 'over', win: true });

  // A public room is removed and its connected guest returns to the lobby
  // when the host disconnects before starting the match.
  const publicHost = await connect(cCookie);
  const publicGuest = await connect(dCookie);
  const publicWatcher = await connect(aCookie);
  await publicHost.wait(m => m.t === 'hello');
  await publicGuest.wait(m => m.t === 'hello');
  await publicWatcher.wait(m => m.t === 'hello');
  publicWatcher.send({ t: 'sub' });
  await publicWatcher.wait(m => m.t === 'lobby');

  publicHost.send({ t: 'create', name: 'Host disconnect lobby check',
    map: { name: 'Transport check' }, mode: 'versus', aiLords: 0,
    maxPlayers: 2, difficulty: 'normal' });
  const publicRoom = await publicHost.wait(m => m.t === 'match'
    && m.match?.name === 'Host disconnect lobby check');
  const roomListed = await publicWatcher.wait(m => m.t === 'lobby'
    && m.matches.some(row => row.id === publicRoom.match.id));
  assert.ok(roomListed.matches.some(row => row.id === publicRoom.match.id),
    'the public match is visible before the host disconnects');

  publicGuest.send({ t: 'join', id: publicRoom.match.id });
  const waitingGuest = await publicGuest.wait(m => m.t === 'match'
    && m.match?.id === publicRoom.match.id && m.match.players.length === 2);
  assert.equal(waitingGuest.match.state, 'lobby',
    'the guest is connected before the match starts');

  publicHost.close();
  await publicGuest.wait(m => m.t === 'match' && m.match === null);
  const lobbyAfterHostLeaves = await publicWatcher.wait(m => m.t === 'lobby'
    && !m.matches.some(row => row.id === publicRoom.match.id));
  assert.ok(!lobbyAfterHostLeaves.matches.some(row => row.id === publicRoom.match.id),
    'the public match disappears after its host disconnects');
  console.log('PASS: a host leaving a public lobby returns the guest and removes the room');

  // A started public match stays available during the empty-room grace period,
  // then disappears for lobby watchers and rejects its former match ID.
  const emptyPublicHost = await connect(cCookie);
  const emptyPublicGuest = await connect(dCookie);
  const emptyPublicWatcher = await connect(aCookie);
  const emptyPublicProbe = await connect(bCookie);
  await emptyPublicHost.wait(m => m.t === 'hello');
  await emptyPublicGuest.wait(m => m.t === 'hello');
  await emptyPublicWatcher.wait(m => m.t === 'hello');
  await emptyPublicProbe.wait(m => m.t === 'hello');
  emptyPublicWatcher.send({ t: 'sub' });
  await emptyPublicWatcher.wait(m => m.t === 'lobby');

  emptyPublicHost.send({ t: 'create', name: 'All players disconnected public check',
    map: { name: 'Transport check' }, mode: 'versus', aiLords: 0,
    maxPlayers: 2, difficulty: 'normal' });
  const emptyPublicRoom = await emptyPublicHost.wait(m => m.t === 'match'
    && m.match?.name === 'All players disconnected public check');
  await emptyPublicWatcher.wait(m => m.t === 'lobby'
    && m.matches.some(row => row.id === emptyPublicRoom.match.id));
  emptyPublicGuest.send({ t: 'join', id: emptyPublicRoom.match.id });
  await emptyPublicHost.wait(m => m.t === 'match'
    && m.match?.id === emptyPublicRoom.match.id && m.match.players.length === 2);
  emptyPublicGuest.send({ t: 'ready', on: true });
  await emptyPublicHost.wait(m => m.t === 'match'
    && m.match?.id === emptyPublicRoom.match.id && m.match.players[1]?.ready);
  emptyPublicHost.send({ t: 'start', seats: [{ x: 30, z: 30 }, { x: 160, z: 160 }] });
  await emptyPublicHost.wait(m => m.t === 'begin');
  await emptyPublicGuest.wait(m => m.t === 'begin');

  emptyPublicHost.close();
  await emptyPublicWatcher.wait(m => m.t === 'lobby'
    && m.matches.some(row => row.id === emptyPublicRoom.match.id && row.players === 1));
  emptyPublicGuest.close();
  const publicEmptyAt = Date.now();
  await emptyPublicWatcher.wait(m => m.t === 'lobby'
    && m.matches.some(row => row.id === emptyPublicRoom.match.id && row.players === 0));
  emptyPublicProbe.send({ t: 'join', id: emptyPublicRoom.match.id });
  assert.match((await emptyPublicProbe.wait(m => m.t === 'err')).msg, /already started/i,
    'a public match remains present during its empty-room grace period');

  await new Promise(r => setTimeout(r, Math.max(0, publicEmptyAt + 62_000 - Date.now())));
  const lobbyAfterEmptyPublic = await emptyPublicWatcher.wait(m => m.t === 'lobby'
    && !m.matches.some(row => row.id === emptyPublicRoom.match.id));
  assert.ok(Date.now() - publicEmptyAt >= 60_000,
    'the public match is allowed its full empty-room cleanup grace period');
  assert.ok(!lobbyAfterEmptyPublic.matches.some(row => row.id === emptyPublicRoom.match.id),
    'the all-disconnected public match disappears from lobby watchers after cleanup');
  emptyPublicProbe.send({ t: 'join', id: emptyPublicRoom.match.id });
  assert.match((await emptyPublicProbe.wait(m => m.t === 'err')).msg, /gone/i,
    'joining by the former public match ID reports that the room is gone');
  console.log('PASS: an empty public match remains during grace, then expires from the lobby');
  console.log('NOT TESTED: WebGL gameplay, real simulation convergence, Mac browsers or production hosting');
} finally {
  for (const c of clients) c.socket.destroy();
}
