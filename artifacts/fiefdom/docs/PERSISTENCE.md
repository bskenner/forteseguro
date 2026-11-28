# Persistence and recovery

Fiefdom uses the workspace's Replit-managed PostgreSQL database for accounts
and saves. The game server still runs as a long-lived Node process because its
WebSocket lobby and live matches are held in memory.

## Data model

- Account IDs, normalized login names/emails, existing scrypt salts and hashes,
  verification flags, and timestamps are retained.
- Saves keep the original key/value format (`fiefdom.save.*` and
  `fiefdom.maps`) and are scoped to an account or a browser's anonymous profile.
- Anonymous profiles use random identifiers carried in signed, HttpOnly cookies.
  Clearing the browser cookie loses access to that anonymous profile; anonymous
  saves do not have account recovery.
- The former shared anonymous profile is imported as a legacy bucket and is not
  returned to new anonymous sessions.
- `SESSION_SECRET` signs account and anonymous cookies. Rotating it invalidates
  current login cookies; players can sign in again without losing accounts.

## Migration and backup

1. Apply `game/docker/schema.sql` to the **development** PostgreSQL database.
2. Run `pnpm --filter @workspace/fiefdom run import-local-data`. The import
   makes a permission-restricted, ignored backup of the old `data/` directory
   before inserting accounts and saves in one transaction. A migration marker
   prevents a second import.
3. After migration, `pnpm --filter @workspace/fiefdom run export-data` writes
   a mode-0600 JSON export under `generated-artifacts/fiefdom-backups/`. That
   directory is excluded from Git and deployment.

Replit-managed PostgreSQL production databases receive daily backups and support
point-in-time restore. Retention depends on the workspace plan (currently 7 days
on Core and up to 28 days on Pro/Enterprise). Use the Database tool's Settings
to restore a production database; do not run production DDL or restore scripts
from app startup. Development data can be restored from workspace checkpoints.
Keep exports in the private workspace and move them elsewhere only through an
approved secure backup process.

## Hosting

The workspace deployment target is configured as VM for the continuously
running Node server and WebSockets. Autoscale and static hosting are not suitable
for the in-memory lobby. The production schema is applied by Replit's Publish
flow from the development schema. Publishing remains user-initiated; review the
displayed costs before publishing.

Development persistence verification uses:

1. `node scripts/check-persistence.mjs prepare`
2. Restart the `artifacts/fiefdom: web` workflow.
3. `node scripts/check-persistence.mjs verify`

The check verifies an account session, account save, anonymous save isolation,
legacy-profile privacy, and persistence across restart, then deletes its
synthetic records. If a check is interrupted, run
`node scripts/check-persistence.mjs cleanup`.

These checks passed in development. No production database or live deployment
was tested; the workspace launch guard was removed only after the user approved
the VM/PostgreSQL configuration and the development restart test passed.
