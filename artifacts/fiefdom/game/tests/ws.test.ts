import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WSConnection, MAX_BACKLOG } from '../docker/ws.mjs';

function fakeSocket() {
  const s = new EventEmitter() as EventEmitter & Record<string, unknown>;
  s.writes = [] as Buffer[];
  s.writableLength = 0;
  s.destroyed = false;
  s.setNoDelay = () => {};
  s.write = (b: Buffer) => { (s.writes as Buffer[]).push(b); return true; };
  s.end = () => {};
  s.destroy = () => { s.destroyed = true; };
  return s;
}

/** A masked client frame. */
function frame(opcode: number, payload: Buffer, fin = true): Buffer {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0, 0x80 | len])
    : (() => { const h = Buffer.alloc(4); h[1] = 0x80 | 126; h.writeUInt16BE(len, 2); return h; })();
  head[0] = (fin ? 0x80 : 0) | opcode;
  const mask = Buffer.from([1, 2, 3, 4]);
  const body = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
  return Buffer.concat([head, mask, body]);
}

test('a fragmented message is reassembled', () => {
  const sock = fakeSocket();
  const c = new WSConnection(sock);
  const got: unknown[] = [];
  c.onMessage = (m: unknown) => got.push(m);
  sock.emit('data', frame(1, Buffer.from('{"t":'), false));
  sock.emit('data', frame(0, Buffer.from('"x"}'), true));
  assert.deepEqual(got, [{ t: 'x' }]);
  c.close();
});

test('endless small continuation frames are cut off at the message ceiling', () => {
  const sock = fakeSocket();
  const c = new WSConnection(sock);
  let closed = false;
  c.onClose = () => { closed = true; };
  sock.emit('data', frame(1, Buffer.alloc(60000, 32), false));
  for (let i = 0; i < 80 && !closed; i++) sock.emit('data', frame(0, Buffer.alloc(60000, 32), false));
  assert.equal(closed, true);
});

test('a client too far behind on reading is dropped instead of buffered for ever', () => {
  const sock = fakeSocket();
  const c = new WSConnection(sock);
  let closed = false;
  c.onClose = () => { closed = true; };
  c.sendRaw('{"t":"sim"}');
  assert.equal(closed, false);
  sock.writableLength = MAX_BACKLOG + 1;
  c.sendRaw('{"t":"sim"}');
  assert.equal(closed, true);
  assert.equal(sock.destroyed, true);
});
