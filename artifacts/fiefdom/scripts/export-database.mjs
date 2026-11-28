import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DurableStore } from '../game/docker/database.mjs';

const artifactDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(artifactDir, '..', '..', 'generated-artifacts', 'fiefdom-backups');
const outputFile = resolve(outputDir, `fiefdom-${new Date().toISOString().replaceAll(':', '-')}.json`);
const store = new DurableStore();

try {
  await store.checkReady();
  const pool = store;
  const data = await pool.exportData();
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  await chmod(outputDir, 0o700);
  await writeFile(outputFile, `${JSON.stringify({
    format: 'fiefdom-postgres-export-v1',
    exportedAt: new Date().toISOString(),
    accounts: data.accounts,
    saves: data.saves,
  })}\n`, { mode: 0o600, flag: 'wx' });
  await chmod(outputFile, 0o600);
  console.log(`Exported ${data.accounts.length} accounts and ${data.saves.length} saves to ${outputFile}.`);
} finally {
  await store.close();
}
