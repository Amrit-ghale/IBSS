-- IBSS quote requests. Created automatically on first server start
-- (server/server.js runs this file). SQLite, one table, no migrations needed.
CREATE TABLE IF NOT EXISTS quote_requests (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  phone          TEXT NOT NULL,
  email          TEXT NOT NULL DEFAULT '',
  service        TEXT NOT NULL,
  town           TEXT NOT NULL DEFAULT '',
  details        TEXT NOT NULL,
  photo_filename TEXT,
  status         TEXT NOT NULL DEFAULT 'New'
                 CHECK (status IN ('New', 'Contacted', 'Quoted', 'Done')),
  reply_note     TEXT NOT NULL DEFAULT '',
  reply_sent_at  TEXT,
  reply_sent_via TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_quote_requests_status ON quote_requests (status);
CREATE INDEX IF NOT EXISTS idx_quote_requests_created ON quote_requests (created_at DESC);
