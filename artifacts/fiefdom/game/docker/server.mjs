// Fiefdom's runtime server.
//
// The game is still a client-side simulation -- every world is built and run in
// a browser. This server does the three things a browser cannot do alone:
//
//   1. serve the built files, with the cache headers nginx used to set;
//   2. keep saved games and custom maps in PostgreSQL, with a browser-scoped
//      anonymous profile or a private account profile;
//   3. know who each player is, and put two to four of them in the same match.
//
// (3) is the new one. Accounts live in accounts.mjs, the WebSocket protocol in
// ws.mjs, and the matchmaking in lobby.mjs -- see each for why it is written by
// hand. Nothing here simulates a castle: the players' browsers do that and tell
// each other about it through the relay in lobby.mjs.
//
// Deliberately dependency-free: Node's own http/fs/zlib, nothing from npm. A
// self-hosted game's server should be something its owner can read in one
// sitting and trust, and every dependency is a thing that can rot or bite.
//
// The storage API keeps the original localStorage key/value shape
// (`fiefdom.save.0`, `fiefdom.maps`) while persisting each owner separately.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join, normalize, extname } from 'node:path';
import { Accounts } from './accounts.mjs';
import { DurableStore } from './database.mjs';
import { Lobby } from './lobby.mjs';
import { accept } from './ws.mjs';

const PORT = Number(process.env.PORT || 80);
const STATIC_DIR = process.env.STATIC_DIR || '/app/dist';
// Replit integration: retain the original server and protocol under one prefix.
const BASE_PATH = (process.env.BASE_PATH || '/fiefdom/').replace(/\/?$/, '/');
function localPath(pathname) {
  if (pathname === BASE_PATH.slice(0, -1)) return '/';
  return pathname.startsWith(BASE_PATH) ? `/${pathname.slice(BASE_PATH.length)}` : null;
}
/** A save or a map bundle is kilobytes; this ceiling is pure abuse-protection. */
const MAX_BODY = 16 * 1024 * 1024;

// --- who is playing ---------------------------------------------------------
//
// Fiefdom used to borrow its identity from Cloudflare Access: put Access in
// front of the hostname, set two environment variables, and the server trusted
// the signed token at the edge. It worked, but it asked every self-hoster to
// stand up a Zero Trust application before two people could have separate
// saves -- and multiplayer needs names in a lobby, which Access was never going
// to supply.
//
// So the server keeps its own accounts now (accounts.mjs): a username, an email
// and a password, and a signed cookie that says who you are. Nothing to
// configure, nothing external to depend on. A visitor who has not signed in is
// still served the game and gets an anonymous profile identified by a signed,
// HttpOnly cookie; they cannot join a match until they sign in.
const storage = new DurableStore();
const accounts = new Accounts(storage);
const lobby = new Lobby();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
const GZIP_TYPES = new Set(['.js', '.css', '.json', '.svg', '.html']);

/**
 * The exact cache policy the old nginx image carried, reproduced here so an
 * update never quietly serves a stale build or a stale game asset.
 */
function cacheControl(pathname) {
  // Content-addressed, byte-identical sprite downloads can be reused offline
  // from the HTTP cache without thousands of revalidation requests.
  if (/\/sprites\/packed-[a-f0-9]{20}-\d+\.png$/.test(pathname)) {
    return 'public, max-age=31536000, immutable';
  }
  if (/^\/assets\/(tiles|sprites)\//.test(pathname)) {
    // Fixed-name game assets: a stale copy renders the WRONG world in silence,
    // so always revalidate however cheap the request.
    return 'public, max-age=0, must-revalidate';
  }
  if (pathname.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable';   // Vite-fingerprinted
  }
  if (pathname === '/' || pathname === '/index.html') {
    return 'no-cache, must-revalidate';             // or updates never take
  }
  const ext = extname(pathname).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.woff', '.woff2'].includes(ext)) {
    return 'public, max-age=2592000';
  }
  return 'no-cache';
}

// --- identity ---------------------------------------------------------------

/** The signed-in account for this request, or null. */
function accountFor(req) {
  return accounts.verifyToken(Accounts.readCookie(req));
}

/**
 * Which save bucket a request reads and writes.
 *
 * A signed-in player gets a private one keyed by account id; everyone else
 * shares `local`, which is also where the old single store was migrated to.
 * Keying on the id rather than the email means changing an address later would
 * not orphan a player's saves.
 */
