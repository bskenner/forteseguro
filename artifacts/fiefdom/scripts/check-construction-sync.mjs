// Real-browser multiplayer regression check for construction and combat snapshots.
// Creates two disposable accounts, joins a private room through its invite URL,
// builds and demolishes through the game's actual gameplay paths, and removes
// test data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import pg from 'pg';
import { CDP, getJSON } from '../game/tools/e2e/cdp.mjs';

const { Pool } = pg;
const baseUrl = (process.env.FIEFDOM_CHECK_URL || 'http://localhost:80/fiefdom')
  .replace(/\/+$/, '');
const pageUrl = `${baseUrl}/`;
const chromiumPath = process.env.CHROMIUM_PATH || 'chromium';
const suffix = randomBytes(5).toString('hex');
const identities = [
  { username: `synca${suffix}`, email: `synca${suffix}@example.invalid` },
  { username: `syncb${suffix}`, email: `syncb${suffix}@example.invalid` },
];
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const pages = [];
const browsers = [];
let primaryError = null;
const pageBySession = new Map();

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));

async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolvePort(port));
    });
  });
}

async function waitUntil(predicate, timeoutMs, description) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await predicate();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`);
}

async function register(identity) {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...identity,
      password: randomBytes(24).toString('base64url'),
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 200, `registration for ${identity.username}`);
  assert.ok(body.account?.id, 'registration returned a temporary account');
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'registration returned a session cookie');
  const pair = setCookie.split(';', 1)[0];
  const equalAt = pair.indexOf('=');
  assert.ok(equalAt > 0, 'session cookie has a name and value');
  return {
    cookie: {
      name: pair.slice(0, equalAt),
      value: pair.slice(equalAt + 1),
      secure: /;\s*secure(?:;|$)/i.test(setCookie),
    },
  };
}

async function startBrowser() {
  const profileDir = await mkdtemp(join(tmpdir(), 'fiefdom-construction-sync-'));
  const port = await freePort();
  const process = spawn(chromiumPath, [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-extensions',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    'about:blank',
  ], { stdio: 'ignore' });
  const session = { process, cdp: new CDP(), profileDir };
  browsers.push(session);
  process.once('error', error => { process.spawnError = error; });

  const version = await waitUntil(async () => {
    if (process.spawnError) throw process.spawnError;
    if (process.exitCode !== null) {
      throw new Error(`Chromium exited with code ${process.exitCode}.`);
    }
    return await getJSON(`http://127.0.0.1:${port}/json/version`);
  }, 20_000, 'Chromium DevTools');
  await session.cdp.connect(version.webSocketDebuggerUrl);
  return session;
}

