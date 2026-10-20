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
        async wait(predicate) {
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const index = queue.findIndex(predicate);
            if (index >= 0) return queue.splice(index, 1)[0];
            await new Promise(r => setTimeout(r, 15));
          }
          throw new Error('Timed out waiting for original protocol message');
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
  const a = await connect(await account(1));
  const bCookie = await account(2);
  const b = await connect(bCookie);
  const c = await connect(await account(3));
  await a.wait(m => m.t === 'hello');
  await b.wait(m => m.t === 'hello');
  await c.wait(m => m.t === 'hello');
  console.log('PASS: three authenticated WebSocket sessions through shared proxy');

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
  b.close();
  await a.wait(m => m.t === 'match' && m.match?.players[1]?.here === false);
  const reconnectedB = await connect(bCookie);
  await reconnectedB.wait(m => m.t === 'hello');
  reconnectedB.send({ t: 'join', id: privateId });

  await a.wait(m => m.t === 'match' && m.match?.players[1]?.here === true);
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

  // The original public lobby and bidirectional relay remain intact.
  a.send({ t: 'create', name: 'Transport check only', map: { name: 'Transport check' },
    mode: 'versus', aiLords: 0, maxPlayers: 2, difficulty: 'normal' });
  const created = await a.wait(m => m.t === 'match' && m.match?.name === 'Transport check only');
  reconnectedB.send({ t: 'join', id: created.match.id });
  const joined = await reconnectedB.wait(m => m.t === 'match'
    && m.match?.id === created.match.id && m.match.players.length === 2);
  assert.equal(joined.match.maxPlayers, 2);
  assert.equal(joined.match.private, false);
  console.log('PASS: original two-player lobby create/join');
  reconnectedB.send({ t: 'ready', on: true });
  await a.wait(m => m.t === 'match' && m.match?.players[1]?.ready);
  a.send({ t: 'start', seats: [{ x: 30, z: 30 }, { x: 160, z: 160 }] });
  await a.wait(m => m.t === 'begin');
  await reconnectedB.wait(m => m.t === 'begin');
  a.send({ t: 'sim', seq: 1, check: 'a-to-b' });
  assert.equal((await reconnectedB.wait(m => m.t === 'sim' && m.check === 'a-to-b')).from, 0);
  reconnectedB.send({ t: 'sim', seq: 2, check: 'b-to-a' });
  assert.equal((await a.wait(m => m.t === 'sim' && m.check === 'b-to-a')).from, 1);
  console.log('PASS: start/readiness and bidirectional native sim-message relay');
  a.send({ t: 'over', win: true });
  console.log('NOT TESTED: WebGL gameplay, real simulation convergence, Mac browsers or production hosting');
} finally {
  for (const c of clients) c.socket.destroy();
}
