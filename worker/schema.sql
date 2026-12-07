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
