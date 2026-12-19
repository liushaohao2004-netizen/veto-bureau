import type { SQLiteDatabase } from 'expo-sqlite';

const schemaV1 = `
CREATE TABLE vaults (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 40),
  target_fen INTEGER NOT NULL CHECK(target_fen BETWEEN 1 AND 9999999999),
  created_ms INTEGER NOT NULL,
  archived_ms INTEGER
) STRICT;

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  salary_mode TEXT NOT NULL DEFAULT 'hourly' CHECK(salary_mode IN ('hourly','monthly')),
  hourly_fen INTEGER NOT NULL DEFAULT 5000 CHECK(hourly_fen > 0),
  monthly_fen INTEGER CHECK(monthly_fen > 0),
  month_minutes INTEGER NOT NULL DEFAULT 10440 CHECK(month_minutes BETWEEN 1 AND 44640),
  tea_fen INTEGER NOT NULL DEFAULT 1800 CHECK(tea_fen > 0),
  officer TEXT NOT NULL DEFAULT 'accountant' CHECK(officer IN ('accountant','friend','future','sage')),
  theme TEXT NOT NULL DEFAULT 'light' CHECK(theme IN ('light','dark')),
  muted INTEGER NOT NULL DEFAULT 0 CHECK(muted IN (0,1)),
  intro_step INTEGER NOT NULL DEFAULT 1 CHECK(intro_step BETWEEN 1 AND 4),
  active_vault_id TEXT REFERENCES vaults(id),
  CHECK(salary_mode <> 'monthly' OR monthly_fen IS NOT NULL)
) STRICT;
INSERT INTO settings(id) VALUES(1);

CREATE TABLE slips (
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL DEFAULT 'own' CHECK(origin IN ('own','guest','demo')),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 60),
  price_fen INTEGER NOT NULL CHECK(price_fen BETWEEN 1 AND 9999999999),
  category TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '' CHECK(length(reason) <= 120),
  image_path TEXT,
  created_ms INTEGER NOT NULL,
  vault_id TEXT REFERENCES vaults(id),
  hourly_fen INTEGER NOT NULL CHECK(hourly_fen > 0),
  tea_fen INTEGER NOT NULL CHECK(tea_fen > 0),
  target_fen INTEGER CHECK(target_fen > 0),
  method TEXT NOT NULL DEFAULT 'local' CHECK(method IN ('local','face','remote','proxy')),
  request_id TEXT UNIQUE,
  request_crc TEXT,
  officer TEXT CHECK(officer IN ('accountant','friend','future','sage')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','cooling','vetoed','approved')),
  cooled_ms INTEGER,
  due_ms INTEGER GENERATED ALWAYS AS (cooled_ms + 172800000) VIRTUAL,
  decided_ms INTEGER,
  case_year INTEGER CHECK(case_year BETWEEN 1 AND 9999),
  case_no INTEGER CHECK(case_no > 0),
  comment TEXT CHECK(length(comment) <= 120),
  angle_deg REAL CHECK(angle_deg BETWEEN -8 AND 6),
  seal TEXT,
  UNIQUE(case_year, case_no),
  CHECK((status = 'cooling') = (cooled_ms IS NOT NULL)),
  CHECK((request_id IS NULL) = (request_crc IS NULL)),
  CHECK((status IN ('vetoed','approved') AND decided_ms IS NOT NULL
         AND comment IS NOT NULL AND angle_deg IS NOT NULL AND seal IS NOT NULL)
     OR (status IN ('pending','cooling') AND decided_ms IS NULL
         AND comment IS NULL AND angle_deg IS NULL AND seal IS NULL)),
  CHECK((origin = 'own' AND decided_ms IS NOT NULL) = (case_year IS NOT NULL)),
  CHECK((case_year IS NULL) = (case_no IS NULL)),
  CHECK((origin = 'own' AND vault_id IS NOT NULL AND target_fen IS NOT NULL)
    OR (origin <> 'own' AND vault_id IS NULL))
) STRICT;

CREATE TRIGGER preserve_verdict BEFORE UPDATE ON slips
WHEN OLD.status IN ('vetoed','approved')
BEGIN SELECT RAISE(ABORT, 'final verdict'); END;
CREATE TRIGGER release_before_stamp BEFORE UPDATE ON slips
WHEN OLD.status='cooling' AND NEW.status <> 'pending'
BEGIN SELECT RAISE(ABORT, 'cooling'); END;

CREATE VIEW savings AS
  SELECT id AS slip_id, vault_id, price_fen, decided_ms
  FROM slips WHERE origin='own' AND status='vetoed';
CREATE INDEX slips_state ON slips(origin, status, created_ms DESC);
CREATE INDEX slips_due ON slips(due_ms) WHERE status='cooling';
CREATE INDEX slips_savings ON slips(decided_ms, vault_id, price_fen)
  WHERE origin='own' AND status='vetoed';

CREATE TABLE redemptions (
  digest TEXT PRIMARY KEY CHECK(length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
  channel TEXT NOT NULL CHECK(channel IN ('XHS','KOL','TEST')),
  campaign TEXT NOT NULL,
  redeemed_ms INTEGER NOT NULL
) STRICT;

CREATE TABLE custom_comments (
  id TEXT PRIMARY KEY,
  officer TEXT NOT NULL CHECK(officer IN ('accountant','friend','future','sage')),
  body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 120),
  UNIQUE(officer,body)
) STRICT;
`;

const schemaV2 = `
ALTER TABLE settings ADD COLUMN seal TEXT NOT NULL DEFAULT 'standard'
  CHECK(seal IN ('standard','jade','steel','cat','void','post','plum'));
`;

const schemaV3 = `
ALTER TABLE redemptions ADD COLUMN signature TEXT
  CHECK(signature IS NULL OR (
    channel IN ('XHS','KOL') AND length(signature)=86 AND signature NOT GLOB '*[^A-Za-z0-9_-]*'
  ));
`;

// Runs before SQLiteProvider exposes this connection to any screen.
export async function migrate(db: Pick<SQLiteDatabase, 'execAsync' | 'getFirstAsync'>) {
  await db.execAsync('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if (!version || version.user_version < 0 || version.user_version > 3) {
      throw new Error('数据版本不兼容，请更新应用。');
    }
    if (version.user_version === 0) await db.execAsync(schemaV1);
    if (version.user_version < 2) await db.execAsync(schemaV2);
    if (version.user_version < 3) {
      await db.execAsync(schemaV3);
      await db.execAsync('PRAGMA user_version=3');
    }
    await db.execAsync('COMMIT');
  } catch (error) {
    await db.execAsync('ROLLBACK');
    throw error;
  }
}
