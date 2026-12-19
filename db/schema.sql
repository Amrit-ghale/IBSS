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

-- IBSS live chat. One conversation per visitor, many messages in it.
-- visitor_token is a secret the visitor's browser keeps, so only that
-- visitor can read or reply in their own conversation.
CREATE TABLE IF NOT EXISTS chat_conversations (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_name       TEXT NOT NULL,
  visitor_token      TEXT NOT NULL UNIQUE,
  status             TEXT NOT NULL DEFAULT 'Open'
                     CHECK (status IN ('Open', 'Closed')),
  unread_for_staff   INTEGER NOT NULL DEFAULT 0,
  unread_for_visitor INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_message_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL
                  REFERENCES chat_conversations(id) ON DELETE CASCADE,
  sender          TEXT NOT NULL CHECK (sender IN ('visitor', 'staff')),
  message         TEXT NOT NULL,
  -- Delivered / seen system:
  --   delivered_at = message saved on the server (shown as "✓ Delivered")
  --   seen_at      = other side opened the chat (shown as "✓✓ Seen")
  delivered_at    TEXT,
  seen_at         TEXT,
  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation
  ON chat_messages (conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_chat_conversations_last
  ON chat_conversations (last_message_at DESC);

-- Admin credentials. Only a scrypt hash + salt are stored, never the
-- plain password. Seeded on first run from ADMIN_PASSWORD / temporary
-- password, then updated by the forgot-password reset flow.
CREATE TABLE IF NOT EXISTS admin_credentials (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  username      TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  updated_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Forgot-password verification. Only hashes of the reset token and the
-- 6-digit email code are stored. Expires in 30 minutes, single use.
CREATE TABLE IF NOT EXISTS password_resets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  email      TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used_at    TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Admin login sessions. Only a hash of the session token is stored.
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);

-- Services shown on the website. Admin can create / edit / delete these
-- from the admin page (CRUD). Seeded by server.js on first run.
CREATE TABLE IF NOT EXISTS services (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Core'
              CHECK (category IN ('Core', 'Seasonal')),
  tag         TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_services_active_order
  ON services (active, category, sort_order, id);
