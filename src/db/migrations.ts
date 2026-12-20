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

// SQLite cannot widen a CHECK in place. Keep the v4 keys fixed for future migrations.
const schemaV4 = `
CREATE TABLE settings_v4 (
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
  seal TEXT NOT NULL DEFAULT 'standard' CHECK(seal IN (
    'standard','round','steel','post',
    'jade','plum','gourd','fan','cloud',
    'void','audit','receipt','clock','vault',
    'cat','dog','ticket','lantern','coffee','ribbon'
  )),
  CHECK(salary_mode <> 'monthly' OR monthly_fen IS NOT NULL)
) STRICT;
INSERT INTO settings_v4 (
  id, salary_mode, hourly_fen, monthly_fen, month_minutes, tea_fen,
  officer, theme, muted, intro_step, active_vault_id, seal
)
SELECT id, salary_mode, hourly_fen, monthly_fen, month_minutes, tea_fen,
       officer, theme, muted, intro_step, active_vault_id, seal
FROM settings;
DROP TABLE settings;
ALTER TABLE settings_v4 RENAME TO settings;
`;

const schemaV5 = `
CREATE TABLE account (
  id INTEGER PRIMARY KEY CHECK(id=1),
  user_id TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL,
  sync_cursor INTEGER NOT NULL DEFAULT 0 CHECK(sync_cursor >= 0),
  inbox_cursor INTEGER NOT NULL DEFAULT 0 CHECK(inbox_cursor >= 0),
  signature TEXT
) STRICT;
CREATE TABLE friends (
  owner_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  list TEXT NOT NULL CHECK(list IN ('friends','incoming','outgoing')),
  id TEXT NOT NULL,
  user_id TEXT NOT NULL CHECK(user_id <> owner_id),
  code TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL,
  remark TEXT NOT NULL,
  message TEXT NOT NULL,
  PRIMARY KEY(owner_id, id),
  UNIQUE(owner_id, user_id)
) STRICT;

ALTER TABLE slips ADD COLUMN cloud_user_id TEXT;
ALTER TABLE slips ADD COLUMN cloud_id TEXT;
ALTER TABLE slips ADD COLUMN guest_client_id TEXT;
ALTER TABLE slips ADD COLUMN friend_id TEXT;
ALTER TABLE slips ADD COLUMN friend_name TEXT;
ALTER TABLE slips ADD COLUMN photo_data_url TEXT;
ALTER TABLE slips ADD COLUMN read_ms INTEGER;
ALTER TABLE slips ADD COLUMN sync_state TEXT CHECK(
  (sync_state IS NULL AND cloud_user_id IS NULL AND cloud_id IS NULL AND guest_client_id IS NULL AND friend_id IS NULL
    AND friend_name IS NULL AND photo_data_url IS NULL AND read_ms IS NULL)
  OR (sync_state IS NOT NULL AND origin IN ('own','guest') AND method='remote'
    AND request_id IS NULL AND cloud_user_id IS NOT NULL AND friend_id IS NOT NULL
    AND (origin='guest')=(guest_client_id IS NOT NULL)
    AND cloud_user_id <> friend_id AND friend_name IS NOT NULL AND (
      (sync_state='queued' AND origin='own' AND status='pending' AND cloud_id IS NULL)
      OR (sync_state='waiting' AND status='pending' AND cloud_id IS NOT NULL)
      OR (sync_state='synced' AND status IN ('vetoed','approved') AND cloud_id IS NOT NULL)
    ))
);
CREATE UNIQUE INDEX slips_cloud ON slips(cloud_user_id, cloud_id) WHERE cloud_id IS NOT NULL;
CREATE UNIQUE INDEX slips_inbox ON slips(cloud_user_id, friend_id, guest_client_id) WHERE guest_client_id IS NOT NULL;
CREATE INDEX slips_outbox ON slips(cloud_user_id, created_ms) WHERE sync_state='queued';
`;

const schemaV6 = `
DROP TRIGGER release_before_stamp;
CREATE TRIGGER release_before_stamp BEFORE UPDATE ON slips
WHEN OLD.status='cooling' AND NEW.status IN ('vetoed','approved')
BEGIN SELECT RAISE(ABORT, 'cooling'); END;
`;

// IS compares nullable fields as well. due_ms is generated solely from cooled_ms.
const schemaV7 = `
DROP TRIGGER preserve_verdict;
CREATE TRIGGER preserve_verdict BEFORE UPDATE ON slips
WHEN OLD.status IN ('vetoed','approved') AND NOT (
  OLD.origin='own' AND OLD.status='vetoed' AND NEW.vault_id IS NOT OLD.vault_id
  AND EXISTS (SELECT 1 FROM vaults WHERE id=NEW.vault_id AND archived_ms IS NULL)
  AND NEW.rowid IS OLD.rowid AND NEW.id IS OLD.id AND NEW.origin IS OLD.origin
  AND NEW.title IS OLD.title AND NEW.price_fen IS OLD.price_fen
  AND NEW.category IS OLD.category AND NEW.reason IS OLD.reason
  AND NEW.image_path IS OLD.image_path AND NEW.created_ms IS OLD.created_ms
  AND NEW.hourly_fen IS OLD.hourly_fen AND NEW.tea_fen IS OLD.tea_fen
  AND NEW.target_fen IS OLD.target_fen AND NEW.method IS OLD.method
  AND NEW.request_id IS OLD.request_id AND NEW.request_crc IS OLD.request_crc
  AND NEW.officer IS OLD.officer AND NEW.status IS OLD.status
  AND NEW.cooled_ms IS OLD.cooled_ms AND NEW.decided_ms IS OLD.decided_ms
  AND NEW.case_year IS OLD.case_year AND NEW.case_no IS OLD.case_no
  AND NEW.comment IS OLD.comment AND NEW.angle_deg IS OLD.angle_deg AND NEW.seal IS OLD.seal
  AND NEW.cloud_user_id IS OLD.cloud_user_id AND NEW.cloud_id IS OLD.cloud_id
  AND NEW.guest_client_id IS OLD.guest_client_id AND NEW.friend_id IS OLD.friend_id
  AND NEW.friend_name IS OLD.friend_name AND NEW.photo_data_url IS OLD.photo_data_url
  AND NEW.read_ms IS OLD.read_ms AND NEW.sync_state IS OLD.sync_state
)
BEGIN SELECT RAISE(ABORT, 'final verdict'); END;
`;

export const migrations = [schemaV1, schemaV2, schemaV3, schemaV4, schemaV5, schemaV6, schemaV7] as const;

// Runs before SQLiteProvider exposes this connection to any screen.
export async function migrate(db: Pick<SQLiteDatabase, 'execAsync' | 'getFirstAsync'>) {
  await db.execAsync('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if (!version || version.user_version < 0 || version.user_version > migrations.length) {
      throw new Error('数据版本不兼容，请更新应用。');
    }
    if (version.user_version < migrations.length) {
      for (const sql of migrations.slice(version.user_version)) await db.execAsync(sql);
      await db.execAsync('PRAGMA user_version=' + migrations.length);
    }
    await db.execAsync('COMMIT');
  } catch (error) {
    await db.execAsync('ROLLBACK');
    throw error;
  }
}
