import pg from 'pg';

const { Pool } = pg;

/**
 * Persistent account and save storage. Schema changes are applied separately
 * through the Replit database workflow; the app never runs DDL at startup.
 */
export class DurableStore {
  #pool;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for durable Fiefdom storage.');
    }
    this.#pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }

  async checkReady() {
    await this.#pool.query('SELECT 1');
  }

  async loadAccounts() {
    const { rows } = await this.#pool.query(`
      SELECT id, username, username_lower, email, email_lower, salt, password_hash,
             verified, created_at, last_seen
        FROM fiefdom_accounts
       ORDER BY created_at
    `);
    return rows.map(row => ({
      id: row.id,
      username: row.username,
      usernameLower: row.username_lower,
      email: row.email,
      emailLower: row.email_lower,
      salt: row.salt,
      hash: row.password_hash,
      verified: row.verified,
      createdAt: Number(row.created_at),
      lastSeen: Number(row.last_seen),
    }));
  }

  async insertAccount(account) {
    await this.#pool.query(`
      INSERT INTO fiefdom_accounts
        (id, username, username_lower, email, email_lower, salt, password_hash,
         verified, created_at, last_seen)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `, [
      account.id, account.username, account.usernameLower, account.email,
      account.emailLower, account.salt, account.hash, account.verified,
      account.createdAt, account.lastSeen,
    ]);
  }

  async updateAccount(account) {
    await this.#pool.query(`
      UPDATE fiefdom_accounts
         SET username = $2, username_lower = $3, email = $4, email_lower = $5,
             salt = $6, password_hash = $7, verified = $8, last_seen = $9
       WHERE id = $1
    `, [
      account.id, account.username, account.usernameLower, account.email,
      account.emailLower, account.salt, account.hash, account.verified,
      account.lastSeen,
    ]);
  }

  async getSaves(ownerType, ownerId) {
    const { rows } = await this.#pool.query(`
      SELECT save_key, save_value
        FROM fiefdom_saves
       WHERE owner_type = $1 AND owner_id = $2
    `, [ownerType, ownerId]);
    return Object.fromEntries(rows.map(row => [row.save_key, row.save_value]));
  }

  async getSave(ownerType, ownerId, key) {
    const { rows } = await this.#pool.query(`
      SELECT save_value
        FROM fiefdom_saves
       WHERE owner_type = $1 AND owner_id = $2 AND save_key = $3
    `, [ownerType, ownerId, key]);
    return rows[0]?.save_value ?? null;
  }

  async putSave(ownerType, ownerId, key, value) {
    await this.#pool.query(`
      INSERT INTO fiefdom_saves (owner_type, owner_id, save_key, save_value)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (owner_type, owner_id, save_key)
      DO UPDATE SET save_value = EXCLUDED.save_value, updated_at = now()
    `, [ownerType, ownerId, key, value]);
  }

  async deleteSave(ownerType, ownerId, key) {
    await this.#pool.query(`
      DELETE FROM fiefdom_saves
       WHERE owner_type = $1 AND owner_id = $2 AND save_key = $3
    `, [ownerType, ownerId, key]);
  }

  async exportData() {
    const [accounts, saves] = await Promise.all([
      this.#pool.query(`
        SELECT id, username, username_lower, email, email_lower, salt, password_hash,
               verified, created_at, last_seen
          FROM fiefdom_accounts
         ORDER BY id
      `),
      this.#pool.query(`
        SELECT owner_type, owner_id, save_key, save_value, updated_at
          FROM fiefdom_saves
         ORDER BY owner_type, owner_id, save_key
      `),
    ]);
    return { accounts: accounts.rows, saves: saves.rows };
  }

  async importLegacy(accounts, saves, sourceHash) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const prior = await client.query(
        'SELECT 1 FROM fiefdom_imports WHERE import_name = $1',
        ['local-files-v1'],
      );
      if (prior.rowCount) {
        await client.query('COMMIT');
        return { imported: false, accounts: 0, saves: 0 };
      }

      for (const a of accounts) {
        await client.query(`
          INSERT INTO fiefdom_accounts
            (id, username, username_lower, email, email_lower, salt, password_hash,
             verified, created_at, last_seen)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `, [
          a.id, a.username, a.usernameLower, a.email, a.emailLower,
          a.salt, a.hash, a.verified, a.createdAt, a.lastSeen,
        ]);
      }

      for (const save of saves) {
        await client.query(`
          INSERT INTO fiefdom_saves (owner_type, owner_id, save_key, save_value)
          VALUES ($1, $2, $3, $4)
        `, [save.ownerType, save.ownerId, save.key, save.value]);
      }

      await client.query(`
        INSERT INTO fiefdom_imports (import_name, source_sha256, account_count, save_count)
        VALUES ($1, $2, $3, $4)
      `, ['local-files-v1', sourceHash, accounts.length, saves.length]);
      await client.query('COMMIT');
      return { imported: true, accounts: accounts.length, saves: saves.length };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.#pool.end();
  }
}