async function newPage(account, browserSession) {
  const { cdp } = browserSession;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const page = {
    cdp,
    targetId,
    sessionId,
    errors: [],
    evaluate: async expression => {
      const result = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      }, sessionId);
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description
          ?? 'Browser expression failed.');
      }
      return result.result.value;
    },
  };
  pages.push(page);
  pageBySession.set(sessionId, page);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1400, height: 900, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = new Proxy(NativeWebSocket, {
        construct(target, args, newTarget) {
          const socket = Reflect.construct(target, args, newTarget);
          (window.__fiefdomTestSockets ||= []).push(socket);
          return socket;
        },
      });
    })();`,
  }, sessionId);
  const cookieResult = await cdp.send('Network.setCookie', {
    ...account.cookie,
    url: pageUrl,
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
  }, sessionId);
  assert.equal(cookieResult.success, true, 'browser accepted the temporary account cookie');
  cdp.onEvent = event => {
    if (event.method !== 'Runtime.exceptionThrown') return;
    const owner = pageBySession.get(event.sessionId);
    const detail = event.params.exceptionDetails;
    owner?.errors.push(detail.exception?.description ?? detail.text ?? 'Unknown exception');
  };
  return page;
}

async function navigate(page, url) {
  await page.cdp.send('Page.navigate', { url }, page.sessionId);
}

async function waitFor(page, expression, timeoutMs, description) {
  return waitUntil(async () => page.evaluate(expression), timeoutMs, description);
}

async function openLobby(page) {
  await waitFor(
    page,
    `!![...document.querySelectorAll('#menu button')]
      .find(button => /MULTIPLAYER/.test(button.textContent || ''))`,
    120_000,
    'the multiplayer option',
  );
  await page.evaluate(`[...document.querySelectorAll('#menu button')]
    .find(button => /MULTIPLAYER/.test(button.textContent || '')).click()`);
  await waitFor(page,
    `!!document.querySelector('#lb-create, #lb-ready, #lb-start')`,
    20_000, 'the match lobby or invite-joined room');
}

async function clickButton(page, selector, timeoutMs, description) {
  await waitFor(page, `!!document.querySelector(${JSON.stringify(selector)})`,
    timeoutMs, description);
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}

async function buildStockpile(page) {
  return page.evaluate(`(() => {
    const game = window.__game;
    if (!game || !game.match()?.connected) throw new Error('The match is not connected.');
    const spot = game.findSpot('stockpile');
    if (!spot) throw new Error('No legal stockpile site was found.');
    const result = game.build('stockpile', spot.x, spot.z);
    if (result !== 'stockpile') throw new Error('Construction was refused: ' + result);
    const building = game.state.buildings.find(building =>
      building.name === 'stockpile' && building.x === spot.x && building.z === spot.z);
    if (!building) throw new Error('The stockpile did not enter the local game state.');
    return { id: building.id, name: building.name, x: building.x, z: building.z };
  })()`);
}

async function buildWall(page) {
  return page.evaluate(`(() => {
    const game = window.__game;
    if (!game || !game.match()?.connected) throw new Error('The match is not connected.');
    const spot = game.findSpot('wall');
    if (!spot) throw new Error('No legal wall site was found.');
    const result = game.build('wall', spot.x, spot.z);
    if (result !== 'wall') throw new Error('Wall construction was refused: ' + result);
    const wall = game.state.buildings.find(building =>
      building.name === 'wall' && building.x === spot.x && building.z === spot.z);
    if (!wall) throw new Error('The wall did not enter the local game state.');
    return { id: wall.id, name: wall.name, x: wall.x, z: wall.z };
  })()`);
}

async function buildWorkerBuilding(page) {
  return page.evaluate(`(() => {
    const game = window.__game;
    if (!game || !game.match()?.connected) throw new Error('The match is not connected.');
    const idleBefore = game.state.idle;
    if (idleBefore < 1) throw new Error('The player has no idle worker for the staffing check.');

    // Hold the available worker back until the opposing client has received
    // the new building. Construction still uses the normal buildRun path.
    game.state.idle = 0;
    try {
      const spot = game.findSpot('woodcutter');
      if (!spot) throw new Error('No legal woodcutter site was found.');
      const result = game.build('woodcutter', spot.x, spot.z);
      if (result !== 'woodcutter') {
        throw new Error('Woodcutter construction was refused: ' + result);
      }
      const building = game.state.buildings.find(building =>
        building.name === 'woodcutter' && building.x === spot.x && building.z === spot.z);
      if (!building) throw new Error('The woodcutter did not enter the local game state.');
      if (building.staff !== 0) {
        throw new Error('The test woodcutter was staffed before its initial snapshot.');
      }
      return {
        id: building.id, name: building.name, x: building.x, z: building.z,
        idleBefore,
      };
    } catch (error) {
      game.state.idle = idleBefore;
      throw error;
    }
  })()`);
}

async function releaseIdleWorkers(page, building) {
  await page.evaluate(`window.__game.state.idle = ${building.idleBefore}`);
}

async function waitForRemoteBuildingStaff(page, expected, staff, description) {
  const serialized = JSON.stringify(expected);
  await waitFor(page, `(() => {
    const expected = ${serialized};
    const remote = window.__game?.factions.find(faction => faction.net);
    const building = remote?.buildings.find(building =>
      building.id === expected.id
      && building.name === expected.name
      && building.x === expected.x
      && building.z === expected.z);
    return building?.staff === ${staff};
  })()`, 20_000, description);
}

async function advanceStaffingUntil(owner, observer, expected, description) {
  let latest;
  for (let second = 0; second < 30; second++) {
    // Staffing is assigned by the normal simulation's periodic worker sync.
    // Advance both worlds in short chunks while their real-time network loops
    // continue relaying castle snapshots.
    await Promise.all([
      owner.evaluate('window.__game.stepSim(1)'),
      observer.evaluate('window.__game.stepSim(1)'),
    ]);
    await sleep(80);
    latest = await Promise.all([
      owner.evaluate(`window.__game.state.buildings.find(building =>
        building.id === ${expected.id})?.staff ?? null`),
      observer.evaluate(`(() => {
        const remote = window.__game?.factions.find(faction => faction.net);
        return remote?.buildings.find(building =>
          building.id === ${expected.id})?.staff ?? null;
      })()`),
    ]);
    if (latest[0] === 1 && latest[1] === 1) return;
  }
  throw new Error(`Timed out waiting for ${description}; owner and observer staff ${JSON.stringify(latest)}`);
}

async function waitForRemoteStockpile(page, expected, description) {
  const serialized = JSON.stringify(expected);
  try {
    await waitFor(page, `(() => {
    const expected = ${serialized};
    const game = window.__game;
    const remote = game?.factions.find(faction => faction.net);
    return !!remote?.buildings.some(building =>
      building.id === expected.id
      && building.name === expected.name
      && building.x === expected.x
      && building.z === expected.z);
    })()`, 20_000, description);
  } catch (error) {
    const state = await page.evaluate(`(() => {
      const game = window.__game;
      return {
        match: game?.match(),
        factions: game?.factions.map(faction => ({
          id: faction.id, gside: faction.gside, net: faction.net,
          buildings: faction.buildings.map(building => ({
            id: building.id, name: building.name, x: building.x, z: building.z,
          })),
        })),
      };
    })()`).catch(() => null);
    throw new Error(`${error.message}; expected ${JSON.stringify(expected)}, state ${JSON.stringify(state)}`);
  }
}

async function waitForRemoteWall(page, expected) {
  const serialized = JSON.stringify(expected);
  await waitFor(page, `(() => {
    const expected = ${serialized};
    const game = window.__game;
    const remote = game?.factions.find(faction => faction.net);
    return !!remote?.buildings.some(building =>
      building.id === expected.id
      && building.name === expected.name
      && building.x === expected.x
      && building.z === expected.z)
      && game.paths.isBlocked(expected.x, expected.z);
  })()`, 20_000, 'the guest seeing the host wall block its tile');
}

async function demolishBuilding(page, expected, name) {
  await waitFor(page, `!!document.querySelector('#buildbar button.demolish')`,
    10_000, 'the demolition tool');
  await page.evaluate(`(() => {
    if (window.__game?.hud.demolishing) return;
    document.querySelector('#buildbar button.demolish').click();
  })()`);
  await waitFor(page, 'window.__game?.hud.demolishing === true',
    5_000, 'the demolition tool being armed');
  const point = await page.evaluate(`(() => {
    const game = window.__game;
    const building = game?.state.buildings.find(building =>
      building.id === ${expected.id});
    const canvas = document.querySelector('#app canvas');
    if (!building || !canvas) throw new Error('The host ${name} or game canvas is missing.');
    const [x, y] = game.iso.worldToScreen(
      building.x + 0.5,
      game.terrain.heightAt(building.x + 0.5, building.z + 0.5),
      building.z + 0.5,
    );
    const rect = canvas.getBoundingClientRect();
    return { x: rect.left + x, y: rect.top + y };
  })()`);
  await page.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: point.x, y: point.y,
  }, page.sessionId);
  await page.cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1,
  }, page.sessionId);
  await page.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1,
  }, page.sessionId);
  await waitFor(page, `!window.__game?.state.buildings.some(building =>
    building.id === ${expected.id})`, 10_000, 'the host demolishing its ${name}');
}

async function waitForRemoteStockpileRemoval(page, expected) {
  try {
    await waitFor(page, `(() => {
      const game = window.__game;
      const remote = game?.factions.find(faction => faction.net);
      return !!remote
        && !remote.buildings.some(building => building.id === ${expected.id})
        && game.occupiedAt(${expected.x}, ${expected.z}) === 0;
    })()`, 20_000, 'the guest removing the demolished stockpile and freeing its tile');
  } catch (error) {
    const state = await page.evaluate(`(() => {
      const game = window.__game;
      const remote = game?.factions.find(faction => faction.net);
      return {
        buildings: remote?.buildings.map(building => ({
          id: building.id, name: building.name, x: building.x, z: building.z,
        })),
        occupied: game?.occupiedAt(${expected.x}, ${expected.z}),
      };
    })()`).catch(() => null);
    throw new Error(`${error.message}; demolished stockpile ${JSON.stringify(expected)}, state ${JSON.stringify(state)}`);
  }
}

async function waitForRemoteWallRemoval(page, expected) {
  try {
    await waitFor(page, `(() => {
      const expected = ${JSON.stringify(expected)};
      const game = window.__game;
      const remote = game?.factions.find(faction => faction.net);
      if (!remote || remote.buildings.some(building => building.id === expected.id)
          || game.occupiedAt(expected.x, expected.z) !== 0
          || game.paths.isBlocked(expected.x, expected.z)) return false;

      // A path from an open neighboring tile must now end on the demolished
      // wall's former tile, not merely find a way around it.
      return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => {
        const sx = expected.x + dx, sz = expected.z + dz;
        if (game.paths.isBlocked(sx, sz)) return false;
        const route = game.paths.find(sx, sz, expected.x, expected.z);
        const last = route?.[route.length - 1];
        return !!last && Math.floor(last.x) === expected.x
          && Math.floor(last.z) === expected.z;
      });
    })()`, 20_000, 'the guest removing the demolished wall and pathing through its tile');
  } catch (error) {
    const state = await page.evaluate(`(() => {
      const game = window.__game;
      const remote = game?.factions.find(faction => faction.net);
      return {
        buildings: remote?.buildings.map(building => ({
          id: building.id, name: building.name, x: building.x, z: building.z,
        })),
        occupied: game?.occupiedAt(${expected.x}, ${expected.z}),
        blocked: game?.paths.isBlocked(${expected.x}, ${expected.z}),
      };
    })()`).catch(() => null);
    throw new Error(`${error.message}; demolished wall ${JSON.stringify(expected)}, state ${JSON.stringify(state)}`);
  }
}

async function recruitSiegeCatapult(page, expected) {
  return page.evaluate(`(() => {
    const game = window.__game;
    const remote = game?.factions.find(faction => faction.net);
    const target = remote?.buildings.find(building => building.id === ${expected.id});
    if (!game || !game.match()?.connected || !target) {
      throw new Error('The guest has not received the host siege target.');
    }

    const footprints = {
      keep: [3, 3], hovel: [2, 2], woodcutter: [2, 2],
      stockpile: [1, 1], granary: [1, 1], wall: [1, 1],
    };
    const distanceTo = (building, x, z) => {
      const [w, d] = footprints[building.name] ?? [1, 1];
      const cx = Math.max(building.x, Math.min(x, building.x + w));
      const cz = Math.max(building.z, Math.min(z, building.z + d));
      return Math.hypot(x - cx, z - cz);
    };
    const candidates = [];
    for (let radius = 1; radius <= 8; radius++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const x = target.x + dx + 0.5;
          const z = target.z + dz + 0.5;
          if (game.paths.isBlocked(Math.floor(x), Math.floor(z))) continue;
          const distances = remote.buildings.map(building => ({
            id: building.id,
            distance: distanceTo(building, x, z),
          })).sort((a, b) => a.distance - b.distance);
          if (distances[0]?.id !== target.id || distances[0].distance > 7.25) continue;
          candidates.push({ x, z, distance: distances[0].distance });
        }
      }
      if (candidates.length) break;
    }
    const point = candidates.sort((a, b) => a.distance - b.distance)[0];
    if (!point) {
      throw new Error('No clear catapult position can target the host wall without another building taking the hit.');
    }
    const engine = game.army.recruit('catapult', point.x, point.z, 0);
    if (!engine || engine.type !== 'catapult') {
      throw new Error('The game refused the test catapult.');
    }
    return { id: engine.id, x: engine.x, z: engine.z, targetId: target.id };
  })()`);
}

async function advanceSiegeUntilDestroyed(owner, guest, expected, engine) {
  let damaged = false;
  let latest;
  for (let second = 0; second < 120; second++) {
    await Promise.all([
      owner.evaluate('window.__game.stepSim(1)'),
      guest.evaluate('window.__game.stepSim(1)'),
    ]);
    await sleep(80);
    latest = await Promise.all([
      owner.evaluate(`(() => {
        const building = window.__game?.state.buildings.find(building =>
          building.id === ${expected.id});
        return building ? { present: true, hp: building.hp } : { present: false };
      })()`),
      guest.evaluate(`(() => {
        const engine = window.__game?.army.soldiers.find(unit =>
          !unit.net && unit.side === 0 && unit.id === ${engine.id});
        return engine ? { present: true, hp: engine.hp } : { present: false };
      })()`),
    ]);
    if (latest[0].present && latest[0].hp < expected.hp) damaged = true;
    if (!latest[0].present) {
      assert.equal(damaged, true, 'the owner observed siege damage before the wall fell');
      assert.equal(latest[1].present, true, 'the attacking catapult survived the siege');
      return;
    }
  }
  throw new Error(`Timed out waiting for the siege to destroy the host wall; state ${JSON.stringify(latest)}`);
}

async function removeSiegeCatapult(page, engine) {
  return page.evaluate(`(() => {
    const soldiers = window.__game?.army.soldiers;
    if (!soldiers) throw new Error('The guest army is unavailable for siege fixture cleanup.');
    const index = soldiers.findIndex(unit =>
      !unit.net && unit.side === 0 && unit.id === ${engine.id});
    if (index >= 0) soldiers.splice(index, 1);
    return !soldiers.some(unit =>
      !unit.net && unit.side === 0 && unit.id === ${engine.id});
  })()`);
}

async function recruitAndMoveArcher(page) {
  return page.evaluate(`(() => {
    const game = window.__game;
    if (!game || !game.match()?.connected) throw new Error('The match is not connected.');
    const keep = game.state.buildings.find(building => building.name === 'keep');
    if (!keep) throw new Error('The player keep is missing.');

    // A fresh match has no stocked, staffed barracks, so create a disposable
    // troop through the game's Army API. Its movement uses the same
    // selection/orderMove path as a player command.
    let route = null;
    let start = null;
    let target = null;
    for (let radius = 4; radius <= 18 && !route; radius++) {
      for (let dz = -radius; dz <= radius && !route; dz++) {
        for (let dx = -radius; dx <= radius && !route; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const sx = keep.x + 1 + dx;
          const sz = keep.z + 1 + dz;
          if (game.paths.isBlocked(sx, sz)) continue;
          for (const [mx, mz] of [[4, 0], [0, 4], [-4, 0], [0, -4],
                                  [3, 3], [-3, 3], [3, -3], [-3, -3]]) {
            const tx = sx + mx;
            const tz = sz + mz;
            if (game.paths.isBlocked(tx, tz)) continue;
            const candidate = game.paths.find(sx, sz, tx, tz);
            if (!candidate) continue;
            start = { x: sx + 0.5, z: sz + 0.5 };
            target = { x: tx + 0.5, z: tz + 0.5 };
            route = candidate;
            break;
          }
        }
      }
    }
    if (!route || !start || !target) {
      throw new Error('Could not find a clear, reachable troop movement route.');
    }

    const troop = game.army.recruit('archer', start.x, start.z, 0);
    if (!troop) throw new Error('The game refused the test archer.');
    troop.selected = true;
    const moved = game.army.orderMove(target.x, target.z);
    if (moved !== 1) throw new Error('The archer did not accept the move order.');
    return { id: troop.id, start, target, hp: troop.hp };
  })()`);
}

async function rangedTargetPoint(page, attacker) {
  return page.evaluate(`(() => {
    const game = window.__game;
    const offsets = [[4.5, 0], [0, 4.5], [-4.5, 0], [0, -4.5],
                     [3.2, 3.2], [-3.2, 3.2], [3.2, -3.2], [-3.2, -3.2]];
    const target = offsets
      .map(([dx, dz]) => ({ x: ${attacker.x} + dx, z: ${attacker.z} + dz }))
      .find(point => !game.paths.isBlocked(Math.floor(point.x), Math.floor(point.z))
        && !game.army.soldiers.some(unit => unit.hp > 0
          && Math.hypot(unit.x - point.x, unit.z - point.z) < 1));
    if (!target) throw new Error('No clear ranged target position was found.');
    const distance = Math.hypot(target.x - ${attacker.x}, target.z - ${attacker.z});
    if (distance <= 1.5 || distance > 6.5) {
      throw new Error('The target position is not within ranged-only reach: ' + distance);
    }
    return { ...target, distance };
  })()`);
}

async function combatFormation(page, attacker, target) {
  return page.evaluate(`(() => {
    const game = window.__game;
    const choosePair = (center, ignoredId) => {
      const candidates = [];
      for (const radius of [1, 1.2, 1.4, 1.6]) {
        for (let step = 0; step < 16; step++) {
          const angle = step * Math.PI / 8;
          const point = {
            x: center.x + Math.cos(angle) * radius,
            z: center.z + Math.sin(angle) * radius,
          };
          if (game.paths.isBlocked(Math.floor(point.x), Math.floor(point.z))
              || Math.hypot(point.x - center.x, point.z - center.z) < 0.85
              || game.army.soldiers.some(unit => unit.hp > 0
                && unit.id !== ignoredId
                && Math.hypot(unit.x - point.x, unit.z - point.z) < 0.85)) continue;
          candidates.push(point);
        }
      }
      for (let first = 0; first < candidates.length; first++) {
        for (let second = first + 1; second < candidates.length; second++) {
          if (Math.hypot(candidates[first].x - candidates[second].x,
                         candidates[first].z - candidates[second].z) >= 0.95) {
            return [center, candidates[first], candidates[second]];
          }
        }
      }
      return null;
    };
    const host = choosePair({ x: ${attacker.x}, z: ${attacker.z} }, ${attacker.id});
    const guest = choosePair({ x: ${target.x}, z: ${target.z} }, null);
    if (!host || !guest) throw new Error('Could not find clear troop positions near both combat fronts.');
    const distances = host.flatMap(a => guest.map(b => Math.hypot(a.x - b.x, a.z - b.z)));
    if (!distances.every(distance => distance <= 6.5 && distance > 1.5)) {
      throw new Error('Combat formation positions were outside ranged reach: ' + JSON.stringify(distances));
    }
    return { host, guest, distances };
  })()`);
}

async function recruitCombatSquad(page, positions, existingArcher = null) {
  return page.evaluate(`(() => {
    const game = window.__game;
    if (!game || !game.match()?.connected) throw new Error('The match is not connected.');
    const squad = [];
    ${existingArcher === null ? '' : `
      const existing = game.army.soldiers.find(unit =>
        !unit.net && unit.side === 0 && unit.id === ${existingArcher.id});
      if (!existing) throw new Error('The moved host archer disappeared.');
      existing.hold = true;
      existing.moving = false;
      existing.path = [];
      existing.flow = null;
      existing.ordered = false;
      squad.push({ id: existing.id, type: existing.type, hp: existing.hp });
    `}
    for (const point of ${JSON.stringify(positions)}) {
      const troop = game.army.recruit('archer', point.x, point.z, 0);
      if (!troop) throw new Error('The game refused a test archer.');
      troop.hold = true;
      squad.push({ id: troop.id, type: troop.type, hp: troop.hp });
    }
    if (squad.length !== 3) throw new Error('The test squad must contain three archers.');
    return squad;
  })()`);
}

async function readCombatRoster(page, role, hostSquad, guestSquad) {
  return page.evaluate(`(() => {
    const units = window.__game?.army.soldiers ?? [];
    const role = ${JSON.stringify(role)};
    const squads = {
      host: ${JSON.stringify(hostSquad)},
      guest: ${JSON.stringify(guestSquad)},
    };
    return Object.entries(squads).flatMap(([owner, squad]) =>
      squad.map(expected => {
        const local = owner === role;
        const unit = units.find(candidate => local
          ? !candidate.net && candidate.side === 0 && candidate.id === expected.id
          : candidate.net && candidate.side === 1 && candidate.netId === expected.id);
        return {
          owner,
          id: expected.id,
          side: local ? 0 : 1,
          present: !!unit,
          hp: unit?.hp ?? 0,
          defeated: !unit || unit.hp <= 0,
          type: unit?.type ?? expected.type,
        };
      }));
  })()`);
}

async function advanceCombatUntil(host, guest, hostSquad, guestSquad, done, description) {
  let latest;
  for (let second = 0; second < 120; second++) {
    // Headless Chromium advances the real-time RAF simulation slowly under
    // load. Short calls use the game's own fixed-step test hook while yielding
    // between them so network frames and snapshots continue to flow.
    await Promise.all([
      host.evaluate('window.__game.stepSim(1)'),
      guest.evaluate('window.__game.stepSim(1)'),
    ]);
    await sleep(80);
    const [hostState, guestState] = await Promise.all([
      readCombatRoster(host, 'host', hostSquad, guestSquad),
      readCombatRoster(guest, 'guest', hostSquad, guestSquad),
    ]);
    latest = { host: hostState, guest: guestState };
    if (done(latest)) return latest;
  }
  throw new Error(`Timed out waiting for ${description}; combat state ${JSON.stringify(latest)}`);
}

function assertCombatRostersAgree(state, description) {
  const indexByKey = roster => new Map(roster.map(unit => [`${unit.owner}:${unit.id}`, unit]));
  const host = indexByKey(state.host);
  const guest = indexByKey(state.guest);
  assert.deepEqual([...host.keys()].sort(), [...guest.keys()].sort(), `${description}: troop owners and IDs`);
  for (const [key, hostUnit] of host) {
    const guestUnit = guest.get(key);
    assert.equal(hostUnit.owner, guestUnit.owner, `${description}: ${key} owner`);
    assert.equal(hostUnit.side, hostUnit.owner === 'host' ? 0 : 1,
      `${description}: ${key} host-view side`);
    assert.equal(guestUnit.side, guestUnit.owner === 'guest' ? 0 : 1,
      `${description}: ${key} guest-view side`);
    assert.equal(hostUnit.type, 'archer', `${description}: ${key} host troop type`);
    assert.equal(guestUnit.type, 'archer', `${description}: ${key} guest troop type`);
    assert.equal(hostUnit.hp, guestUnit.hp, `${description}: ${key} health`);
    assert.equal(hostUnit.defeated, guestUnit.defeated, `${description}: ${key} defeat state`);
  }
}

async function cleanupAccounts() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id
         FROM fiefdom_accounts
        WHERE username = ANY($1::text[]) OR email = ANY($2::text[])`,
      [
        identities.map(identity => identity.username),
        identities.map(identity => identity.email),
      ],
    );
    const ids = rows.map(row => row.id);
    if (ids.length) {
      await client.query(
        "DELETE FROM fiefdom_saves WHERE owner_type = 'account' AND owner_id = ANY($1::text[])",
        [ids],
      );
      await client.query('DELETE FROM fiefdom_accounts WHERE id = ANY($1::text[])', [ids]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function stopBrowser() {
  for (const session of browsers) {
    if (session.cdp.sock && !session.cdp.sock.destroyed) session.cdp.sock.destroy();
    if (session.process.exitCode !== null) continue;
    session.process.kill('SIGTERM');
    await Promise.race([
      new Promise(resolveExit => session.process.once('exit', resolveExit)),
      sleep(3_000).then(() => {
        if (session.process.exitCode === null) session.process.kill('SIGKILL');
      }),
    ]);
  }
}

async function cleanupRoom() {
  for (const page of pages) {
    try {
      await page.evaluate(`(window.__fiefdomTestSockets || []).forEach(socket => {
        if (socket.readyState === WebSocket.OPEN && /\\/ws(?:\\?|$)/.test(socket.url)) {
          try { socket.send(JSON.stringify({ t: 'leave' })); } catch {}
        }
      })`);
    } catch { /* Browser may already have closed during a failed check. */ }
  }
}

try {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required for account cleanup');
  await pool.query('SELECT 1');
  const [hostBrowser, guestBrowser] = await Promise.all([startBrowser(), startBrowser()]);

  const accounts = await Promise.all(identities.map(register));
  const [host, guest] = await Promise.all([
    newPage(accounts[0], hostBrowser),
    newPage(accounts[1], guestBrowser),
  ]);

  await Promise.all([navigate(host, pageUrl), navigate(guest, pageUrl)]);
  await Promise.all([openLobby(host), openLobby(guest)]);

  await host.evaluate(`(() => {
    const toggle = document.querySelector('#lb-private');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await clickButton(host, '#lb-create', 10_000, 'the private room button');
  await waitFor(host, `!!document.querySelector('#lb-invite-link')`,
    10_000, 'the private invitation URL');
  const inviteUrl = await host.evaluate(
    `document.querySelector('#lb-invite-link').value`,
  );
  assert.ok(new URL(inviteUrl).searchParams.get('invite'), 'room provided an invitation link');

  // Reopen the guest's own isolated browser session using the exact invite URL.
  await navigate(guest, inviteUrl);
  await waitFor(guest, `!!document.querySelector('#menu')`, 120_000, 'the guest title screen');
  await openLobby(guest);
  await waitFor(guest, `!!document.querySelector('#lb-ready')`,
    20_000, 'the guest joining the private room');
  await clickButton(guest, '#lb-ready', 10_000, 'the guest readiness button');
  await waitFor(host, `(() => {
    const start = document.querySelector('#lb-start');
    return !!start && !start.disabled;
  })()`, 20_000, 'both players being ready');

  await clickButton(host, '#lb-start', 10_000, 'the host start button');
  await clickButton(host, '#lords .go', 30_000, 'the keep placement start button');
  await Promise.all([
    waitFor(host, `!!window.__game?.match()?.connected`, 120_000, 'the host game'),
    waitFor(guest, `!!window.__game?.match()?.connected`, 120_000, 'the guest game'),
  ]);
  assert.equal(await host.evaluate('window.__game.match().you'), 0, 'host has slot zero');
  assert.equal(await guest.evaluate('window.__game.match().you'), 1, 'guest has slot one');

  const hostBuilding = await buildStockpile(host);
  await waitForRemoteStockpile(
    guest, hostBuilding, 'the guest receiving the host construction snapshot',
  );
  assert.equal(
    await guest.evaluate(`window.__game.occupiedAt(${hostBuilding.x}, ${hostBuilding.z})`),
    1,
    'the guest marked the host stockpile tile as occupied',
  );
  console.log('PASS: guest observed the host stockpile in the live match state');

  await demolishBuilding(host, hostBuilding, 'stockpile');
  await waitForRemoteStockpileRemoval(guest, hostBuilding);
  console.log('PASS: guest removed the demolished stockpile and freed its tile');

  const hostWall = await buildWall(host);
  await waitForRemoteWall(guest, hostWall);
  assert.equal(
    await guest.evaluate(`window.__game.paths.isBlocked(${hostWall.x}, ${hostWall.z})`),
    true,
    'the guest blocks movement through the host wall tile',
  );
  console.log('PASS: guest observed the host wall blocking its tile');

  await demolishBuilding(host, hostWall, 'wall');
  await waitForRemoteWallRemoval(guest, hostWall);
  console.log('PASS: guest removed the demolished wall and can path through its former tile');

  const siegeWall = await buildWall(host);
  await waitForRemoteWall(guest, siegeWall);
  siegeWall.hp = await host.evaluate(`window.__game.state.buildings.find(building =>
    building.id === ${siegeWall.id})?.hp ?? null`);
  assert.ok(siegeWall.hp > 0, 'the siege target is a real, healthy host wall');
  const catapult = await recruitSiegeCatapult(guest, siegeWall);
  await advanceSiegeUntilDestroyed(host, guest, siegeWall, catapult);
  assert.equal(
    await host.evaluate(`window.__game.state.buildings.some(building =>
      building.id === ${siegeWall.id})`),
    false,
    'the owner removed the siege-destroyed wall from its building list',
  );
  await waitForRemoteWallRemoval(guest, siegeWall);
  assert.equal(
    await removeSiegeCatapult(guest, catapult),
    true,
    'the siege test removed its catapult before later combat checks',
  );
  console.log('PASS: a guest catapult destroyed the host wall; the guest removed it and freed its tile after the host snapshot');

  const guestBuilding = await buildStockpile(guest);
  await waitForRemoteStockpile(
    host, guestBuilding, 'the host receiving the guest construction snapshot',
  );
  console.log('PASS: host observed the guest stockpile in the live match state');

  const hostWoodcutter = await buildWorkerBuilding(host);
  await waitForRemoteBuildingStaff(
    guest, hostWoodcutter, 0, 'the guest receiving the host woodcutter before staffing',
  );
  console.log('PASS: guest observed the host woodcutter initially unstaffed');
  await releaseIdleWorkers(host, hostWoodcutter);
  await advanceStaffingUntil(
    host, guest, hostWoodcutter, 'the host woodcutter staffing change',
  );
  console.log('PASS: host simulation staffed its woodcutter and the guest observed it');

  const guestWoodcutter = await buildWorkerBuilding(guest);
  await waitForRemoteBuildingStaff(
    host, guestWoodcutter, 0, 'the host receiving the guest woodcutter before staffing',
  );
  console.log('PASS: host observed the guest woodcutter initially unstaffed');
  await releaseIdleWorkers(guest, guestWoodcutter);
  await advanceStaffingUntil(
    guest, host, guestWoodcutter, 'the guest woodcutter staffing change',
  );
  console.log('PASS: guest simulation staffed its woodcutter and the host observed it');

  const hostStateBeforeRefresh = await host.evaluate(`(() => {
    const state = window.__game?.state;
    const building = state?.buildings.find(item =>
      item.name === ${JSON.stringify(hostWoodcutter.name)}
      && item.x === ${hostWoodcutter.x} && item.z === ${hostWoodcutter.z});
    if (!state || !building) throw new Error('The host recovery fixture is missing.');
    return { staff: building.staff, gold: state.gold, population: state.population };
  })()`);
  assert.ok(hostStateBeforeRefresh.staff > 0, 'the host recovery fixture is staffed');

  // A refresh creates a new JS runtime, not just a new socket. The saved local
  // snapshot and session-scoped room ID must bring the same player back.
  await navigate(host, pageUrl);
  await waitFor(host, `!![...document.querySelectorAll('#menu button')]
    .find(button => /MULTIPLAYER/.test(button.textContent || ''))`,
  120_000, 'the refreshed host title screen');
  await host.evaluate(`[...document.querySelectorAll('#menu button')]
    .find(button => /MULTIPLAYER/.test(button.textContent || '')).click()`);
  await waitFor(host, `!!window.__game?.match()?.connected`,
    120_000, 'the host rejoining the started match after refresh');
  assert.equal(await host.evaluate('window.__game.match().you'), 0,
    'the refreshed host recovered the original seat');
  const hostStateAfterRefresh = await host.evaluate(`(() => {
    const state = window.__game?.state;
    const building = state?.buildings.find(item =>
      item.name === ${JSON.stringify(hostWoodcutter.name)}
      && item.x === ${hostWoodcutter.x} && item.z === ${hostWoodcutter.z});
    if (!state || !building) throw new Error('The host recovery snapshot was not applied.');
    return { staff: building.staff, gold: state.gold, population: state.population };
  })()`);
  assert.deepEqual(hostStateAfterRefresh, hostStateBeforeRefresh,
    'the host kept its economy and staffed building across the page refresh');
  console.log('PASS: host refreshed and resumed its original seat, economy, and staffed building');

  const archer = await recruitAndMoveArcher(host);
  await waitFor(guest, `(() => {
    const soldier = window.__game?.army.soldiers.find(unit =>
      unit.net && unit.netId === ${archer.id});
    return !!soldier
      && Math.hypot(soldier.x - ${archer.start.x},
                    soldier.z - ${archer.start.z}) > 0.6;
  })()`, 20_000, 'the guest observing the host archer move');
  // Keep the combat fixture from marching past its opponent. Movement has
  // already been observed remotely; stop the disposable test unit here.
  const attacker = await host.evaluate(`(() => {
    const troop = window.__game?.army.soldiers.find(unit =>
      !unit.net && unit.side === 0 && unit.id === ${archer.id});
    if (!troop) throw new Error('The host archer disappeared.');
    troop.moving = false;
    troop.path = [];
    troop.flow = null;
    troop.ordered = false;
    return { x: troop.x, z: troop.z, hp: troop.hp, type: troop.type };
  })()`);
  await waitFor(guest, `(() => {
    const soldier = window.__game?.army.soldiers.find(unit =>
      unit.net && unit.netId === ${archer.id});
    return !!soldier
      && Math.hypot(soldier.x - ${attacker.x},
                    soldier.z - ${attacker.z}) < 0.25;
  })()`, 20_000, 'the guest receiving the host archer’s moved position');
  console.log('PASS: guest observed the host archer move and its updated position');

  const targetPoint = await rangedTargetPoint(host, attacker);
  const formation = await combatFormation(host, attacker, targetPoint);
  const hostSquad = await recruitCombatSquad(host, formation.host.slice(1), archer);
  const guestSquad = await recruitCombatSquad(guest, formation.guest);
  assert.equal(new Set(hostSquad.map(unit => unit.id)).size, 3,
    'host troop IDs are unique within its owner');
  assert.equal(new Set(guestSquad.map(unit => unit.id)).size, 3,
    'guest troop IDs are unique within its owner');
  assert.ok(targetPoint.distance > 1.5 && targetPoint.distance <= 6.5,
    'combat squads started within archer range and outside melee reach');
  await Promise.all([
    waitFor(host, `(() => {
      const units = window.__game?.army.soldiers ?? [];
      return ${JSON.stringify(hostSquad)}.every(expected => units.some(unit =>
        !unit.net && unit.side === 0 && unit.id === expected.id && unit.hp > 0))
        && ${JSON.stringify(guestSquad)}.every(expected => units.some(unit =>
          unit.net && unit.side === 1 && unit.netId === expected.id && unit.hp > 0));
    })()`, 20_000, 'the host receiving both combat squads'),
    waitFor(guest, `(() => {
      const units = window.__game?.army.soldiers ?? [];
      return ${JSON.stringify(guestSquad)}.every(expected => units.some(unit =>
        !unit.net && unit.side === 0 && unit.id === expected.id && unit.hp > 0))
        && ${JSON.stringify(hostSquad)}.every(expected => units.some(unit =>
          unit.net && unit.side === 1 && unit.netId === expected.id && unit.hp > 0));
    })()`, 20_000, 'the guest receiving both combat squads'),
  ]);
  console.log(`PASS: both clients received three troops per side; host/guest IDs ${hostSquad[0].id}/${guestSquad[0].id} may overlap`);

  const initialByOwner = { host: hostSquad, guest: guestSquad };
  const damaged = await advanceCombatUntil(
    host, guest, hostSquad, guestSquad,
    state => {
      try { assertCombatRostersAgree(state, 'overlapping combat'); } catch { return false; }
      return ['host', 'guest'].every(owner =>
        state.host.filter(unit => unit.owner === owner
          && unit.hp < initialByOwner[owner].find(start => start.id === unit.id).hp).length >= 2);
    },
    'at least two troops per owner taking damage with matching health',
  );
  assertCombatRostersAgree(damaged, 'overlapping combat damage');
  console.log('PASS: overlapping ranged hits damaged multiple troops on both sides with matching health');

  const defeated = await advanceCombatUntil(
    host, guest, hostSquad, guestSquad,
    state => {
      try { assertCombatRostersAgree(state, 'combat defeats'); } catch { return false; }
      return ['host', 'guest'].every(owner =>
        state.host.some(unit => unit.owner === owner && unit.defeated));
    },
    'both sides recording troop defeats and matching each troop health',
  );
  assertCombatRostersAgree(defeated, 'combat defeat snapshots');
  for (const owner of ['host', 'guest']) {
    assert.ok(defeated.host.some(unit => unit.owner === owner && unit.defeated),
      `${owner} has at least one defeated troop`);
  }
  console.log('PASS: both clients agreed on every troop owner, health, and defeat state');
  console.log('NOT TESTED: barracks/economy recruitment and recruitment UI clicks; the fresh match has no stocked barracks. Combat fixtures use the game Army API.');

  for (const page of pages) {
    assert.deepEqual(page.errors, [], 'browser raised no uncaught JavaScript exceptions');
  }
} catch (error) {
  primaryError = error;
} finally {
  await cleanupRoom();
  await stopBrowser();
  try {
    await cleanupAccounts();
    if (primaryError) console.log('PASS: temporary accounts and saves removed after the check');
    else console.log('PASS: temporary accounts and saves removed');
  } catch (error) {
    primaryError ??= error;
  }
  await pool.end();
  await Promise.all(browsers.map(session =>
    rm(session.profileDir, { recursive: true, force: true })));
}

if (primaryError) throw primaryError;
