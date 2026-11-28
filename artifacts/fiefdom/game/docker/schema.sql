-- Apply to the development database before running the local-data import.
-- Replit-managed production schema changes are applied by the Publish flow.
CREATE TABLE IF NOT EXISTS fiefdom_accounts (
  id text PRIMARY KEY,
  username text NOT NULL,
  username_lower text NOT NULL UNIQUE,
  email text NOT NULL,
  email_lower text NOT NULL UNIQUE,
  salt text NOT NULL,
  password_hash text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL,
  last_seen bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS fiefdom_saves (
  owner_type text NOT NULL CHECK (owner_type IN ('account', 'anonymous', 'legacy')),
  owner_id text NOT NULL,
  save_key text NOT NULL,
  save_value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_type, owner_id, save_key)
);

CREATE TABLE IF NOT EXISTS fiefdom_imports (
  import_name text PRIMARY KEY,
  source_sha256 text NOT NULL,
  account_count integer NOT NULL,
  save_count integer NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);
