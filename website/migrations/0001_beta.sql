-- Beta programme: people who joined, and what they told us.
CREATE TABLE testers (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  computer TEXT NOT NULL,
  apps TEXT NOT NULL DEFAULT '',
  wordpress TEXT NOT NULL DEFAULT ''
);

CREATE TABLE feedback (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  reached TEXT NOT NULL DEFAULT '',
  minutes TEXT NOT NULL DEFAULT '',
  before TEXT NOT NULL DEFAULT '',
  disappointed TEXT NOT NULL DEFAULT '',
  pay_for TEXT NOT NULL DEFAULT '',
  quote_ok INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX feedback_email ON feedback (email, created_at);
