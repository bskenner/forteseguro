// Player accounts: registration, login, and the signed cookie that carries a
// session.
//
// Fiefdom was a single-player game served off a folder, so "who are you" was a
// question nobody had to answer -- the optional Cloudflare Access path let the
// edge answer it instead. Multiplayer makes it unavoidable: a lobby needs names
// to show, and a match needs to know that the player who reconnects is the same
// one who left. So the server grew accounts of its own.
//
// Passwords remain scrypt hashes. Accounts live in PostgreSQL; sessions remain
// stateless HMAC-signed cookies whose key comes from Replit Secrets.
//
// Deliberately NOT here: email verification. The email is an identifier and a
// way to reach a player, nothing more; there is no SMTP server to depend on and
// no unverified-account limbo to explain. If verification is ever wanted, every
// account already carries a `verified` flag for it to set.

import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);

/** How long a login lasts before the player has to type the password again. */
const SESSION_DAYS = 30;
/** scrypt output length. 64 bytes is the usual comfortable choice. */
const KEY_LEN = 64;

export const USERNAME_RE = /^[a-zA-Z0-9_-]{3,16}$/;
// Deliberately loose. A stricter regex rejects real addresses far more often
// than it catches a typo, and there is no verification mail riding on it.
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8;

/**
 * Everyone who has ever registered, and the secret that signs their sessions.
 *
 * One file for the lot. A self-hosted game has tens of players, not millions,
 * and a single atomic rewrite is both simpler and safer than a directory of
 * files that can go half-written.
 */
export class Accounts {
  #store;
  #accounts = [];
  #secret = null;
  /** ip -> { n, until }: failed sign-in attempts, so guessing costs something. */
  #attempts = new Map();

  constructor(store) {
    this.#store = store;
  }

  async load() {
    const configuredSecret = process.env.SESSION_SECRET;
    if (!configuredSecret || Buffer.byteLength(configuredSecret) < 32) {
      throw new Error('SESSION_SECRET must contain at least 32 bytes.');
    }
    this.#secret = Buffer.from(configuredSecret, 'utf8');
    this.#accounts = await this.#store.loadAccounts();
    console.log(`[accounts] ${this.#accounts.length} registered`);
  }

  get count() { return this.#accounts.length; }

  byId(id) { return this.#accounts.find(a => a.id === id) ?? null; }

  /** Sign-in accepts either the username or the email, so nobody has to remember which. */
  #byLogin(name) {
    const k = String(name || '').trim().toLowerCase();
    return this.#accounts.find(a => a.usernameLower === k || a.emailLower === k) ?? null;
  }

  /** What the client is allowed to see about an account -- never the hash. */
  static publicView(a) {
    return a && { id: a.id, username: a.username, email: a.email, createdAt: a.createdAt };
  }

  // --- passwords ------------------------------------------------------------

  async #hash(password, salt) {
    return (await scrypt(password, salt, KEY_LEN)).toString('hex');
  }

  async #verify(account, password) {
    const got = Buffer.from(await this.#hash(password, account.salt), 'hex');
    const want = Buffer.from(account.hash, 'hex');
    // Lengths differ only if the stored hash is corrupt, and timingSafeEqual
    // throws rather than returning false in that case.
    return got.length === want.length && timingSafeEqual(got, want);
  }

  // --- rate limiting --------------------------------------------------------
  //
  // Crude on purpose: a counter per address, cleared on success. It is not
  // trying to stop a botnet, only to make "try the ten thousand worst passwords"
  // slower than giving up.

  #throttled(ip) {
    const rec = this.#attempts.get(ip);
    if (!rec) return 0;
    if (Date.now() > rec.until) { this.#attempts.delete(ip); return 0; }
    return rec.n >= 10 ? Math.ceil((rec.until - Date.now()) / 1000) : 0;
  }

