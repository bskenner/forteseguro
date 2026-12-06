/**
 * The multiplayer lobby: find a match, or make one.
 *
 * Two screens in one overlay -- the list of open matches, and the room you sit
 * in once you have joined one -- because they are two views of a single
 * conversation with the server and moving between them should not feel like
 * navigating anywhere.
 *
 * The host does one thing nobody else does: place the keeps. That reuses the
 * single-player placement screen (`lordScreen`), so the map a match is fought
 * on is chosen exactly the way a solo game's is, and the picture the host puts
 * a keep on is the terrain everyone wakes up in.
 */

import { MAPS, type MapDef } from '../game/maps';
import { DIFFICULTY, type Difficulty } from '../game/lord';
import { BANNERS, YOU_CSS } from '../game/banners';
import { listMaps, defOf } from '../game/custom';
import { lordScreen, type SeatPlan } from './lords';
import { net } from '../net/socket';
import type { LobbyRow, MatchView, MatchMode, ServerMessage } from '../net/protocol';
import { me, logout, type Account } from '../net/session';
import { t, tn, noteText } from '../i18n';

const CSS = `
#lobby {
  position: fixed; inset: 0; z-index: 30; overflow: auto;
  display: flex; flex-direction: column; align-items: center;
  background:
    radial-gradient(120% 80% at 50% 0%, rgba(84,64,34,.55) 0%, rgba(16,16,14,0) 70%),
    #10100e;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #ecdfc2;
  padding: 34px 20px 44px;
}
#lobby h1 { font-size: 30px; letter-spacing: 8px; color: #f0c869; margin: 0 0 2px; }
#lobby .sub { font-size: 11px; opacity: .55; letter-spacing: 2px; margin-bottom: 20px; }
#lobby .wrap { width: 100%; max-width: 820px; }
#lobby .bar {
  display: flex; align-items: center; gap: 12px; margin-bottom: 14px;
  font-size: 11px; opacity: .75;
}
#lobby .bar .grow { flex: 1; }
#lobby .dotstate { width: 8px; height: 8px; border-radius: 50%; background: #79c06a; }
#lobby .dotstate.bad { background: #d4694a; }
#lobby .dotstate.wait { background: #e2a05f; }
#lobby .panel {
  background: rgba(24,19,12,.88); border: 1px solid rgba(196,162,96,.24);
  border-radius: 6px; padding: 16px 18px; margin-bottom: 14px;
}
#lobby h3 {
  font-size: 12px; letter-spacing: 3px; color: #f0c869; margin: 0 0 12px;
  font-weight: 600;
}
#lobby .row {
  display: flex; align-items: center; gap: 12px; padding: 10px 12px;
  border: 1px solid #3a3228; border-radius: 4px; background: rgba(30,27,22,.7);
  margin-bottom: 8px;
}
#lobby .row .nm { flex: 1; font-size: 13px; }
#lobby .row .meta { font-size: 11px; opacity: .55; }
#lobby .empty { font-size: 11px; opacity: .45; padding: 6px 2px 2px; line-height: 1.7; }
#lobby button {
  background: #2a251d; color: #ecdfc2; border: 1px solid #4a4034; border-radius: 3px;
  font: inherit; font-size: 11px; padding: 6px 12px; cursor: pointer;
}
#lobby button:hover:not(:disabled) { border-color: #f0c869; color: #f0c869; }
#lobby button:disabled { opacity: .35; cursor: default; }
#lobby button.on { border-color: #f0c869; color: #f0c869; }
#lobby button.go {
  background: #f0c869; color: #241d10; border: 0; font-size: 13px;
  letter-spacing: 3px; font-weight: 700; padding: 10px 22px;
}
#lobby .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px; }
#lobby label { display: block; font-size: 10px; opacity: .55; margin-bottom: 4px;
  letter-spacing: 1px; }
#lobby input[type=text], #lobby select {
  width: 100%; box-sizing: border-box; padding: 7px 9px; background: #100e0a;
  color: #ecdfc2; font: inherit; font-size: 12px; border: 1px solid #4a4034;
  border-radius: 3px;
}
#lobby input:focus, #lobby select:focus { outline: none; border-color: #f0c869; }
#lobby .seg { display: flex; gap: 6px; }
#lobby .seg button { flex: 1; white-space: nowrap; }
#lobby .players { display: flex; flex-direction: column; gap: 8px; }
#lobby .player { display: flex; align-items: center; gap: 10px; padding: 9px 11px;
  border: 1px solid #3a3228; border-radius: 4px; background: rgba(30,27,22,.7); }
#lobby .player .dot { width: 12px; height: 12px; border-radius: 50%; flex: 0 0 auto; }
#lobby .player .nm { flex: 1; font-size: 13px; }
#lobby .player .tag { font-size: 10px; opacity: .5; letter-spacing: 1px; }
#lobby .player.away { opacity: .45; }
#lobby .chat {
  height: 150px; overflow: auto; font-size: 11px; line-height: 1.75;
  background: #100e0a; border: 1px solid #3a3228; border-radius: 3px;
  padding: 8px 10px; margin-bottom: 8px;
}
#lobby .chat b { color: #f0c869; font-weight: 600; }
#lobby .chat .sys { opacity: .5; font-style: italic; }
#lobby .say { display: flex; gap: 8px; }
#lobby .say input { flex: 1; }
#lobby .acts { display: flex; gap: 10px; align-items: center; margin-top: 16px; }
#lobby .acts .grow { flex: 1; }
#lobby .err { font-size: 11px; color: #e2a05f; min-height: 16px; margin-top: 8px; }
#lobby .private-toggle { display: flex; align-items: center; gap: 8px; margin-top: 14px;
  color: #ecdfc2; opacity: .9; }
#lobby .private-toggle input { accent-color: #f0c869; }
#lobby .invite-help { font-size: 10px; opacity: .5; margin-top: 5px; line-height: 1.6; }
#lobby .invite-card { display: flex; gap: 8px; align-items: center; }
#lobby .invite-card input { flex: 1; min-width: 0; }
`;

