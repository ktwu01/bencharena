CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  handle TEXT NOT NULL
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE reviews (
  id INTEGER PRIMARY KEY,
  benchmark_key TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  experience TEXT NOT NULL CHECK (experience IN ('ran', 'read', 'maintainer')),
  body TEXT NOT NULL,
  evidence TEXT,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  hidden INTEGER NOT NULL DEFAULT 0,
  UNIQUE (benchmark_key, user_id)
);
CREATE INDEX reviews_benchmark ON reviews(benchmark_key, hidden, updated_at DESC, id DESC);
CREATE TABLE votes (
  user_id INTEGER NOT NULL REFERENCES users(id),
  scope TEXT NOT NULL,
  left_key TEXT NOT NULL,
  right_key TEXT NOT NULL,
  choice TEXT NOT NULL CHECK (choice IN ('left', 'right', 'tie', 'neither')),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (left_key < right_key),
  PRIMARY KEY (user_id, scope, left_key, right_key)
);
CREATE INDEX votes_scope ON votes(scope, left_key, right_key);
CREATE TABLE reports (
  user_id INTEGER NOT NULL REFERENCES users(id),
  review_id INTEGER NOT NULL REFERENCES reviews(id),
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, review_id)
);
