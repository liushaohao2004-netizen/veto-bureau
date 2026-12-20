import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const databasePath = process.env.DB_PATH || join(import.meta.dirname, '../data/bureau.sqlite');

const schema = `
CREATE TABLE users (
  user_id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL CHECK(length(nickname) BETWEEN 1 AND 16),
  avatar TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash) = 64),
  recovery_hash TEXT NOT NULL UNIQUE CHECK(length(recovery_hash) = 64)
) STRICT;

CREATE TABLE friendships (
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL REFERENCES users(user_id),
  recipient TEXT NOT NULL REFERENCES users(user_id),
  message TEXT NOT NULL CHECK(length(message) <= 20),
  sender_remark TEXT NOT NULL DEFAULT '' CHECK(length(sender_remark) <= 20),
  recipient_remark TEXT NOT NULL DEFAULT '' CHECK(length(recipient_remark) <= 20),
  accepted INTEGER NOT NULL DEFAULT 0 CHECK(accepted IN (0,1)),
  CHECK(sender <> recipient)
) STRICT;
CREATE UNIQUE INDEX friends_once ON friendships(min(sender,recipient),max(sender,recipient));
CREATE INDEX friends_sent ON friendships(sender);
CREATE INDEX friends_received ON friendships(recipient);

CREATE TABLE approvals (
  cloud_id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(user_id),
  client_slip_id TEXT NOT NULL,
  friend_user_id TEXT NOT NULL REFERENCES users(user_id),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 60),
  price_fen INTEGER NOT NULL CHECK(price_fen BETWEEN 1 AND 9999999999),
  category TEXT NOT NULL CHECK(category IN ('home','tech','food','wear','hobby','other')),
  reason TEXT NOT NULL CHECK(length(reason) <= 120),
  photo_data_url TEXT CHECK(length(photo_data_url) <= 245783),
  created_ms INTEGER NOT NULL,
  updated_ms INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','vetoed')),
  comment TEXT CHECK(length(comment) <= 120),
  seal TEXT,
  angle_deg REAL CHECK(angle_deg BETWEEN -8 AND 6),
  decided_ms INTEGER,
  UNIQUE(sender_id, client_slip_id),
  CHECK(sender_id <> friend_user_id),
  CHECK((status='pending' AND comment IS NULL AND seal IS NULL AND angle_deg IS NULL AND decided_ms IS NULL)
     OR (status<>'pending' AND comment IS NOT NULL AND seal IS NOT NULL AND angle_deg IS NOT NULL AND decided_ms IS NOT NULL))
) STRICT;
CREATE INDEX approvals_sent ON approvals(sender_id,updated_ms);
CREATE INDEX approvals_received ON approvals(friend_user_id,updated_ms);
CREATE TRIGGER final_decision BEFORE UPDATE ON approvals WHEN OLD.status <> 'pending'
  BEGIN SELECT RAISE(ABORT, 'final decision'); END;

CREATE TABLE redemption_codes (
  code_hash TEXT PRIMARY KEY CHECK(length(code_hash)=64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
  channel TEXT NOT NULL CHECK(channel IN ('XHS','KOL','GIFT')),
  campaign TEXT NOT NULL CHECK(length(campaign) BETWEEN 1 AND 64),
  status TEXT NOT NULL DEFAULT 'unused' CHECK(status IN ('unused','used','revoked')),
  redeemed_by_user_id TEXT REFERENCES users(user_id),
  redeemed_ms INTEGER,
  CHECK((status='used' AND redeemed_by_user_id IS NOT NULL AND redeemed_ms IS NOT NULL)
    OR (status<>'used' AND redeemed_by_user_id IS NULL AND redeemed_ms IS NULL))
) STRICT;
CREATE TABLE entitlements (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id),
  lifetime INTEGER NOT NULL CHECK(lifetime=1),
  granted_ms INTEGER NOT NULL
) STRICT;
`;

export function transaction<T>(db: DatabaseSync, write: () => T): T {
  db.exec('BEGIN EXCLUSIVE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path = databasePath) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
    transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get()?.user_version;
      if (version === 0) db.exec(schema + 'PRAGMA user_version=1;');
      else if (version !== 1) throw new Error('服务端数据库版本不兼容');
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