/** What the caller gets back: enough to boot the world. */
export interface LobbyResult {
  match: MatchView;
  you: number;
  rejoin: boolean;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/**
 * Snapshot the free-text fields under `root` (value, focus, caret) and return
 * a function that puts them back on the freshly drawn elements with the same
 * ids. Fields that are not there any more are simply skipped.
 */
export function keepFields(root: HTMLElement): () => void {
  const ids = ['lb-say', 'lb-invite'];
  const saved = ids.map(id => {
    const el = root.querySelector<HTMLInputElement>(`#${id}`);
    return el && {
      id, value: el.value, focused: document.activeElement === el,
      start: el.selectionStart, end: el.selectionEnd,
    };
  }).filter(<T,>(x: T | null): x is T => !!x);
  return () => {
    for (const s of saved) {
      const el = root.querySelector<HTMLInputElement>(`#${s.id}`);
      if (!el) continue;
      if (s.value && !el.value) el.value = s.value;
      if (s.focused) {
        el.focus();
        try { el.setSelectionRange(s.start, s.end); } catch { /* not a text field */ }
      }
    }
  };
}

/** Every map a match can be played on: the shipped ones and this player's own. */
function allMaps(): MapDef[] {
  const custom = listMaps().map(m => defOf(m));
  return [...MAPS, ...custom];
}

/**
 * Open the lobby. Resolves when a match begins, or with null if the player
 * goes back to the title screen.
 */
export function lobbyScreen(account: Account): Promise<LobbyResult | null> {
  return new Promise(resolve => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const root = document.createElement('div');
    root.id = 'lobby';
    root.innerHTML = `
      <h1>${t('lobby.title')}</h1>
      <div class="sub">${t('lobby.signedInAs', { name: escapeHtml(account.username.toUpperCase()) })}</div>
      <div class="wrap">
        <div class="bar">
          <span class="dotstate wait" id="lb-dot"></span>
          <span id="lb-state">${t('lobby.connecting')}</span>
          <span class="grow"></span>
          <button id="lb-signout">${t('lobby.signOut')}</button>
          <button id="lb-back">${t('lobby.titleScreen')}</button>
        </div>
        <div id="lb-body"></div>
      </div>`;
    document.body.appendChild(root);

    const body = root.querySelector<HTMLDivElement>('#lb-body')!;
    const dot = root.querySelector<HTMLSpanElement>('#lb-dot')!;
    const state = root.querySelector<HTMLSpanElement>('#lb-state')!;

    let matches: LobbyRow[] = [];
    let match: MatchView | null = null;
    let error = '';
    let inviteToken = '';
    let pendingInvite = new URLSearchParams(location.search).get('invite')?.trim() ?? '';
    /** Chat and the server's own notices, interleaved as they arrived. */
    let lines: { who: string | null; text: string }[] = [];
    /** Set while the host is on the placement screen, so the room stops redrawing. */
    let placing = false;

    const maps = allMaps();
    const form = {
      name: `${account.username}'s war`,
      mapId: maps[0]?.id ?? '',
      mode: 'versus' as MatchMode,
      aiLords: 0,
      maxPlayers: 2,
      difficulty: 'normal' as Difficulty,
      private: false,
    };

    const clearInviteQuery = () => {
      const url = new URL(location.href);
      if (!url.searchParams.has('invite')) return;
      url.searchParams.delete('invite');
      history.replaceState(history.state, '', url);
    };

    const finish = (result: LobbyResult | null) => {
      offMsg();
      offStatus();
      root.remove();
      style.remove();
      resolve(result);
    };

    // --- the two screens ----------------------------------------------------

    const drawList = () => {
      const rows = matches.map(m => `
        <div class="row">
          <span class="nm">${escapeHtml(m.name)}</span>
          <span class="meta">${escapeHtml(m.map)} · ${m.mode === 'coop' ? t('lobby.coopLower') : t('lobby.versus')}
            · ${t('lobby.aiCount', { n: m.ai })} · ${m.players}/${m.max}</span>
          <button data-join="${m.id}" ${m.players >= m.max || m.state !== 'lobby'
            ? 'disabled' : ''}>${m.state === 'lobby' ? t('lobby.join') : t('lobby.inProgress')}</button>
        </div>`).join('');

      body.innerHTML = `
        <div class="panel">
          <h3>${t('lobby.openMatches')}</h3>
          ${rows || `<div class="empty">${t('lobby.nobodyWaiting')}</div>`}
        </div>
        <div class="panel">
          <h3>${t('lobby.joinInvite')}</h3>
          <div class="say">
            <input type="text" id="lb-invite" maxlength="500"
              placeholder="${t('lobby.pasteInvite')}">
            <button id="lb-join-invite">${t('lobby.joinInviteBtn')}</button>
          </div>
          <div class="invite-help">${t('lobby.inviteHelp')}</div>
        </div>
        <div class="panel">
          <h3>${t('lobby.startMatch')}</h3>
          <div class="fields">
            <div>
              <label for="lb-name">${t('lobby.name')}</label>
              <input type="text" id="lb-name" maxlength="40" value="${escapeHtml(form.name)}">
            </div>
            <div>
              <label for="lb-map">${t('lobby.map')}</label>
              <select id="lb-map">${maps.map(m =>
                `<option value="${escapeHtml(m.id)}"${m.id === form.mapId ? ' selected' : ''}
                  >${escapeHtml(m.name)}</option>`).join('')}</select>
            </div>
            <div>
              <label>${t('lobby.sides')}</label>
              <div class="seg">
                <button data-mode="versus" class="${form.mode === 'versus' ? 'on' : ''}"
                  >${t('lobby.ffa')}</button>
                <button data-mode="coop" class="${form.mode === 'coop' ? 'on' : ''}"
                  >${t('lobby.allies')}</button>
              </div>
            </div>
            <div>
              <label for="lb-max">${t('lobby.players')}</label>
              <select id="lb-max">${[2, 3, 4].map(n =>
                `<option value="${n}"${n === form.maxPlayers ? ' selected' : ''}
                  ${form.private && n !== 2 ? ' disabled' : ''}>${n}</option>`).join('')}</select>
            </div>
            <div>
              <label for="lb-ai">${t('lobby.aiAsWell')}</label>
              <select id="lb-ai">${[0, 1, 2, 3, 4].map(n =>
                `<option value="${n}"${n === form.aiLords ? ' selected' : ''}
                  >${n === 0 ? t('lobby.aiNone') : n}</option>`).join('')}</select>
            </div>
            <div>
              <label for="lb-diff">${t('lobby.theyPlay')}</label>
              <select id="lb-diff">${(['easy', 'normal', 'heavy'] as Difficulty[]).map(d =>
                `<option value="${d}"${d === form.difficulty ? ' selected' : ''}
                  >${DIFFICULTY[d].label}</option>`).join('')}</select>
            </div>
          </div>
          <label class="private-toggle">
            <input type="checkbox" id="lb-private"${form.private ? ' checked' : ''}>
            ${t('lobby.privateToggle')}
          </label>
          <div class="invite-help">${t('lobby.privateHelp')}</div>
          <div class="acts">
            <span class="grow"></span>
            <button class="go" id="lb-create">${t('lobby.create')}</button>
          </div>
        </div>`;
      const errorEl = document.createElement('div');
      errorEl.className = 'err';
      errorEl.id = 'lb-error';
      errorEl.textContent = error;
      body.appendChild(errorEl);

      for (const b of Array.from(body.querySelectorAll<HTMLButtonElement>('[data-join]'))) {
        b.onclick = () => { error = ''; net.send({ t: 'join', id: b.dataset.join! }); };
      }
      body.querySelector<HTMLButtonElement>('#lb-join-invite')!.onclick = () => {
        const raw = body.querySelector<HTMLInputElement>('#lb-invite')!.value.trim();
        let invite = raw;
        try { invite = new URL(raw, location.href).searchParams.get('invite') ?? raw; }
        catch { /* A pasted token is not a URL. */ }
        if (!invite) { error = t('lobby.invalidInvite'); drawList(); return; }
        error = '';
        net.send({ t: 'joinInvite', invite });
      };
      for (const b of Array.from(body.querySelectorAll<HTMLButtonElement>('[data-mode]'))) {
        b.onclick = () => { form.mode = b.dataset.mode as MatchMode; drawList(); };
      }
      const nameEl = body.querySelector<HTMLInputElement>('#lb-name')!;
      nameEl.oninput = () => { form.name = nameEl.value; };
      const bind = <T,>(id: string, set: (v: string) => T) => {
        const el = body.querySelector<HTMLSelectElement>(id)!;
        el.onchange = () => { set(el.value); };
      };
      bind('#lb-map', v => { form.mapId = v; });
      bind('#lb-max', v => { form.maxPlayers = Number(v); });
      bind('#lb-ai', v => { form.aiLords = Number(v); });
      bind('#lb-diff', v => { form.difficulty = v as Difficulty; });
      body.querySelector<HTMLInputElement>('#lb-private')!.onchange = event => {
        form.private = (event.currentTarget as HTMLInputElement).checked;
        if (form.private) form.maxPlayers = 2;
        drawList();
      };

      body.querySelector<HTMLButtonElement>('#lb-create')!.onclick = () => {
        const map = maps.find(m => m.id === form.mapId);
        if (!map) { error = t('lobby.pickMap'); drawList(); return; }
        error = '';
        net.send({
          t: 'create', name: form.name, map, mode: form.mode,
          aiLords: form.aiLords, maxPlayers: form.maxPlayers,
          difficulty: form.difficulty, private: form.private,
        });
      };
    };

    const drawRoom = (m: MatchView) => {
      const you = m.players.find(p => p.username === account.username);
      const host = !!you?.host;
      const here = m.players.filter(p => p.here);
      const everyoneReady = here.every(p => p.ready || p.host);
      const enough = here.length >= 2;

      const players = m.players.map(p => `
        <div class="player${p.here ? '' : ' away'}">
          <span class="dot" style="background:${
            p.slot === you?.slot ? YOU_CSS : BANNERS[p.slot % BANNERS.length].css}"></span>
          <span class="nm">${escapeHtml(p.username)}${p.host ? t('lobby.hostSuffix') : ''}</span>
          <button data-team="${p.slot}" ${p.slot === you?.slot ? '' : 'disabled'}
            >${t('lobby.team', { n: p.team })}</button>
          <span class="tag">${!p.here ? t('lobby.away') : p.host ? t('lobby.host') : p.ready ? t('lobby.ready') : t('lobby.waiting')}</span>
        </div>`).join('');

      const chatHtml = lines.map(l => l.who === null
        ? `<div class="sys">${escapeHtml(l.text)}</div>`
        : `<div><b>${escapeHtml(l.who)}</b> ${escapeHtml(l.text)}</div>`).join('');
      const inviteUrl = inviteToken
        ? (() => {
            const url = new URL(location.href);
            url.searchParams.set('invite', inviteToken);
            return url.toString();
          })()
        : '';
      const privateInvite = m.private
        ? `<div class="panel">
            <h3>${host ? t('lobby.privateInvite') : t('lobby.privateMatch')}</h3>
            ${host && inviteToken
              ? `<div class="invite-card">
                   <input type="text" id="lb-invite-link" readonly value="${escapeHtml(inviteUrl)}">
                   <button id="lb-copy-invite">${t('lobby.copyLink')}</button>
                 </div>
                 <div class="invite-help">${t('lobby.inviteShare')}</div>`
              : `<div class="empty">${t('lobby.roomUnlisted')}</div>`}
          </div>`
        : '';

      body.innerHTML = `
        <div class="panel">
          <h3>${escapeHtml(m.name.toUpperCase())}</h3>
          <div class="empty" style="margin-bottom:12px">
            ${escapeHtml(m.map.name)} · ${m.mode === 'coop' ? t('lobby.alliesMode') : t('lobby.ffaMode')}
            · ${tn('lobby.aiLord', m.aiLords, { n: m.aiLords })}
            (${DIFFICULTY[m.difficulty].label.toLowerCase()})
            · ${t('lobby.upToPlayers', { n: m.maxPlayers })}
          </div>
          ${privateInvite}
          <div class="players">${players}</div>
          <div class="empty">${t('lobby.sameTeam')}</div>
        </div>
        <div class="panel">
          <h3>${t('lobby.talk')}</h3>
          <div class="chat" id="lb-chat">${chatHtml}</div>
          <div class="say">
            <input type="text" id="lb-say" maxlength="300" placeholder="${t('chat.placeholder')}">
            <button id="lb-send">${t('lobby.send')}</button>
          </div>
        </div>
        <div class="acts">
          <button id="lb-leave">${t('lobby.leaveMatch')}</button>
          <span class="grow"></span>
          ${host
            ? `<button class="go" id="lb-start" ${enough && everyoneReady ? '' : 'disabled'}
                >${t('lobby.placeBegin')}</button>`
            : `<button class="go" id="lb-ready">${you?.ready ? t('lobby.notReady') : t('lobby.ready')}</button>`}
        </div>
        <div class="err" id="lb-error">${escapeHtml(error)}</div>`;

      body.querySelector<HTMLButtonElement>('#lb-copy-invite')?.addEventListener('click', async event => {
        const button = event.currentTarget as HTMLButtonElement;
        try {
          await navigator.clipboard.writeText(inviteUrl);
          button.textContent = t('lobby.copied');
          error = '';
          body.querySelector<HTMLDivElement>('#lb-error')!.textContent = '';
        } catch {
          error = t('lobby.copyFail');
          const field = body.querySelector<HTMLInputElement>('#lb-invite-link');
          field?.focus();
          field?.select();
          body.querySelector<HTMLDivElement>('#lb-error')!.textContent = error;
        }
      });

      const chat = body.querySelector<HTMLDivElement>('#lb-chat')!;
      chat.scrollTop = chat.scrollHeight;

      const say = body.querySelector<HTMLInputElement>('#lb-say')!;
      const send = () => {
        const text = say.value.trim();
        if (!text) return;
        net.send({ t: 'chat', text });
        say.value = '';
      };
      body.querySelector<HTMLButtonElement>('#lb-send')!.onclick = send;
      say.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); send(); } };

