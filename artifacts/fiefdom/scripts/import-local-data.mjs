import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, stat, chmod } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DurableStore } from '../game/docker/database.mjs';

const artifactDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(artifactDir, 'data');
const backupStamp = new Date().toISOString().replaceAll(':', '-');
const backupDir = join(
  artifactDir, '..', '..', 'generated-artifacts', `fiefdom-local-backup-${backupStamp}`,
);

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function secureBackup() {
  await mkdir(backupDir, { recursive: true, mode: 0o700 });
  await chmod(backupDir, 0o700);
  const copied = [];
  async function visit(source, relative = '') {
    const entries = await readdir(source, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const sourcePath = join(source, entry.name);
      const relativePath = join(relative, entry.name);
      const targetPath = join(backupDir, relativePath);
      if (entry.isDirectory()) {
        await mkdir(targetPath, { recursive: true, mode: 0o700 });
        await visit(sourcePath, relativePath);
      } else if (entry.isFile()) {
        await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
        await copyFile(sourcePath, targetPath);
        await chmod(targetPath, 0o600);
        copied.push(relativePath);
      }
    }
  }
  await visit(dataDir);
  if (copied.length === 0) throw new Error(`No local data files found in ${dataDir}.`);
  return copied;
}

const copiedFiles = await secureBackup();
const accountsFile = join(dataDir, 'accounts.json');
const accountsDocument = await readJson(accountsFile, { accounts: [] });
if (!Array.isArray(accountsDocument.accounts)) {
  throw new Error('Local accounts file has an unexpected format.');
}
const accounts = accountsDocument.accounts;

const accountIds = new Set(accounts.map(account => account.id));
const saveFiles = [];
const usersDir = join(dataDir, 'users');
for (const name of await readdir(usersDir).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
})) {
  if (!name.endsWith('.json')) continue;
  saveFiles.push({ path: join(usersDir, name), fallbackOwner: name === 'local.json' ? 'local' : null });
}

const legacyPath = join(dataDir, 'store.json');
try {
  await stat(legacyPath);
  if (!saveFiles.some(file => file.fallbackOwner === 'local')) {
    saveFiles.push({ path: legacyPath, fallbackOwner: 'local' });
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const saves = [];
const hash = createHash('sha256');
for (const relativePath of copiedFiles.sort()) {
  const bytes = await readFile(join(backupDir, relativePath));
  hash.update(relativePath).update('\0').update(bytes);
}

for (const file of saveFiles) {
  const document = await readJson(file.path, {});
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error(`Local saves file has an unexpected format: ${file.path}`);
  }
  const storedOwner = document._user ?? file.fallbackOwner;
  let ownerType;
  let ownerId;
  if (storedOwner === 'local') {
    ownerType = 'legacy';
    ownerId = 'shared';
  } else if (typeof storedOwner === 'string' && storedOwner.startsWith('u_')) {
    ownerType = 'account';
    ownerId = storedOwner.slice(2);
    if (!accountIds.has(ownerId)) {
      throw new Error(`Save file references an account missing from accounts.json: ${file.path}`);
    }
  } else {
    throw new Error(`Cannot determine save owner for ${file.path}; refusing an unsafe import.`);
  }

  for (const [key, value] of Object.entries(document)) {
    if (key === '_user') continue;
    if (typeof value !== 'string') {
      throw new Error(`Save value is not a string in ${file.path}; refusing a lossy import.`);
    }
    saves.push({ ownerType, ownerId, key, value });
  }
}

const store = new DurableStore();
try {
  await store.checkReady();
  const result = await store.importLegacy(
    accounts,
    saves,
    hash.digest('hex'),
  );
  if (!result.imported) {
    console.log('Local files were already imported; no database rows were changed.');
  } else {
    console.log(
      `Imported ${result.accounts} accounts and ${result.saves} saves in one transaction. ` +
      `${copiedFiles.length} source files were backed up to ${backupDir}.`,
    );
  }
} finally {
  await store.close();
}