  #failed(ip) {
    const rec = this.#attempts.get(ip) ?? { n: 0, until: 0 };
    rec.n++;
    rec.until = Date.now() + 15 * 60_000;
    this.#attempts.set(ip, rec);
  }


  /** Player-facing error: English `error` stays as a fallback; `k`/`p` is what a current client translates. */
  #fail(error, k, field, p) {
    const out = { error, k };
    if (field) out.field = field;
    if (p) out.p = p;
    return out;
  }

  // --- the three things a player can do -------------------------------------

  /**
   * Register. Returns { error } for anything the player can fix, so the form
   * can say which field is wrong rather than "registration failed".
   */
  async register({ username, email, password }) {
    username = String(username ?? '').trim();
    email = String(email ?? '').trim();
    password = String(password ?? '');

    if (!USERNAME_RE.test(username)) {
      return this.#fail('A username is 3 to 16 letters, digits, - or _.', 'auth.usernameRules', 'username');
    }
    if (!EMAIL_RE.test(email)) {
      return this.#fail('That does not look like an email address.', 'auth.badEmail', 'email');
    }
    if (password.length < MIN_PASSWORD) {
      return this.#fail(`A password needs at least ${MIN_PASSWORD} characters.`, 'auth.passwordMin', 'password', { n: MIN_PASSWORD });
    }
    const usernameLower = username.toLowerCase();
    const emailLower = email.toLowerCase();
    if (this.#accounts.some(a => a.usernameLower === usernameLower)) {
      return this.#fail('That name is taken.', 'auth.nameTaken', 'username');
    }
    if (this.#accounts.some(a => a.emailLower === emailLower)) {
      return this.#fail('There is already an account for that address.', 'auth.emailTaken', 'email');
    }

    const salt = randomBytes(16).toString('hex');
    const account = {
      id: randomBytes(9).toString('base64url'),
      username, usernameLower, email, emailLower,
      salt, hash: await this.#hash(password, salt),
      // No mail is sent, so nothing can flip this yet. It exists so that adding
      // verification later is a change to the login check and not a migration.
      verified: false,
      createdAt: Date.now(), lastSeen: Date.now(),
    };
    try {
      await this.#store.insertAccount(account);
    } catch (error) {
      if (error.code === '23505') {
        return this.#fail('That name or email is already registered.', 'auth.alreadyRegistered', 'username');
      }
      throw error;
    }
    this.#accounts.push(account);
    console.log(`[accounts] registered ${username}`);
    return { account };
  }

  async login({ name, password }, ip = '?') {
    const wait = this.#throttled(ip);
    if (wait) return this.#fail(`Too many attempts. Try again in ${Math.ceil(wait / 60)} min.`, 'auth.tooMany', undefined, { n: Math.ceil(wait / 60) });

    const account = this.#byLogin(name);
    // One message for both halves: saying WHICH was wrong tells a stranger
    // whether a name exists.
    const no = this.#fail('Wrong name or password.', 'auth.wrongPassword');
    if (!account) { this.#failed(ip); return no; }
    if (!await this.#verify(account, String(password ?? ''))) { this.#failed(ip); return no; }

    this.#attempts.delete(ip);
    account.lastSeen = Date.now();
    await this.#store.updateAccount(account);
    return { account };
  }

  async changePassword(id, { current, next }) {
    const account = this.byId(id);
    if (!account) return this.#fail('No such account.', 'auth.noAccount');
    if (!await this.#verify(account, String(current ?? ''))) {
      return this.#fail('That is not your current password.', 'auth.notCurrentPassword', 'current');
    }
    if (String(next ?? '').length < MIN_PASSWORD) {
      return this.#fail(`A password needs at least ${MIN_PASSWORD} characters.`, 'auth.passwordMin', 'next', { n: MIN_PASSWORD });
    }
    account.salt = randomBytes(16).toString('hex');
    account.hash = await this.#hash(next, account.salt);
    await this.#store.updateAccount(account);
    return { account };
  }

  // --- stateless sessions ---------------------------------------------------

  /**
   * A cookie value: the account id, when it expires, and an HMAC over both.
   *
   * Nothing secret rides in it, and it cannot be edited: changing either half
   * breaks the signature. The signing key is supplied through SESSION_SECRET.
   */
  issue(accountId) {
    const exp = Date.now() + SESSION_DAYS * 86_400_000;
    const body = `${accountId}.${exp}`;
    return `${body}.${this.#sign(body)}`;
  }

  #sign(body) {
    return createHmac('sha256', this.#secret).update(body).digest('base64url');
  }

  issueAnonymous() {
    const id = randomBytes(32).toString('base64url');
    const exp = Date.now() + Accounts.ANON_DAYS * 86_400_000;
    const body = `anon.${id}.${exp}`;
    return `${body}.${this.#sign(body)}`;
  }

  verifyAnonymousToken(token) {
    if (typeof token !== 'string') return null;
    const i = token.lastIndexOf('.');
    if (i < 0) return null;
    const body = token.slice(0, i), sig = token.slice(i + 1);
    const want = Buffer.from(this.#sign(body));
    const got = Buffer.from(sig);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const parts = body.split('.');
    if (parts.length !== 3 || parts[0] !== 'anon' || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
    const exp = Number(parts[2]);
    if (!Number.isFinite(exp) || Date.now() > exp) return null;
    return parts[1];
  }

  /** The account a cookie names, or null if it is missing, stale or forged. */
  verifyToken(token) {
    if (typeof token !== 'string') return null;
    const i = token.lastIndexOf('.');
    if (i < 0) return null;
    const body = token.slice(0, i), sig = token.slice(i + 1);
    const want = Buffer.from(this.#sign(body));
    const got = Buffer.from(sig);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const dot = body.lastIndexOf('.');
    const id = body.slice(0, dot);
    const exp = Number(body.slice(dot + 1));
    if (!Number.isFinite(exp) || Date.now() > exp) return null;
    return this.byId(id);
  }

  static COOKIE = 'fiefdom_session';
  static ANON_COOKIE = 'fiefdom_anon';
  static ANON_DAYS = 365;

  /** The Set-Cookie for a fresh session, or for clearing one. */
  static cookieHeader(value, { secure, clear = false, anonymous = false } = {}) {
    const name = anonymous ? Accounts.ANON_COOKIE : Accounts.COOKIE;
    const bits = [
      `${name}=${clear ? '' : value}`,
      'Path=/', 'HttpOnly', 'SameSite=Lax',
      clear ? 'Max-Age=0' : `Max-Age=${(anonymous ? Accounts.ANON_DAYS : SESSION_DAYS) * 86_400}`,
    ];
    if (secure) bits.push('Secure');
    return bits.join('; ');
  }

  static readCookie(req) {
    const m = (req.headers.cookie || '').match(
      new RegExp(`(?:^|;\\s*)${Accounts.COOKIE}=([^;]+)`));
    return m ? m[1] : null;
  }

  static readAnonymousCookie(req) {
    const m = (req.headers.cookie || '').match(
      new RegExp(`(?:^|;\\s*)${Accounts.ANON_COOKIE}=([^;]+)`));
    return m ? m[1] : null;
  }
}
