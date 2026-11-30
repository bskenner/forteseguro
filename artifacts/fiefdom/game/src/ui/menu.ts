import { MAPS, ratings, type MapDef } from '../game/maps';
import { listSlots, listAutosaves, setBootIntent, playTime, savedWhen, isAutosave } from '../game/save';
import { listMaps, deleteMap, defOf, type CustomMap } from '../game/custom';
import { versionButton, VERSION_CSS } from './whatsnew';
import { bugReportLink } from './bugreport';
import { currentUser, isSignedIn, store } from '../game/backend';
import { logout, multiplayerAvailable } from '../net/session';
import { resumableMatchId } from '../net/resume';
import { type Difficulty } from '../game/lord';
import { lordScreen, type LordSetup } from './lords';
import { t, tn, languageControl, LOCALE_EVENT } from '../i18n';

const DIFF_KEY = 'fiefdom.difficulty';
function readDifficulty(): Difficulty {
  const v = store.getItem(DIFF_KEY);
  return v === 'easy' || v === 'normal' || v === 'heavy' ? v : 'normal';
}

/** Minimal HTML escaping for an email shown in the footer. */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

/**
 * What the player chose. The menu can send you to the editor as well as into
 * a game, so it cannot just resolve with a map.
 */

/** Whether this page has already followed its ?invite= link into the lobby. */
let inviteFollowed = false;

export type MenuChoice =
  | { kind: 'play'; map: MapDef; setup: LordSetup }
  | { kind: 'edit'; edit: CustomMap | null }
  | { kind: 'multiplayer' };

/**
 * The title screen: pick a map, then play.
 *
 * Resolves with the chosen map and tears itself down. The world is not
 * generated until this settles, so the choice actually shapes the terrain
 * rather than being applied to a map that already exists.
 */
