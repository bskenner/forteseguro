// The lobby, and the relay a running match talks through.
//
// The server does NOT simulate the game. Fiefdom's world lives in the browser
// and always has; porting nineteen thousand lines of simulation into this file
// to make multiplayer work would be a rewrite, not a feature. So the model is
// the one the code already had: each player's browser is authoritative over its
// OWN castle -- its economy, its buildings, its soldiers -- and tells everyone
// else what that castle is doing. Whoever hosts also runs the AI lords.
//
// That makes this file a switchboard: it knows who is in which match, it knows
// the seats and the map, and it forwards `sim` messages between the players of
// a match without looking inside them. Everything about how a castle works
// stays in the game, where it can be read alongside the rest of it.
//
// The honest cost of that choice: a player who edits their own client can lie
// about their own castle. For a game you host for people you know, that is the
// same trust boundary the save API already had. It is written down in the
// README rather than pretended away.

import { randomBytes } from 'node:crypto';

/** A match with nobody left in it is swept after this long. */
const EMPTY_GRACE_MS = 60_000;
/** Chat and names are shown to other players, so they are length-capped here. */
const MAX_CHAT = 300;
const MAX_NAME = 40;
const MAX_HIT_DAMAGE = 256;
/**
 * Replit integration: protocol revision 2 adds the synchronised start. See
 * src/net/protocol.ts for how old and new clients and servers meet.
 */
export const PROTOCOL = 2;
/** The longest a started match waits for everyone to finish loading. */
export const START_WAIT_MS = 300_000;
/** A player who drops while the others wait gets this long to come back. */
export const START_DROP_GRACE_MS = 15_000;
/**
 * A player who drops out of a running match and does not come back within
 * this long forfeits. Without it the seat was kept for ever: nobody simulated
 * that castle any more, blows struck on it went to nobody, and the player left
 * behind could never win.
 */
export const ABANDON_MS = 90_000;

let nextMatchId = 1;

/** Trim, cap, and drop the control characters that would corrupt a chat line. */
function clean(s, max) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function sideOwner(match, side) {
  return side < match.players.length ? side : 0;
}

function sideTeam(match, side) {
  const player = match.players.find(p => p.slot === side);
  return player ? player.team : 100 + side - match.players.length;
}

function validHit(match, player, msg) {
  const side = msg.g;
  if (!Number.isSafeInteger(side)
      || side < 0
      || side >= match.players.length + match.aiLords) return false;

  const owner = sideOwner(match, side);
  if (owner === player.slot || msg.to !== owner) return false;
  if (sideTeam(match, side) === player.team) return false;
  if (!['b', 'u', 'w', 'f'].includes(msg.kind)) return false;
  if (!Number.isSafeInteger(msg.i) || msg.i < 0 || msg.i > 0x7fffffff) return false;
  if (!Number.isSafeInteger(msg.n) || msg.n < 1 || msg.n > MAX_HIT_DAMAGE) return false;
  return true;
}

export class Lobby {
  /** id -> match */
  #matches = new Map();
  /** Unpredictable invitation token -> private match id. */
  #invites = new Map();
  /** Connections watching the match list (i.e. sitting on the lobby screen). */
  #watchers = new Set();
  /** Independent grace-period cleanup timers for each disconnected seat. */
  #sweepTimers = new Map();

  // --- what a client can see -----------------------------------------------