function bucketFor(req) {
  const a = accountFor(req);
  if (a) return { ownerType: 'account', ownerId: a.id, account: a, cookie: null };

  const existing = accounts.verifyAnonymousToken(Accounts.readAnonymousCookie(req));
  if (existing) {
    return { ownerType: 'anonymous', ownerId: existing, account: null, cookie: null };
  }

  const token = accounts.issueAnonymous();
  const ownerId = accounts.verifyAnonymousToken(token);
  return {
    ownerType: 'anonymous',
    ownerId,
    account: null,
    cookie: Accounts.cookieHeader(token, { secure: isSecure(req), anonymous: true }),
  };
}

/** Cookies only get the Secure flag where the browser actually used https. */
function isSecure(req) {
  const proto = req.headers['x-forwarded-proto'];
  return String(Array.isArray(proto) ? proto[0] : proto || '').includes('https');
}

// --- helpers ----------------------------------------------------------------

function send(res, code, body, headers = {}) {
  res.writeHead(code, headers);
  res.end(body);
}

function sendJson(res, code, obj, headers = {}) {
  send(res, code, JSON.stringify(obj), {
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** A POSTed JSON body, or an empty object if it is missing or malformed. */
async function readJsonBody(req) {
  try {
    const raw = await readBody(req);
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : {};
  } catch { return {}; }
}

/**
 * The address a request came from, for rate limiting sign-in attempts.
 *
 * Behind a Cloudflare tunnel every request arrives from the tunnel itself, so
 * the socket address would put every player in the world in one bucket. The
 * forwarded headers are trusted for this ONE purpose: the worst a spoofed value
 * can do is spread an attacker's own guesses across more buckets, which is a
 * weaker rate limit and never someone else's lockout.
 */
function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (cf) return String(Array.isArray(cf) ? cf[0] : cf);
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(Array.isArray(fwd) ? fwd[0] : fwd).split(',')[0].trim();
  return req.socket.remoteAddress || '?';
}

async function serveStatic(req, res, pathname) {
  // The path actually served, with a trailing slash resolved to index.html, so
  // the MIME type and cache policy below key off the real file rather than "/".
  let servePath = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
  // Resolve within STATIC_DIR only -- normalize collapses any ../ climb, and a
  // path that still escapes the root is refused rather than served.
  const full = normalize(join(STATIC_DIR, decodeURIComponent(servePath)));
  if (!full.startsWith(normalize(STATIC_DIR))) { send(res, 403, 'forbidden'); return; }

  let data;
  try {
    const s = await stat(full);
    if (s.isDirectory()) throw new Error('is dir');
    data = await readFile(full);
  } catch {
    // SPA fallback: any unknown non-file path is the client router's to handle,
    // so hand back index.html -- EXCEPT /api, which must 404 as JSON so the
    // client can tell "no backend here" from "the app shell".
    if (pathname.startsWith('/api/')) { sendJson(res, 404, { ok: false, error: 'not found' }); return; }
    try { data = await readFile(join(STATIC_DIR, 'index.html')); servePath = '/index.html'; }
    catch { send(res, 404, 'not found'); return; }
  }

  const ext = extname(servePath).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': cacheControl(servePath),
  };
  // Gzip the compressible text types; the sprite PNGs gain nothing and are left
  // alone. Encoded per request -- simple, and these files are small or cached
  // hard by the browser after the first hit anyway.
  if (GZIP_TYPES.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    data = gzipSync(data);
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  send(res, 200, data, headers);
}

// --- request routing --------------------------------------------------------

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/' && BASE_PATH !== '/') {
      send(res, 302, '', { Location: BASE_PATH });
      return;
    }
    const p = localPath(url.pathname);
    if (p === null) { sendJson(res, 404, { ok: false, error: 'outside game path' }); return; }

    // --- accounts ---------------------------------------------------------
    //
    // Four verbs and no more: who am I, register, sign in, sign out -- plus a
    // password change, because the alternative to offering one is a player with
    // no way to fix a password they have given away.
    if (p === '/api/auth/me' && req.method === 'GET') {
      const a = accountFor(req);
      sendJson(res, 200, { ok: true, account: Accounts.publicView(a) });
      return;
    }

    if (p.startsWith('/api/auth/') && req.method === 'POST') {
      const body = await readJsonBody(req);
      const secure = isSecure(req);

      if (p === '/api/auth/register') {
        const out = await accounts.register(body);
        if (out.error) { sendJson(res, 400, { ok: false, ...out }); return; }
        send(res, 200, JSON.stringify({ ok: true, account: Accounts.publicView(out.account) }), {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': Accounts.cookieHeader(accounts.issue(out.account.id), { secure }),
        });
        return;
      }

      if (p === '/api/auth/login') {
        const out = await accounts.login(body, clientIp(req));
        if (out.error) { sendJson(res, 401, { ok: false, ...out }); return; }
        send(res, 200, JSON.stringify({ ok: true, account: Accounts.publicView(out.account) }), {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': Accounts.cookieHeader(accounts.issue(out.account.id), { secure }),
        });
        return;
      }

      if (p === '/api/auth/logout') {
        send(res, 200, JSON.stringify({ ok: true }), {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': Accounts.cookieHeader('', { secure, clear: true }),
        });
        return;
      }

      if (p === '/api/auth/password') {
        const a = accountFor(req);
        if (!a) { sendJson(res, 401, { ok: false, error: 'Not signed in.' }); return; }
        const out = await accounts.changePassword(a.id, body);
        if (out.error) { sendJson(res, 400, { ok: false, ...out }); return; }
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // Whole store, for the client to hydrate from on boot. Also tells the client
    // who it is signed in as, so it can show that and offer a log-out.
    if (p === '/api/kv' && req.method === 'GET') {
      const bucket = bucketFor(req);
      const data = await storage.getSaves(bucket.ownerType, bucket.ownerId);
      const headers = bucket.cookie ? { 'Set-Cookie': bucket.cookie } : {};
      sendJson(res, 200, {
        ok: true, data,
        user: bucket.account ? bucket.account.username : 'local',
        authed: !!bucket.account,
        account: Accounts.publicView(bucket.account),
      }, headers);
      return;
    }

    // One key, in the requester's own bucket. The key rides in the path,
    // encoded, e.g. /api/kv/fiefdom.save.0
    const m = p.match(/^\/api\/kv\/(.+)$/);
    if (m) {
      const key = decodeURIComponent(m[1]);
      if (key === '_user') { sendJson(res, 403, { ok: false, error: 'reserved' }); return; }
      const bucket = bucketFor(req);
      const headers = bucket.cookie ? { 'Set-Cookie': bucket.cookie } : {};
      if (req.method === 'PUT') {
        const value = await readBody(req);
        await storage.putSave(bucket.ownerType, bucket.ownerId, key, value);
        sendJson(res, 200, { ok: true }, headers);
        return;
      }
      if (req.method === 'DELETE') {
        await storage.deleteSave(bucket.ownerType, bucket.ownerId, key);
        sendJson(res, 200, { ok: true }, headers);
        return;
      }
      if (req.method === 'GET') {
        const value = await storage.getSave(bucket.ownerType, bucket.ownerId, key);
        sendJson(res, 200, { ok: true, value }, headers);
        return;
      }
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }

    if (p.startsWith('/api/')) { sendJson(res, 404, { ok: false, error: 'not found' }); return; }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'method not allowed');
      return;
    }
    await serveStatic(req, res, p);
  } catch (err) {
    console.error('[req]', err.message);
    if (!res.headersSent) send(res, 500, 'server error');
  }
});

// --- the multiplayer socket --------------------------------------------------
//
// One endpoint, /ws, and it is the only place a match is ever spoken to. The
// cookie is checked HERE and nowhere after: a socket is bound to the account
// that opened it for its whole life, so no message it later carries can claim
// to be from somebody else.
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (localPath(url.pathname) !== '/ws') { socket.destroy(); return; }
  const account = accountFor(req);
  if (!account) {
    // Refused before the handshake, so the browser sees a plain 401 and the
    // client can say "sign in to play together" rather than "connection lost".
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  const conn = accept(req, socket, head);
  if (conn) lobby.attach(conn, account);
});

await storage.checkReady();
await accounts.load();
server.listen(PORT, () => {
  console.log(`[fiefdom] serving ${STATIC_DIR} on :${PORT}, accounts and saves in PostgreSQL`);
  console.log(`[fiefdom] accounts: ${accounts.count} registered; multiplayer on /ws`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(() => { void storage.close(); });
  });
}