const CSS = `
#menu {
  position: fixed; inset: 0; z-index: 30; overflow: auto;
  display: flex; flex-direction: column; align-items: center;
  background:
    radial-gradient(120% 80% at 50% 0%, rgba(84,64,34,.55) 0%, rgba(16,16,14,0) 70%),
    #10100e;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #ecdfc2;
  padding: 40px 20px 56px;
}
#menu h1 {
  font-size: 46px; letter-spacing: 10px; font-weight: 600; color: #f0c869;
  text-shadow: 0 2px 14px rgba(0,0,0,.7); margin-bottom: 4px;
}
#menu .sub { font-size: 12px; opacity: .6; letter-spacing: 2px; margin-bottom: 26px; }
#menu .maps {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(268px, 1fr));
  gap: 12px; width: 100%; max-width: 900px;
}
#menu .map {
  text-align: left; cursor: pointer; padding: 14px 16px 13px;
  background: rgba(24,19,12,.88); border: 1px solid rgba(196,162,96,.28);
  border-radius: 6px; transition: border-color .12s, background .12s, transform .12s;
}
#menu .map:hover { border-color: rgba(240,200,105,.6); background: rgba(34,27,17,.95); }
#menu .map.on {
  border-color: #f0c869; background: rgba(44,34,19,.98);
  transform: translateY(-1px); box-shadow: 0 6px 18px rgba(0,0,0,.45);
}
#menu .map h3 { font-size: 15px; color: #f0c869; margin-bottom: 3px; font-weight: 600; }
#menu .map .diff { font-size: 10px; letter-spacing: 1px; text-transform: uppercase; }
#menu .map .diff.Gentle { color: #8fbf6a; }
#menu .map .diff.Fair   { color: #f0c869; }
#menu .map .diff.Harsh  { color: #e2794f; }
#menu .map .diff.Yours  { color: #9ac0e0; }
#menu .map.mine { border-color: rgba(154,192,224,.30); }
#menu .map.mine.on { border-color: #9ac0e0; }
#menu .own { display: flex; gap: 5px; margin-top: 9px; }
#menu .own button { flex: 1; padding: 5px 0; font: inherit; font-size: 10px;
  cursor: pointer; color: #ecdfc2; background: rgba(255,255,255,.06);
  border: 1px solid rgba(196,162,96,.24); border-radius: 3px; }
#menu .own button:hover { background: rgba(255,255,255,.13); }
#menu .own button.danger { color: #10100e; background: #e2794f; border-color: #e2794f; }
#menu .map.make { display: flex; flex-direction: column; justify-content: center;
  border-style: dashed; border-color: rgba(196,162,96,.34); min-height: 120px; }
#menu .map.make h3 { color: #f0c869; }
#menu .map.make p { margin-bottom: 0; }
#menu .map p { font-size: 11.5px; line-height: 1.55; opacity: .78; margin: 7px 0 10px; }
#menu .stat { display: grid; grid-template-columns: 62px 1fr; gap: 8px;
              align-items: center; font-size: 10px; margin-top: 3px; opacity: .85; }
#menu .pips { display: flex; gap: 3px; }
#menu .pip { width: 15px; height: 5px; border-radius: 1px; background: rgba(236,223,194,.16); }
#menu .pip.on { background: #c8a55f; }
#menu .foe { font-size: 10.5px; margin-top: 9px; padding-top: 8px;
             border-top: 1px solid rgba(196,162,96,.14); }
#menu .foe b { color: #e2794f; }
#menu .foe.none b { color: #8fbf6a; }
#menu .diff { margin-top: 24px; display: flex; align-items: center; gap: 7px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
#menu .diff .lbl { font-size: 11px; letter-spacing: .08em; text-transform: uppercase;
  opacity: .55; margin-right: 4px; }
#menu .diff button { padding: 6px 16px; font: inherit; font-size: 12px; cursor: pointer;
  color: #ecdfc2; background: rgba(60,48,28,.6);
  border: 1px solid rgba(196,162,96,.3); border-radius: 5px; }
#menu .diff button:hover { background: rgba(84,66,36,.85); border-color: rgba(240,200,105,.55); }
#menu .diff button.on { background: rgba(240,200,105,.22); border-color: var(--gold, #f0c869);
  color: #fff; font-weight: 600; }
#menu .acts {
  display: flex; gap: 12px; align-items: center; flex-wrap: wrap;
  justify-content: center;
}
#menu .go.alt {
  background: transparent; color: #f0c869;
  border: 1px solid rgba(240,200,105,.6);
}
#menu .go.alt:hover { background: rgba(240,200,105,.12); }
#menu .go {
  margin-top: 16px; padding: 12px 44px; font: inherit; font-size: 14px;
  letter-spacing: 3px; cursor: pointer; color: #10100e; background: #f0c869;
  border: none; border-radius: 5px; font-weight: 600;
}
#menu .go:hover { background: #ffdc86; }
#menu .go:disabled { opacity: .35; cursor: default; }
#menu .saves { width: 100%; max-width: 900px; margin-top: 24px; }
#menu .saves h4 { font-size: 10px; letter-spacing: 2px; opacity: .5;
                  text-transform: uppercase; margin-bottom: 8px; text-align: center; }
#menu .slot { display: grid; grid-template-columns: 1fr auto; gap: 10px;
              align-items: center; padding: 9px 13px; margin-bottom: 6px; font-size: 11.5px;
              background: rgba(24,19,12,.8); border: 1px solid rgba(196,162,96,.2);
              border-radius: 5px; }
#menu .slot .when { font-size: 9.5px; opacity: .5; }
#menu .slot button { padding: 6px 16px; font: inherit; font-size: 11px; cursor: pointer;
                     color: #10100e; background: #c8a55f; border: none; border-radius: 4px;
                     font-weight: 600; }
#menu .slot button:hover { background: #f0c869; }
#menu .note { margin-top: 16px; font-size: 10.5px; opacity: .45; max-width: 620px;
              text-align: center; line-height: 1.6; }
#menu .ver { margin-top: 10px; }
#menu .credit { margin-top: 12px; font-size: 10px; opacity: .55; text-align: center; max-width: 620px; }
#menu .credit summary { cursor: pointer; letter-spacing: 1px; }
#menu .credit p { margin-top: 6px; line-height: 1.6; }
#menu .credit a { color: #f0c869; margin: 0 5px; }
${VERSION_CSS}
`;

