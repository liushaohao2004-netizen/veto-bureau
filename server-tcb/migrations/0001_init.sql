-- A fresh namespace only. A collision aborts the whole installation.
CREATE SCHEMA veto_bureau;
REVOKE ALL ON SCHEMA veto_bureau FROM PUBLIC, anon, authenticated;

CREATE TABLE veto_bureau.rpc_access (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$')
);
CREATE TABLE veto_bureau.users (
  user_id text PRIMARY KEY, code text UNIQUE NOT NULL,
  nickname text NOT NULL CHECK (length(nickname) BETWEEN 1 AND 16),
  avatar text NOT NULL, token_hash text UNIQUE NOT NULL CHECK (length(token_hash)=64),
  recovery_hash text UNIQUE NOT NULL CHECK (length(recovery_hash)=64)
);
CREATE TABLE veto_bureau.friendships (
  id text PRIMARY KEY, ordinal bigint GENERATED ALWAYS AS IDENTITY,
  sender text NOT NULL REFERENCES veto_bureau.users,
  recipient text NOT NULL REFERENCES veto_bureau.users,
  message text NOT NULL CHECK (length(message)<=20),
  sender_remark text NOT NULL DEFAULT '' CHECK (length(sender_remark)<=20),
  recipient_remark text NOT NULL DEFAULT '' CHECK (length(recipient_remark)<=20),
  accepted boolean NOT NULL DEFAULT false, CHECK (sender<>recipient)
);
CREATE UNIQUE INDEX friends_once ON veto_bureau.friendships (least(sender,recipient), greatest(sender,recipient));
CREATE INDEX friends_sent ON veto_bureau.friendships(sender);
CREATE INDEX friends_received ON veto_bureau.friendships(recipient);

-- Serialize publication, including commits. Sequences alone can commit out of order.
CREATE TABLE veto_bureau.cursor_clock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), last_ms bigint NOT NULL
);
INSERT INTO veto_bureau.cursor_clock(last_ms) VALUES (0);
CREATE TABLE veto_bureau.approvals (
  cloud_id text PRIMARY KEY, sender_id text NOT NULL REFERENCES veto_bureau.users,
  client_slip_id text NOT NULL, friend_user_id text NOT NULL REFERENCES veto_bureau.users,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  price_fen bigint NOT NULL CHECK (price_fen BETWEEN 1 AND 9999999999),
  category text NOT NULL CHECK (category IN ('home','tech','food','wear','hobby','other')),
  reason text NOT NULL CHECK (length(reason)<=120), photo_data_url text CHECK (length(photo_data_url)<=245783),
  created_ms bigint NOT NULL, updated_ms bigint NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('approved','vetoed','pending')),
  comment text CHECK (length(comment)<=120), seal text, angle_deg double precision CHECK (angle_deg BETWEEN -8 AND 6),
  decided_ms bigint, UNIQUE(sender_id, client_slip_id), CHECK (sender_id<>friend_user_id),
  CHECK ((status='pending' AND comment IS NULL AND seal IS NULL AND angle_deg IS NULL AND decided_ms IS NULL)
      OR (status<>'pending' AND comment IS NOT NULL AND seal IS NOT NULL AND angle_deg IS NOT NULL AND decided_ms IS NOT NULL))
);
CREATE INDEX approvals_sent ON veto_bureau.approvals(sender_id,updated_ms);
CREATE INDEX approvals_received ON veto_bureau.approvals(friend_user_id,updated_ms);
CREATE FUNCTION veto_bureau.reject_change() RETURNS trigger LANGUAGE plpgsql AS $trigger$
BEGIN RAISE EXCEPTION 'final decision'; END $trigger$;
CREATE TRIGGER final_decision BEFORE UPDATE ON veto_bureau.approvals FOR EACH ROW
  WHEN (OLD.status <> 'pending') EXECUTE FUNCTION veto_bureau.reject_change();

CREATE TABLE veto_bureau.redemption_codes (
  code_hash text PRIMARY KEY CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  channel text NOT NULL CHECK (channel IN ('XHS','KOL','GIFT')),
  campaign text NOT NULL CHECK (length(campaign) BETWEEN 1 AND 64),
  status text NOT NULL DEFAULT 'unused' CHECK (status IN ('unused','used','revoked')),
  redeemed_by_user_id text REFERENCES veto_bureau.users, redeemed_ms bigint,
  CHECK ((status='used' AND redeemed_by_user_id IS NOT NULL AND redeemed_ms IS NOT NULL)
      OR (status<>'used' AND redeemed_by_user_id IS NULL AND redeemed_ms IS NULL))
);
CREATE TABLE veto_bureau.entitlements (
  user_id text PRIMARY KEY REFERENCES veto_bureau.users,
  lifetime smallint NOT NULL CHECK (lifetime=1), granted_ms bigint NOT NULL
);
REVOKE ALL ON ALL TABLES IN SCHEMA veto_bureau FROM PUBLIC, anon, authenticated;
