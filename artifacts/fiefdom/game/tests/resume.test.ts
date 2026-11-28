import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SaveGame } from '../src/game/save';
import {
  clearMatchResume, readMatchResume, rememberMatch, resumableMatchId, saveMatchResume,
} from '../src/net/resume';

function withSessionStorage(run: (store: Map<string, string>) => void): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { sessionStorage: fakeStorage },
  });
  try {
    run(store);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

const save = {
  version: 4, savedAt: 1, elapsed: 10,
  map: { name: 'test map', seed: 1 },
  gold: 10, stock: {}, population: 1, idle: 1, popularity: 0,
  rations: 'normal', taxLevel: 0, trade: {},
  buildings: [], factions: [], felled: [], soldiers: [], animals: [], fires: [],
} as unknown as SaveGame;

test('match ID and local save survive a page restart in the same tab', () => {
  withSessionStorage(() => {
    rememberMatch('match-42', 1);
    assert.equal(saveMatchResume('match-42', 1, save), true);
    assert.equal(resumableMatchId(), 'match-42');
    assert.deepEqual(readMatchResume('match-42', 1), save);
  });
});

test('resume snapshot is not applied to another match or player slot', () => {
  withSessionStorage(() => {
    rememberMatch('match-42', 1);
    saveMatchResume('match-42', 1, save);
    assert.equal(readMatchResume('match-42', 0), null);
    rememberMatch('match-43', 1);
    assert.equal(readMatchResume('match-43', 1), null);
  });
});

test('intentional leave removes the stored room and snapshot', () => {
  withSessionStorage(() => {
    rememberMatch('match-42', 1);
    saveMatchResume('match-42', 1, save);
    clearMatchResume('match-42');
    assert.equal(resumableMatchId(), null);
  });
});
