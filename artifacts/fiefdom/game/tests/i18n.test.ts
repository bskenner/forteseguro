import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { en, pt, tableKeys } from '../src/i18n/index.ts';

test('pt-BR and English dictionaries have the same keys', () => {
  const a = tableKeys('en');
  const b = tableKeys('pt-BR');
  const missingInPt = a.filter(k => !b.includes(k));
  const missingInEn = b.filter(k => !a.includes(k));
  assert.deepEqual(missingInPt, [], `missing in pt: ${missingInPt.join(', ')}`);
  assert.deepEqual(missingInEn, [], `missing in en: ${missingInEn.join(', ')}`);
  assert.ok(a.length > 100, `expected a substantial dictionary, got ${a.length} keys`);
  // Every value should be a non-empty string.
  for (const k of a) {
    assert.equal(typeof en[k], 'string', `en.${k}`);
    assert.ok(en[k].length > 0, `en.${k} empty`);
    assert.equal(typeof pt[k], 'string', `pt.${k}`);
    assert.ok(pt[k].length > 0, `pt.${k} empty`);
  }
});

const FORBIDDEN = [
  'CHOOSE LORDS',
  'HOLD THE LAND',
  'Spoken messages',
  'START WITHOUT WAITING',
  "WHAT'S NEW",
  'Return to title',
  'Esc to resume',
  'OPEN MATCHES',
  'NEW LORD',
  'CONNECTION LOST — RECONNECTING',
  'The enemy lord marches on you',
  'Your lord is dead. The fief is lost.',
  'Build a market to trade',
  'CHOOSE YOUR ENEMIES',
  'Food stores',
  'Hide this panel (T)',
  'MAP EDITOR',
  'Free-for-all',
  'PLACE KEEPS',
  'SIGNED IN AS',
  'Sound on',
  'Gate shut',
  'warming up the graphics',
  'What changed in this version',
  'THEY PLAY',
  'not playing',
  'Unemployed',
  'Food variety',
  'Create a private two-player match',
  'Leave match',
  'Import image',
  'Room to farm',
  'Enemies approach from',
  'Select troops first',
  'Click a lord, then click',
  'Buy one now for',
  // Second sweep: stance bar, end screen, HUD, touch bar, editor audits, seasons, save errors, loader.
  'Holding — tap to attack',
  'Attacking — tap to hold',
  'Greatest lord in the land',
  'Largest settlement',
  'Gold amassed',
  'Buildings standing',
  'Rival lords defeated',
  'Enemy troops destroyed',
  'Men lost',
  'is dead.`',
  'is beaten.`',
  'loading sprites',
  'loading models',
  'downloading sprites',
  'preparing sprite atlas',
  'Turns: press',
  ' ago</text>',
  '>now</text>',
  'laid (each square counts)',
  'You have ${n}',
  'Two keeps are only',
  'Almost no farmland',
  'Almost no flat rock',
  'No iron ore',
  'Very little level ground',
  'has no flat rock to quarry',
  'A fine harvest',
  'Locusts have stripped',
  'The waters teem with fish',
  'from a newer build',
  'from an older build',
  'could not write the save',
  'Your browser is using cached assets',
  'could not download ${url}',
  'Opens a GitHub issue',
  'A map of your own making',
  "'Ordering'",
  "'Build'",
  "'Info'",
];

// Bundled into tests/.build/, so resolve the game root from cwd (the runner
// starts in artifacts/fiefdom/game) with a fallback from this file.
const ROOT = existsSync(join(process.cwd(), 'src'))
  ? join(process.cwd(), 'src')
  : fileURLToPath(new URL('../src', import.meta.url));
const LOBBY = existsSync(join(process.cwd(), 'docker/lobby.mjs'))
  ? join(process.cwd(), 'docker/lobby.mjs')
  : fileURLToPath(new URL('../docker/lobby.mjs', import.meta.url));
const SKIP = new Set(['i18n/en.ts', 'i18n/pt.ts', 'game/changelog.ts']);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.ts') || name.endsWith('.mjs') || name.endsWith('.html')) out.push(p);
  }
  return out;
}

/** Strip // and /* * / comments so the scan does not fail on documentation. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('player-facing English literals are not left hardcoded in UI source', () => {
  const files = walk(ROOT).filter(f => !SKIP.has(relative(ROOT, f)));
  // Also scan the lobby server, which used to emit English system notes.
  files.push(LOBBY);
  const hits: string[] = [];
  for (const f of files) {
    const body = stripComments(readFileSync(f, 'utf8'));
    for (const phrase of FORBIDDEN) {
      if (body.includes(phrase)) hits.push(`${relative(ROOT, f)}: ${phrase}`);
    }
  }
  assert.deepEqual(hits, [], `leftover English UI strings:\n${hits.join('\n')}`);
});


/** Every literal key passed to t()/tr()/tn() in the UI source must exist in both dictionaries. */
test('every literal translation key used in source exists in both languages', () => {
  const files = walk(ROOT).filter(f => f.endsWith('.ts') && !SKIP.has(relative(ROOT, f)));
  const missing: string[] = [];
  const re = /\b(t|tr|tn)\(\s*'([a-zA-Z][\w.]*)'/g;
  for (const f of files) {
    const body = stripComments(readFileSync(f, 'utf8'));
    for (const m of body.matchAll(re)) {
      if (m[2].endsWith('.')) continue;   // a prefix completed at run time
      const keys = m[1] === 'tn' ? [`${m[2]}.one`, `${m[2]}.other`] : [m[2]];
      for (const k of keys) {
        if (!(k in en) || !(k in pt)) missing.push(`${relative(ROOT, f)}: ${k}`);
      }
    }
  }
  assert.deepEqual(missing, [], `keys missing from a dictionary:\n${missing.join('\n')}`);
});

test('seasons, lord colours and touch buttons have both translations', () => {
  const need = [
    'harvest', 'fruit', 'milk', 'game', 'shoal', 'seam', 'vein',
    'blight', 'locusts', 'murrain', 'fled', 'lowwater',
  ].flatMap(k => [`fortune.${k}.text`, `fortune.${k}.over`]);
  for (const c of ['Red', 'Blue', 'Violet', 'Green', 'White', 'Black', 'Teal']) need.push(`lord.colour.${c}`);
  for (const b of ['map', 'info', 'move', 'build', 'ordering']) need.push(`touch.${b}`);
  const missing = need.filter(k => !(k in en) || !(k in pt));
  assert.deepEqual(missing, []);
});