  /** One row of the match list: enough to decide whether to join. */
  #row(m) {
    return {
      id: m.id, name: m.name, host: m.players[0]?.username ?? '-',
      map: m.map?.name ?? '-', mode: m.mode, difficulty: m.difficulty,
      players: m.players.filter(p => p.here).length, max: m.maxPlayers,
      ai: m.aiLords, state: m.state, createdAt: m.createdAt,
    };
  }

  /** The whole match, as its own members see it. */
  #view(m) {
    return {
      id: m.id, name: m.name, mode: m.mode, difficulty: m.difficulty,
      aiLords: m.aiLords, maxPlayers: m.maxPlayers, state: m.state,
      map: m.map, private: m.private,
      players: m.players.map(p => ({
        slot: p.slot, username: p.username, team: p.team,
        ready: p.ready, here: p.here, host: p.slot === 0,
      })),
      seats: m.seats,
    };
  }

  #pushLobby() {
    const rows = [...this.#matches.values()]
      .filter(m => !m.private && m.state !== 'over')
      .map(m => this.#row(m))
      .sort((a, b) => b.createdAt - a.createdAt);
    const text = JSON.stringify({ t: 'lobby', matches: rows });
    for (const c of this.#watchers) c.sendRaw(text);
  }

  #pushMatch(m) {
    const text = JSON.stringify({ t: 'match', match: this.#view(m) });
    for (const p of m.players) if (p.here) p.conn.sendRaw(text);
    this.#pushLobby();
  }

  #note(m, msg, k, p) {
    const text = JSON.stringify({ t: 'note', msg, ...(k ? { k, p } : {}) });
    for (const q of m.players) if (q.here) q.conn.sendRaw(text);
  }

  // --- connection lifecycle -------------------------------------------------

  attach(conn, account) {
    conn.data.account = account;
    conn.data.matchId = null;
    conn.send({ t: 'hello', user: { id: account.id, username: account.username }, proto: PROTOCOL });
    conn.onMessage = msg => this.#dispatch(conn, msg);
    conn.onClose = () => this.#gone(conn);
  }

  #gone(conn, intentional = false) {
    this.#watchers.delete(conn);
    const m = this.#matches.get(conn.data.matchId);
    if (!m) return;
    const p = m.players.find(x => x.conn === conn);
    if (!p) return;
    p.here = false;
    p.conn = null;
    conn.data.matchId = null;

    // A match still being set up loses the chair entirely; one already running
    // keeps it, because that player's castle is still standing and they may
    // well be reloading the tab rather than leaving for good.
    if (m.state === 'lobby') {
      if (m.private && !intentional) {
        this.#note(m, `${p.username} disconnected; waiting for reconnection.`, 'net.disconnectedWait', { name: p.username });
        this.#pushMatch(m);
        this.#sweepLater(m, p);
        return;
      }
      const wasHost = p.slot === 0;
      m.players = m.players.filter(x => x !== p);
      m.players.forEach((x, i) => { x.slot = i; });
      // The host leaving before the start takes the match with them: the seats,
      // the map and the AI lords were all theirs to choose.
      if (wasHost || !m.players.length) {
        this.#deleteMatch(m);
        this.#note(m, 'The host left. This match is closed.', 'net.hostLeft');
        for (const x of m.players) {
          if (!x.here) continue;
          x.conn.data.matchId = null;
          this.#watchers.add(x.conn);
          x.conn.send({ t: 'match', match: null });
        }
        this.#pushLobby();
        return;
      }
    }

    // Replit integration: in a running match a dropped socket is not a
    // departure -- the seat and the castle are kept for them -- so say which
    // it was. The game shows this to the others (it used to drop notices).
    if (m.state === 'playing' && !intentional) {
      this.#note(m, `${p.username} lost the connection. Their castle stands while they reconnect.`,
        'net.lostPlaying', { name: p.username });
    } else {
      this.#note(m, `${p.username} left.`, 'net.left', { name: p.username });
    }
    this.#pushMatch(m);
    // Replit integration: walking out of a running match is a forfeit at once;
    // a dropped connection becomes one if it is not back within ABANDON_MS.
    if (m.state === 'playing' && !p.out) {
      if (intentional) this.#forfeit(m, p, false);
      else this.#abandonLater(m, p);
    }
    if (m.players.includes(p) && !m.players.some(x => x.here)) {
      this.#sweepLater(m, p);
    }
    // Someone the others are waiting on to finish loading has gone: give them
    // a moment to come back, then stop waiting for them.
    if (m.state === 'playing' && (m.goAt === null || m.goAt === undefined) && m.loaded) {
      const t = setTimeout(() => this.#checkGo(m), START_DROP_GRACE_MS);
      t.unref?.();
    }
  }

  #deleteMatch(m) {
    this.#matches.delete(m.id);
    clearTimeout(m.goTimer);
    for (const p of m.players) { clearTimeout(p.abandonTimer); p.abandonTimer = null; }
    for (const timer of this.#sweepTimers.get(m.id)?.values() ?? []) {
      clearTimeout(timer);
    }
    this.#sweepTimers.delete(m.id);
    if (m.inviteToken) this.#invites.delete(m.inviteToken);
  }

  #clearSweep(m, p) {
    const timers = this.#sweepTimers.get(m.id);
    if (!timers) return;
    clearTimeout(timers.get(p));
    timers.delete(p);
    if (!timers.size) this.#sweepTimers.delete(m.id);
  }

  #sweepLater(m, p) {
    this.#clearSweep(m, p);
    let timers = this.#sweepTimers.get(m.id);
    if (!timers) this.#sweepTimers.set(m.id, timers = new Map());
    const timer = setTimeout(() => {
      if (timers.get(p) !== timer) return;
      timers.delete(p);
      if (!timers.size) this.#sweepTimers.delete(m.id);
      if (this.#matches.get(m.id) !== m || p.here || !m.players.includes(p)) return;

      if (!m.players.some(x => x.here)) {
        if (m.private && m.state === 'lobby' && p.slot === 0) {
          this.#note(m, 'The host did not reconnect. This private match is closed.', 'net.hostNoReconnect');
          this.#deleteMatch(m);
          for (const x of m.players) {
            if (!x.here) continue;
            x.conn.data.matchId = null;
            this.#watchers.add(x.conn);
            x.conn.send({ t: 'match', match: null });
          }
          this.#pushLobby();
        } else {
          this.#deleteMatch(m);
          this.#pushLobby();
        }
        return;
      }

      if (m.private && m.state === 'lobby') {
        if (p.slot === 0) {
          this.#note(m, 'The host did not reconnect. This private match is closed.', 'net.hostNoReconnect');
          this.#deleteMatch(m);
          for (const x of m.players) {
            if (!x.here) continue;
            x.conn.data.matchId = null;
            this.#watchers.add(x.conn);
            x.conn.send({ t: 'match', match: null });
          }
          this.#pushLobby();
          return;
        }
        m.players = m.players.filter(x => x !== p);
        m.players.forEach((x, i) => { x.slot = i; });
        this.#note(m, 'A disconnected seat expired and is available again.', 'net.seatExpired');
        this.#pushMatch(m);
      }
    }, EMPTY_GRACE_MS);
    timers.set(p, timer);
    timer.unref?.();
  }

  // --- leaving a running match ----------------------------------------------

  #abandonLater(m, p) {
    clearTimeout(p.abandonTimer);
    p.abandonTimer = setTimeout(() => {
      p.abandonTimer = null;
      if (this.#matches.get(m.id) !== m || p.here || p.out || m.state !== 'playing') return;
      this.#forfeit(m, p, true);
    }, ABANDON_MS);
    p.abandonTimer.unref?.();
  }

  /**
   * Take a player out of a running match on their behalf: they walked out,
   * or never came back. Everyone else hears the same `out` a beaten player
   * sends, so their copy of that castle falls and the last one standing wins.
   */
  #forfeit(m, p, abandoned) {
    if (p.out) return;
    if (abandoned) {
      this.#note(m, `${p.username} did not come back and forfeits the match.`,
        'net.forfeitAbandoned', { name: p.username });
    }
    this.#out(m, p, false);
  }

  /**
   * Mark a player out and tell the others. The host also runs every AI lord;
   * once the host is out nobody simulates them, and lords frozen on everyone
   * else's screen could never be beaten. So they leave the field with the
   * host (`lords`), and the clients take them down too.
   */
  #out(m, p, win) {
    p.out = true;
    clearTimeout(p.abandonTimer);
    p.abandonTimer = null;
    const lords = p.slot === 0 && !win
      ? Array.from({ length: m.aiLords }, (_, k) => m.players.length + k) : [];
    const text = JSON.stringify({ t: 'out', slot: p.slot, win, ...(lords.length ? { lords } : {}) });
    for (const x of m.players) if (x.here && x !== p) x.conn.sendRaw(text);
    if (m.players.filter(x => x.here && !x.out).length <= 1) {
      m.state = 'over';
      this.#pushLobby();
    }
  }

  // --- routing --------------------------------------------------------------

  #dispatch(conn, msg) {
    const fail = (why, k, p) => conn.send({ t: 'err', msg: why, ...(k ? { k, p } : {}) });
    switch (msg.t) {
      case 'sub': this.#watchers.add(conn); this.#pushLobby(); return;
      case 'unsub': this.#watchers.delete(conn); return;
      case 'create': return this.#create(conn, msg, fail);
      case 'join': return this.#join(conn, msg, fail);
      case 'joinInvite': return this.#joinInvite(conn, msg, fail);
      case 'leave': return this.#leave(conn);
      case 'proto': conn.data.proto = Number(msg.v) || 1; return;
      case 'loaded': return this.#loaded(conn);
      case 'ready': return this.#seatChange(conn, p => { p.ready = !!msg.on; });
      case 'team': return this.#seatChange(conn, p => {
        const t = Number(msg.team);
        if (Number.isInteger(t) && t >= 1 && t <= 8) p.team = t;
      });
      case 'chat': return this.#chat(conn, msg);
      case 'start': return this.#start(conn, msg, fail);
      case 'sim': return this.#relay(conn, msg);
      case 'over': return this.#over(conn, msg);
      default: fail(`unknown message: ${msg.t}`, 'err.unknownMessage', { t: msg.t });
    }
  }

  #mine(conn) {
    const m = this.#matches.get(conn.data.matchId);
    if (!m) return [null, null];
    return [m, m.players.find(p => p.conn === conn) ?? null];
  }

  #create(conn, msg, fail) {
    if (conn.data.matchId) return fail('You are already in a match.', 'err.alreadyInMatch');
    const map = msg.map;
    if (!map || typeof map.name !== 'string') return fail('That match has no map.', 'err.noMap');
    const isPrivate = msg.private === true;
    const m = {
      id: String(nextMatchId++),
      name: clean(msg.name, MAX_NAME) || `${conn.data.account.username}'s war`,
      map,
      mode: msg.mode === 'coop' ? 'coop' : 'versus',
      aiLords: Math.max(0, Math.min(6, Number(msg.aiLords) || 0)),
      maxPlayers: isPrivate ? 2 : Math.max(2, Math.min(4, Number(msg.maxPlayers) || 2)),
      difficulty: ['easy', 'normal', 'heavy'].includes(msg.difficulty) ? msg.difficulty : 'normal',
      state: 'lobby', createdAt: Date.now(),
      private: isPrivate,
      inviteToken: isPrivate ? randomBytes(32).toString('base64url') : null,
      players: [], seats: null,
    };
    this.#matches.set(m.id, m);
    if (m.inviteToken) this.#invites.set(m.inviteToken, m.id);
    this.#sit(m, conn);
    this.#pushMatch(m);
    if (m.inviteToken) conn.send({ t: 'invite', token: m.inviteToken });
  }

  #sit(m, conn) {
    const slot = m.players.length;
    m.players.push({
      slot, conn, here: true, out: false,
      accountId: conn.data.account.id,
      username: conn.data.account.username,
      // Co-op puts every human on one side by default; versus gives each their
      // own. Either can be changed in the lobby -- the mode only picks the
      // sensible starting arrangement.
      team: m.mode === 'coop' ? 1 : slot + 1,
      ready: false,
    });
    conn.data.matchId = m.id;
    this.#watchers.delete(conn);
  }

  #join(conn, msg, fail) {
    if (conn.data.matchId) return fail('You are already in a match.', 'err.alreadyInMatch');
    const m = this.#matches.get(String(msg.id));
    if (!m) return fail('That match is gone.', 'err.matchGone');
    return this.#joinRoom(conn, m, fail, false);
  }

  #joinInvite(conn, msg, fail) {
    if (conn.data.matchId) return fail('You are already in a match.', 'err.alreadyInMatch');
    const token = typeof msg.invite === 'string' ? msg.invite : '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      return fail('That invitation is invalid or has expired.', 'err.inviteInvalid');
    }
    const id = this.#invites.get(token);
    const m = id ? this.#matches.get(id) : null;
    if (!m?.private) return fail('That invitation is invalid or has expired.', 'err.inviteInvalid');
    return this.#joinRoom(conn, m, fail, true);
  }

  #joinRoom(conn, m, fail, viaInvite) {
    // Rejoining a match you are already seated in -- a reload, a dropped
    // connection -- is a reconnect, not a new chair.
    const seat = m.players.find(p => p.accountId === conn.data.account.id);
    if (seat) {
      // Replit integration: a player who forfeited (or was timed out) does not
      // get the castle back -- the others have already been told it fell.
      if (seat.out && m.state !== 'lobby') {
        return fail('You have already left that match.', 'err.matchLeft');
      }
      this.#clearSweep(m, seat);
      clearTimeout(seat.abandonTimer);
      seat.abandonTimer = null;
      seat.conn = conn;
      seat.here = true;
      conn.data.matchId = m.id;
      this.#watchers.delete(conn);
      this.#note(m, `${seat.username} is back.`, 'net.back', { name: seat.username });
      this.#pushMatch(m);
      if (m.private && seat.slot === 0 && m.inviteToken) {
        conn.send({ t: 'invite', token: m.inviteToken });
      }
      if (m.state === 'playing') {
        conn.send({ t: 'begin', match: this.#view(m), you: seat.slot, rejoin: true });
      }
      return;
    }

    if (m.private && !viaInvite) {
      return fail('That private match can only be joined with its invitation.', 'err.inviteOnly');
    }
    if (m.state !== 'lobby') return fail('That match has already started.', 'err.alreadyStarted');
    const occupied = m.private ? m.players.length : m.players.filter(p => p.here).length;
    if (occupied >= m.maxPlayers) return fail('That match is full.', 'err.matchFull');
    this.#sit(m, conn);
    this.#note(m, `${conn.data.account.username} joined.`, 'net.joined', { name: conn.data.account.username });
    this.#pushMatch(m);
  }

  #leave(conn) {
    const [m] = this.#mine(conn);
    conn.send({ t: 'match', match: null });
    if (!m) return;
    this.#gone(conn, true);
    // #gone assumes the socket died; a deliberate leave keeps it, back on the
    // lobby screen and watching the list.
    this.#watchers.add(conn);
    this.#pushLobby();
  }

  #seatChange(conn, apply) {
    const [m, p] = this.#mine(conn);
    if (!m || !p || m.state !== 'lobby') return;
    apply(p);
    this.#pushMatch(m);
  }

  #chat(conn, msg) {
    const [m, p] = this.#mine(conn);
    if (!m || !p) return;
    const text = clean(msg.text, MAX_CHAT);
    if (!text) return;
    const out = JSON.stringify({
      t: 'chat', from: p.username, slot: p.slot, text, at: Date.now(),
    });
    for (const x of m.players) if (x.here) x.conn.sendRaw(out);
  }

  /**
   * Begin.
   *
   * The host sends the seats, because the host chose them on the placement
   * screen -- the same screen single-player uses, so the map you place a keep
   * on is the map you wake up in. The server checks there is one for everybody
   * and then tells each player which seat is theirs.
   */
  #start(conn, msg, fail) {
    const [m, p] = this.#mine(conn);
    if (!m || !p) return fail('You are not in a match.', 'err.notInMatch');
    if (p.slot !== 0) return fail('Only the host can start the match.', 'err.onlyHostStart');
    if (m.state !== 'lobby') return fail('Already started.', 'err.alreadyStartedShort');
    const here = m.players.filter(x => x.here);
    if (here.length < 2) return fail('A multiplayer match needs at least two players.', 'err.needTwo');
    if (here.some(x => !x.ready && x.slot !== 0)) return fail('Not everyone is ready.', 'err.notReady');

    const seats = Array.isArray(msg.seats) ? msg.seats : null;
    const want = here.length + m.aiLords;
    if (!seats || seats.length < want) return fail('The map has no seat for everyone.', 'err.noSeat');
    m.seats = seats.slice(0, want).map(s => ({ x: Math.round(s.x), z: Math.round(s.z) }));
    m.state = 'playing';
    m.startedAt = Date.now();
    // The clocks start together, when everybody has loaded (#loaded), or
    // when the server stops waiting.
    m.loaded = new Set();
    m.goAt = null;
    m.goTimer = setTimeout(() => this.#go(m), START_WAIT_MS);
    m.goTimer.unref?.();

    for (const x of m.players) {
      if (!x.here) continue;
      x.conn.send({ t: 'begin', match: this.#view(m), you: x.slot });
      this.#watchers.delete(x.conn);
    }
    this.#pushLobby();
  }

  // --- the synchronised start (protocol 2) -----------------------------------

  /** A player has loaded the match. Start when nobody else is still loading. */
  #loaded(conn) {
    const [m, p] = this.#mine(conn);
    if (!m || !p || m.state !== 'playing') return;
    // Already under way: a rejoin, or someone the server stopped waiting for.
    if (m.goAt !== null && m.goAt !== undefined) { conn.send({ t: 'go', late: true }); return; }
    m.loaded ??= new Set();
    m.loaded.add(p.slot);
    this.#checkGo(m);
  }

  /** Who is present, speaks protocol 2, and has not said they have loaded. */
  #stillLoading(m) {
    return m.players.filter(x => x.here && !x.out
      && (x.conn?.data?.proto ?? 1) >= 2 && !m.loaded?.has(x.slot));
  }

  #checkGo(m) {
    if (m.state !== 'playing' || (m.goAt !== null && m.goAt !== undefined)) return;
    const waiting = this.#stillLoading(m);
    if (!waiting.length) { this.#go(m); return; }
    const text = JSON.stringify({ t: 'wait', for: waiting.map(x => x.username) });
    for (const x of m.players) if (x.here && m.loaded?.has(x.slot)) x.conn.sendRaw(text);
  }

  #go(m) {
    if (m.goAt !== null && m.goAt !== undefined) return;
    if (this.#matches.get(m.id) !== m) return;
    m.goAt = Date.now();
    clearTimeout(m.goTimer);
    m.goTimer = null;
    const text = JSON.stringify({ t: 'go' });
    for (const x of m.players) if (x.here) x.conn.sendRaw(text);
  }

  /**
   * Pass a simulation message to the other players of the match.
   *
   * The payload is never inspected: what a castle broadcasts is the game's
   * business, and a server that had to understand it would have to be updated
   * in step with every change to the simulation.
   */
  #relay(conn, msg) {
    const [m, p] = this.#mine(conn);
    // Replit integration: a `dead` is still passed on after the match is over.
    // The loser's `over` can be what ends it, and older clients send `dead`
    // after `over`; dropping it left the winner facing a beaten castle.
    if (!m || !p) return;
    if (m.state !== 'playing' && !(m.state === 'over' && msg.k === 'dead')) return;
    // This is protocol validation, not server-side combat simulation: the
    // original game remains peer-authoritative. Reject malformed, self-owned,
    // misaddressed, friendly-fire, and implausibly large hit reports here.
    if (msg.k === 'hit' && !validHit(m, p, msg)) return;
    msg.from = p.slot;
    const text = JSON.stringify(msg);
    // `to` addresses one player: a blow lands on somebody's castle in
    // particular, and sending it to the other three is waste at ten a second.
    const to = Number.isInteger(msg.to) ? msg.to : null;
    for (const x of m.players) {
      if (!x.here || x === p) continue;
      if (to !== null && x.slot !== to) continue;
      x.conn.sendRaw(text);
    }
  }

  #over(conn, msg) {
    const [m, p] = this.#mine(conn);
    if (!m || !p || p.out) return;
    this.#out(m, p, !!msg.win);
  }
}