      for (const b of Array.from(body.querySelectorAll<HTMLButtonElement>('[data-team]'))) {
        b.onclick = () => {
          const p = m.players.find(x => x.slot === Number(b.dataset.team));
          if (!p) return;
          // Cycling through as many teams as there are players is enough: any
          // arrangement of four players into sides is reachable that way, and a
          // free-text field for a team number is a worse way to say it.
          net.send({ t: 'team', team: (p.team % m.maxPlayers) + 1 });
        };
      }
      body.querySelector<HTMLButtonElement>('#lb-leave')!.onclick = () => {
        net.send({ t: 'leave' });
      };
      body.querySelector<HTMLButtonElement>('#lb-ready')?.addEventListener('click', () => {
        net.send({ t: 'ready', on: !you?.ready });
      });
      body.querySelector<HTMLButtonElement>('#lb-start')?.addEventListener('click', () => {
        void placeAndStart(m);
      });
    };

    /**
     * The host's last step: seat every castle on the map, then start.
     *
     * The lobby overlay is hidden rather than torn down, because the placement
     * screen can be backed out of and the room has to still be there behind it.
     */
    const placeAndStart = async (m: MatchView) => {
      const here = m.players.filter(p => p.here);
      const labels = [
        ...here.map(p => p.username),
        ...Array.from({ length: m.aiLords }, (_, k) => t('lobby.aiNamed', { name: BANNERS[
          (here.length + k) % BANNERS.length].name })),
      ];
      const colours = labels.map((_, i) =>
        i === 0 ? YOU_CSS : BANNERS[i % BANNERS.length].css);
      const plan: SeatPlan = {
        labels, colours,
        title: t('lobby.seatLords'),
        sub: t('lobby.oneKeepEach', { map: m.map.name.toUpperCase() }),
        action: t('lobby.begin'),
      };

      placing = true;
      root.style.display = 'none';
      const setup = await lordScreen(m.map, m.difficulty, plan);
      root.style.display = '';
      placing = false;
      if (!setup) { drawRoom(m); return; }

      // lordScreen hands back the host's own seat separately from the rest;
      // the wire wants one flat list in slot order, host first.
      net.send({ t: 'start', seats: [setup.you, ...setup.rivals] });
    };

    const redraw = () => {
      if (placing) return;
      // Replit integration: both screens are rebuilt from scratch on every
      // chat line and every change to the match list, which wiped whatever
      // the player was typing (a chat line, a pasted invite) and took the
      // focus away. Carry the text fields and the caret across the redraw.
      const kept = keepFields(body);
      if (match) drawRoom(match); else drawList();
      kept();
    };

    // --- server traffic -----------------------------------------------------

    const offMsg = net.on((msg: ServerMessage) => {
      switch (msg.t) {
        case 'lobby': matches = msg.matches; if (!match) redraw(); return;
        case 'match':
          // Entering a room clears whatever was said in the last one.
          if (msg.match?.id !== match?.id) {
            lines = [];
            inviteToken = '';
          }
          match = msg.match;
          error = '';
          if (match) clearInviteQuery();
          else inviteToken = '';
          if (!match) net.send({ t: 'sub' });
          redraw();
          return;
        case 'invite':
          inviteToken = msg.token;
          redraw();
          return;
        case 'chat':
          lines.push({ who: msg.from, text: msg.text });
          if (lines.length > 100) lines.shift();
          redraw();
          return;
        case 'note':
          lines.push({ who: null, text: noteText(msg) });
          if (lines.length > 100) lines.shift();
          redraw();
          return;
        case 'err': error = noteText(msg); redraw(); return;
        case 'begin': finish({ match: msg.match, you: msg.you, rejoin: !!msg.rejoin }); return;
      }
    });

    const offStatus = net.onStatus((s, detail) => {
      dot.className = `dotstate ${s === 'open' ? '' : s === 'connecting' ? 'wait' : 'bad'}`;
      state.textContent = s === 'open' ? t('lobby.connected')
        : s === 'connecting' ? t('lobby.connecting')
        : s === 'lost' ? t('lobby.lostRetry', { detail: detail ?? t('lobby.connectionLost') })
        : t('lobby.offline');
      if (s === 'open') {
        net.send({ t: 'sub' });
        if (pendingInvite) {
          net.send({ t: 'joinInvite', invite: pendingInvite });
          pendingInvite = '';
        }
      }
    });

    root.querySelector<HTMLButtonElement>('#lb-back')!.onclick = () => {
      clearInviteQuery();
      if (match) net.send({ t: 'leave' });
      net.close();
      finish(null);
    };
    root.querySelector<HTMLButtonElement>('#lb-signout')!.onclick = async () => {
      net.close();
      await logout();
      finish(null);
    };

    net.open();
    redraw();
  });
}

/**
 * The whole multiplayer entry point: make sure there is an account, then open
 * the lobby. Resolves with the match to play, or null if the player backed out
 * at any point.
 */
export async function multiplayer(
  signIn: () => Promise<Account | null>,
): Promise<LobbyResult | null> {
  const account = await me() ?? await signIn();
  if (!account) return null;
  return lobbyScreen(account);
}