export function showMenu(): Promise<MenuChoice> {
  return new Promise(resolve => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const root = document.createElement('div');
    root.id = 'menu';
    document.body.appendChild(root);

    const h1 = document.createElement('h1');
    h1.textContent = t('menu.title');
    root.appendChild(h1);

    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = t('menu.tagline');
    root.appendChild(sub);

    const grid = document.createElement('div');
    grid.className = 'maps';
    root.appendChild(grid);

    let chosen: MapDef = MAPS[0];
    const cards: HTMLElement[] = [];

    MAPS.forEach((m, i) => {
      const card = document.createElement('div');
      card.className = 'map' + (i === 0 ? ' on' : '');

      const head = document.createElement('h3');
      head.textContent = m.name;
      card.appendChild(head);

      const diff = document.createElement('div');
      diff.className = `diff ${m.difficulty}`;
      diff.textContent = t(`map.diff.${m.difficulty}`);
      card.appendChild(diff);

      const p = document.createElement('p');
      p.textContent = m.blurb;
      card.appendChild(p);

      for (const r of ratings(m)) {
        const row = document.createElement('div');
        row.className = 'stat';
        const label = document.createElement('span');
        label.textContent = r.label;
        const pips = document.createElement('span');
        pips.className = 'pips';
        for (let k = 0; k < 4; k++) {
          const pip = document.createElement('span');
          pip.className = 'pip' + (k < r.value ? ' on' : '');
          pips.appendChild(pip);
        }
        row.append(label, pips);
        card.appendChild(row);
      }

      const foe = document.createElement('div');
      foe.className = 'foe' + (m.lords ? '' : ' none');
      // A suggestion now, not a fact: the next screen decides who turns up.
      foe.innerHTML = m.lords === 0
        ? t('menu.suggestedNone')
        : m.lords === 1
          ? t('menu.suggestedOne')
          : t('menu.suggestedMany', { n: m.lords });
      card.appendChild(foe);

      card.onclick = () => {
        chosen = m;
        for (const c of cards) c.classList.remove('on');
        card.classList.add('on');
      };
      cards.push(card);
      grid.appendChild(card);
    });

    // Hand-drawn maps sit in the same grid as the shipped ones: they are
    // played exactly the same way, and a separate list would imply otherwise.
    const mine = listMaps();
    for (const m of mine) {
      const def = defOf(m);
      const card = document.createElement('div');
      card.className = 'map mine';

      const head = document.createElement('h3');
      head.textContent = m.name;
      card.appendChild(head);

      const diff = document.createElement('div');
      diff.className = 'diff Yours';
      diff.textContent = t('menu.yourMap');
      card.appendChild(diff);

      const p = document.createElement('p');
      p.textContent = t('menu.paintedWhen', { when: savedWhen(m.savedAt) });
      card.appendChild(p);

      const foe = document.createElement('div');
      foe.className = 'foe' + (m.lords ? '' : ' none');
      foe.innerHTML = m.lords === 0
        ? t('menu.suggestedNoneShort')
        : tn('menu.suggestedLords', m.lords, { n: m.lords });
      card.appendChild(foe);

      const row = document.createElement('div');
      row.className = 'own';
      const ed = document.createElement('button');
      ed.textContent = t('menu.edit');
      ed.onclick = e => {
        e.stopPropagation();
        root.remove(); style.remove();
        resolve({ kind: 'edit', edit: m });
      };
      const del = document.createElement('button');
      del.textContent = t('menu.delete');
      del.onclick = e => {
        e.stopPropagation();
        // Two clicks, because there is no undo and no copy of this anywhere.
        if (del.dataset.armed) { deleteMap(m.id); card.remove(); return; }
        del.dataset.armed = '1';
        del.textContent = t('menu.really');
        del.classList.add('danger');
      };
      row.append(ed, del);
      card.appendChild(row);

      card.onclick = () => {
        chosen = def;
        for (const c of cards) c.classList.remove('on');
        card.classList.add('on');
      };
      cards.push(card);
      grid.appendChild(card);
    }

    const make = document.createElement('div');
    make.className = 'map make';
    make.innerHTML = `<h3>${t('menu.drawOwn')}</h3>`
      + `<p>${t('menu.drawBlurb')}</p>`;
    make.onclick = () => {
      root.remove(); style.remove();
      resolve({ kind: 'edit', edit: null });
    };
    grid.appendChild(make);


    const go = document.createElement('button');
    go.className = 'go';
    go.textContent = t('menu.chooseLords');
    const onLocale = () => { location.reload(); };
    const leave = () => {
      window.removeEventListener(LOCALE_EVENT, onLocale);
      root.remove(); style.remove();
    };
    window.addEventListener(LOCALE_EVENT, onLocale);
    go.onclick = async () => {
      // Page one picks the ground; page two decides who is standing on it.
      // The map list stays alive underneath so "another map" costs nothing --
      // it is hidden rather than torn down, and a player comparing two maps
      // does not lose the one he had highlighted.
      root.style.display = 'none';
      const setup = await lordScreen(chosen, readDifficulty());
      if (!setup) { root.style.display = ''; return; }
      store.setItem(DIFF_KEY, setup.difficulty);
      leave();
      resolve({ kind: 'play', map: chosen, setup });
    };

    const acts = document.createElement('div');
    acts.className = 'acts';
    acts.appendChild(go);
    root.appendChild(acts);

    // Multiplayer, only where there is a server to host it. On the plain static
    // build there is no /api, no accounts and no lobby, so the button is not
    // shown at all rather than offered and then failing.
    void multiplayerAvailable().then(ok => {
      if (!ok || !document.body.contains(root)) return;
      const mpBtn = document.createElement('button');
      mpBtn.className = 'go alt';
      mpBtn.textContent = resumableMatchId() ? t('menu.resumeMp') : t('menu.multiplayerBtn');
      mpBtn.onclick = () => { leave(); resolve({ kind: 'multiplayer' }); };
      acts.appendChild(mpBtn);
      // Replit integration: an invitation link goes straight to the room. The
      // lobby reads the token from the address and joins with it (signing in
      // first if need be). Once per page, so backing out of a failed join
      // lands on the title screen instead of bouncing back into the lobby.
      if (!inviteFollowed && new URLSearchParams(location.search).get('invite')) {
        inviteFollowed = true;
        mpBtn.click();
      }
    });

    // Saved games, if there are any. Hidden entirely when there are none --
    // an empty "Saved games" heading on a first run is just noise. The
    // autosaves come after the manual slots, newest first: a closed tab is
    // exactly the moment this list is for.
    const saved = [...listSlots().filter(i => i.save), ...listAutosaves()];
    if (saved.length) {
      const wrap = document.createElement('div');
      wrap.className = 'saves';
      const h4 = document.createElement('h4');
      h4.textContent = t('menu.continue');
      wrap.appendChild(h4);
      for (const info of saved) {
        const row = document.createElement('div');
        row.className = 'slot';
        const who = document.createElement('div');
        who.innerHTML = `<b>${isAutosave(info.slot) ? t('menu.autosave') : `${info.slot}.`}</b>` +
          ` ${info.save!.map.name} — ${playTime(info.save!.elapsed)}` +
          `<div class="when">${savedWhen(info.save!.savedAt)}</div>`;
        const btn = document.createElement('button');
        btn.textContent = t('menu.load');
        btn.onclick = () => {
          setBootIntent({ kind: 'load', slot: info.slot });
          location.reload();
        };
        row.append(who, btn);
        wrap.appendChild(row);
      }
      root.appendChild(wrap);
    }

    const ver = document.createElement('div');
    ver.className = 'ver';
    ver.appendChild(versionButton());
    ver.appendChild(bugReportLink(() => ({ mode: 'Menu' })));
    root.appendChild(ver);

    // Who is signed in. An account is only needed to play against other
    // people, but once there is one it also makes the saves private, so it is
    // worth saying which is in force.
    if (isSignedIn() && currentUser()) {
      const who = document.createElement('div');
      who.className = 'note';
      who.innerHTML = t('menu.signedIn', { name: escapeHtml(currentUser()!) }).replace(escapeHtml(currentUser()!), `<b>${escapeHtml(currentUser()!)}</b>`) + ' ';
      const out = document.createElement('a');
      out.textContent = t('menu.signOut');
      out.style.color = 'var(--gold, #f0c869)';
      out.style.cursor = 'pointer';
      out.onclick = async () => { await logout(); location.reload(); };
      who.appendChild(out);
      root.appendChild(who);
    }

    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = t('menu.hint') + ' ' + t('menu.hint2');
    root.appendChild(note);

    // Credit and help for this import. Links are relative to the base path.
    // Replit integration: in English like the rest of the UI (it was the one
    // Portuguese block on an English screen). The compatibility page itself
    // is still in Portuguese, and the link says so.
    const settings = document.createElement('div');
    settings.style.cssText = 'width:min(420px,92vw);margin:8px auto 0';
    settings.appendChild(languageControl());
    root.appendChild(settings);

    const credit = document.createElement('details');
    credit.className = 'credit';
    credit.innerHTML = `<summary>${t('menu.credits')}</summary>`
      + `<p>${t('menu.creditsBody')}</p>`
      + `<p><a href="compatibilidade.html" hreflang="pt-BR">${t('menu.compat')}</a>`
      + `<a href="LICENSE">${t('menu.license')}</a>`
      + `<a href="source.tar.gz">${t('menu.source')}</a>`
      + `<a href="https://github.com/halvar20000/fiefdom" target="_blank" rel="noopener">${t('menu.original')}</a></p>`;
    root.appendChild(credit);

  });
}
