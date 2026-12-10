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

-- Leaderboards. A player is a sync key (k); boards are 'all' (196) and one per continent.
CREATE TABLE IF NOT EXISTS players (
  k TEXT PRIMARY KEY,
  name TEXT,                -- null until chosen: shown as guest-xxxx
  name_lc TEXT UNIQUE,
  created INTEGER NOT NULL
);
-- Best verified run per player per board, all time and per UTC day.
CREATE TABLE IF NOT EXISTS lb_best (
  board TEXT NOT NULL,
  k TEXT NOT NULL,
  id TEXT NOT NULL,         -- attempt id
  dur INTEGER NOT NULL,     -- ms
  ts INTEGER NOT NULL,      -- attempt start (client epoch ms)
  wpm REAL, eff REAL, keys INTEGER,
  PRIMARY KEY (board, k)
);
CREATE INDEX IF NOT EXISTS lb_best_rank ON lb_best (board, dur, ts);
CREATE TABLE IF NOT EXISTS lb_daily (
  board TEXT NOT NULL,
  day TEXT NOT NULL,        -- YYYY-MM-DD (UTC)
  k TEXT NOT NULL,
  id TEXT NOT NULL,
  dur INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  wpm REAL, eff REAL, keys INTEGER,
  PRIMARY KEY (board, day, k)
);
CREATE INDEX IF NOT EXISTS lb_daily_rank ON lb_daily (board, day, dur, ts);
