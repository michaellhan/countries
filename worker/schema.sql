-- Countries speedrun trainer sync store. One row per attempt, one profile (settings) per sync key.
CREATE TABLE IF NOT EXISTS attempts (
  k TEXT NOT NULL,          -- sha-256 of the sync key (the raw key is never stored)
  id TEXT NOT NULL,
  ts INTEGER NOT NULL,      -- attempt start (client epoch ms)
  mode TEXT NOT NULL,
  rcv INTEGER NOT NULL,     -- server receive sequence (ms*1000 + n), for incremental pulls
  data TEXT NOT NULL,
  PRIMARY KEY (k, id)
);
CREATE INDEX IF NOT EXISTS attempts_rcv ON attempts (k, rcv);
CREATE TABLE IF NOT EXISTS profiles (
  k TEXT PRIMARY KEY,
  updated INTEGER NOT NULL,
  data TEXT NOT NULL
);

-- Accounts (Monkeytype-style: email + password; an account is needed to be on a leaderboard).
-- k is the sync store the account owns: the attempts of the browser it was created in come along.
CREATE TABLE IF NOT EXISTS accounts (
  uid TEXT PRIMARY KEY,
  email_lc TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_lc TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  pw TEXT NOT NULL,          -- PBKDF2-SHA256, 100k iterations, hex
  k TEXT NOT NULL,           -- sync store (sha-256 of a sync key)
  created INTEGER NOT NULL,
  banned INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  th TEXT PRIMARY KEY,       -- sha-256 of the session token
  uid TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_uid ON sessions (uid);
CREATE TABLE IF NOT EXISTS auth_fail (
  email_lc TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  first INTEGER NOT NULL
);
-- Every verified leaderboard run (profiles, replays), and the best per board and period.
CREATE TABLE IF NOT EXISTS runs (
  uid TEXT NOT NULL,
  id TEXT NOT NULL,          -- attempt id (its data stays in attempts, under the account's k)
  board TEXT NOT NULL,
  found INTEGER NOT NULL,
  dur INTEGER NOT NULL,      -- ranking time (ms): run time, time of last answer in timed modes, + penalties in shortcuts
  ts INTEGER NOT NULL,
  wpm REAL, eff REAL, keys INTEGER,
  PRIMARY KEY (uid, id)
);
CREATE INDEX IF NOT EXISTS runs_id ON runs (id);
CREATE INDEX IF NOT EXISTS runs_uid_ts ON runs (uid, ts);
CREATE TABLE IF NOT EXISTS scores (
  board TEXT NOT NULL,       -- all, europe..oceania, time30, time60, time120, shortcuts, daily
  period TEXT NOT NULL,      -- all | week | day
  pkey TEXT NOT NULL,        -- '' | 2026-W50 | 2026-12-10
  uid TEXT NOT NULL,
  id TEXT NOT NULL,
  found INTEGER NOT NULL,
  dur INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  wpm REAL, eff REAL, keys INTEGER,
  PRIMARY KEY (board, period, pkey, uid)
);
CREATE INDEX IF NOT EXISTS scores_rank ON scores (board, period, pkey, found DESC, dur, ts);
CREATE INDEX IF NOT EXISTS scores_uid ON scores (uid);
