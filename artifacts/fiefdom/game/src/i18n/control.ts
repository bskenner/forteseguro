import { bindI18n, getLocale, setLocale, t, type Locale } from './locale';

const CSS = `
.lang-ctl { margin: 14px 0 4px; }
.lang-ctl .lang-lab {
  font-size: 10px; letter-spacing: 2px; text-transform: uppercase;
  opacity: .55; margin-bottom: 7px;
}
.lang-ctl .lang-row { display: flex; gap: 8px; }
.lang-ctl .lang-row button {
  flex: 1; padding: 8px 10px; font: inherit; font-size: 12px; cursor: pointer;
  color: #ecdfc2; background: rgba(60,48,28,.7);
  border: 1px solid rgba(196,162,96,.3); border-radius: 4px;
}
.lang-ctl .lang-row button:hover {
  background: rgba(84,66,36,.9); border-color: rgba(240,200,105,.6);
}
.lang-ctl .lang-row button.on {
  background: #f0c869; color: #10100e; font-weight: 600; border-color: #f0c869;
}
`;

let styleInjected = false;
function inject(): void {
  if (styleInjected || typeof document === 'undefined') return;
  if (document.getElementById('lang-ctl-style')) { styleInjected = true; return; }
  const style = document.createElement('style');
  style.id = 'lang-ctl-style';
  style.textContent = CSS;
  document.head.appendChild(style);
  styleInjected = true;
}

/** Português / English toggle, used on the title screen and in the pause menu. */
export function languageControl(): HTMLElement {
  inject();
  const wrap = document.createElement('div');
  wrap.className = 'lang-ctl';
  bindI18n(wrap, () => {
    wrap.textContent = '';
    const lab = document.createElement('div');
    lab.className = 'lang-lab';
    lab.textContent = t('settings.language');
    const row = document.createElement('div');
    row.className = 'lang-row';
    const current = getLocale();
    for (const loc of ['pt-BR', 'en'] as Locale[]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = loc === 'pt-BR' ? t('settings.portuguese') : t('settings.english');
      if (current === loc) b.className = 'on';
      b.onclick = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        setLocale(loc);
      };
      row.append(b);
    }
    wrap.append(lab, row);
  });
  return wrap;
}
