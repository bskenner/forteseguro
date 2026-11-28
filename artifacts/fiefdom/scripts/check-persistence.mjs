import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const artifactDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stateDir = resolve(artifactDir, '..', '..', 'generated-artifacts');
const stateFile = resolve(stateDir, 'fiefdom-persistence-check.json');
const baseUrl = (process.env.FIEFDOM_CHECK_URL || 'http://localhost:80/fiefdom').replace(/\/+$/, '');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

function cookieFrom(response) {
  const header = response.headers.get('set-cookie');
  assert.ok(header, 'server issued a scoped cookie');
  return header.split(';', 1)[0];
}

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

async function saveState(state, create = false) {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  await chmod(stateDir, 0o700);
  await writeFile(
    stateFile,
    `${JSON.stringify(state)}\n`,
    { flag: create ? 'wx' : 'w', mode: 0o600 },
  );
  await chmod(stateFile, 0o600);
}

async function prepare() {
  try { await readFile(stateFile); throw new Error('A persistence check is already pending.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  const suffix = randomBytes(8).toString('hex');
  const username = `p${suffix.slice(0, 12)}`;
  const email = `${username}@example.invalid`;
  const password = randomBytes(32).toString('base64url');
  const accountSaveKey = `fiefdom.save.persistence-${suffix}`;
  const anonymousSaveKey = `fiefdom.save.anonymous-${suffix}`;
  const accountSave = `account:${randomBytes(16).toString('hex')}`;
  const anonymousSave = `anonymous:${randomBytes(16).toString('hex')}`;

  const registration = await request('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, email, password }),
  });
  assert.equal(registration.status, 200, 'test account was registered');
  const accountCookie = cookieFrom(registration);
  const account = (await registration.json()).account;
  assert.ok(account?.id, 'registration returned an account id');

  const accountWrite = await request(`/api/kv/${encodeURIComponent(accountSaveKey)}`, {
    method: 'PUT',
    headers: { Cookie: accountCookie, 'content-type': 'text/plain' },
    body: accountSave,
  });
  assert.equal(accountWrite.status, 200, 'account save was written');
  const state = {
    accountId: account.id,
    accountCookie,
    accountSaveKey,
    accountSave,
    anonymousProfileId: null,
    anonymousCookie: null,
    anonymousSaveKey,
    anonymousSave,
    legacyKeys: [],
  };
  await saveState(state, true);

  const anonymousStore = await request('/api/kv');
  assert.equal(anonymousStore.status, 200);
  const anonymousHeader = anonymousStore.headers.get('set-cookie');
  assert.ok(anonymousHeader, 'server issued an anonymous cookie');
  const anonymousCookie = anonymousHeader.split(';', 1)[0];
  const anonymousProfileId = anonymousCookie.split('=')[1].split('.')[1];
  state.anonymousCookie = anonymousCookie;
  state.anonymousProfileId = anonymousProfileId;
  await saveState(state);
  assert.match(anonymousHeader, /HttpOnly/i);
  assert.match(anonymousHeader, /SameSite=Lax/i);

  const anonymousWrite = await request(`/api/kv/${encodeURIComponent(anonymousSaveKey)}`, {
    method: 'PUT',
    headers: { Cookie: anonymousCookie, 'content-type': 'text/plain' },
    body: anonymousSave,
  });
  assert.equal(anonymousWrite.status, 200, 'anonymous save was written');

  const { rows: legacyKeys } = await pool.query(
    "SELECT save_key FROM fiefdom_saves WHERE owner_type = 'legacy'",
  );
  state.legacyKeys = legacyKeys.map(row => row.save_key);
  await saveState(state);
  console.log('PASS: account and anonymous saves written; private restart-check state secured.');
}

async function verify() {
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.ok(state.anonymousCookie && state.anonymousProfileId, 'prepare phase completed');
  const me = await request('/api/auth/me', { headers: { Cookie: state.accountCookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).account?.id, state.accountId, 'account survived server restart');

  const accountRead = await request(`/api/kv/${encodeURIComponent(state.accountSaveKey)}`, {
    headers: { Cookie: state.accountCookie },
  });
  assert.equal((await accountRead.json()).value, state.accountSave, 'account save survived server restart');

  const anonymousRead = await request('/api/kv', {
    headers: { Cookie: state.anonymousCookie },
  });
  const anonymousData = (await anonymousRead.json()).data;
  assert.equal(anonymousData[state.anonymousSaveKey], state.anonymousSave,
    'anonymous save survived server restart');
  for (const key of state.legacyKeys) {
    assert.equal(Object.hasOwn(anonymousData, key), false, 'legacy shared saves are not exposed to anonymous profiles');
  }

  const secondVisitor = await request(`/api/kv/${encodeURIComponent(state.anonymousSaveKey)}`);
  assert.equal((await secondVisitor.json()).value, null, 'separate anonymous visitor cannot read the first profile');
  assert.ok(secondVisitor.headers.get('set-cookie'), 'separate visitor received a different anonymous identity');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "DELETE FROM fiefdom_saves WHERE owner_type = 'account' AND owner_id = $1",
      [state.accountId],
    );
    await client.query(
      "DELETE FROM fiefdom_saves WHERE owner_type = 'anonymous' AND owner_id = $1",
      [state.anonymousProfileId],
    );
    await client.query('DELETE FROM fiefdom_accounts WHERE id = $1', [state.accountId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  await rm(stateFile, { force: true });
  console.log('PASS: account identity, account saves, and isolated anonymous saves survived server restart.');
  console.log('PASS: legacy shared saves are hidden from anonymous profiles; temporary test data removed.');
}

async function cleanup() {
  let state = null;
  try { state = JSON.parse(await readFile(stateFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  if (state?.accountId) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "DELETE FROM fiefdom_saves WHERE owner_type = 'account' AND owner_id = $1",
        [state.accountId],
      );
      if (state.anonymousProfileId) {
        await client.query(
          "DELETE FROM fiefdom_saves WHERE owner_type = 'anonymous' AND owner_id = $1",
          [state.anonymousProfileId],
        );
      }
      await client.query('DELETE FROM fiefdom_accounts WHERE id = $1', [state.accountId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    await rm(stateFile, { force: true });
    console.log('Removed the synthetic persistence-check account and saves.');
    return;
  }

  const { rows } = await pool.query(`
    SELECT DISTINCT owner_id
      FROM fiefdom_saves
     WHERE owner_type = 'account'
       AND save_key LIKE 'fiefdom.save.persistence-%'
     LIMIT 2
  `);
  if (rows.length > 1) {
    throw new Error('Multiple incomplete persistence fixtures found; refusing broad cleanup.');
  }
  if (rows.length === 1) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "DELETE FROM fiefdom_saves WHERE owner_type = 'account' AND owner_id = $1",
        [rows[0].owner_id],
      );
      await client.query('DELETE FROM fiefdom_accounts WHERE id = $1', [rows[0].owner_id]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    console.log('Removed one incomplete synthetic account fixture.');
  } else {
    console.log('No persistence-check fixture needed cleanup.');
  }
}

try {
  await pool.query('SELECT 1');
  if (process.argv[2] === 'prepare') await prepare();
  else if (process.argv[2] === 'verify') await verify();
  else if (process.argv[2] === 'cleanup') await cleanup();
  else throw new Error('Usage: node scripts/check-persistence.mjs prepare|verify|cleanup');
} finally {
  await pool.end();
}
