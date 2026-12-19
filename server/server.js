/**
 * IBSS website backend — plain Node.js, zero dependencies.
 * Professional version: admin login (session cookie), quote CRUD,
 * services CRUD, live chat, dashboard stats.
 *
 * What it does:
 *  - Serves the frontend from the project root
 *    (index.html and admin.html at the root, css/, js/, assets/images/)
 *  - POST /api/quotes        save a quote request (form fields + optional photo)
 *  - GET  /api/quotes        list requests, newest first (?status=New filters)
 *  - PATCH /api/quotes/:id   change status and/or reply note (save only — does NOT send anything to the client)
 *  - POST /api/quotes/:id/send-reply
 *                            record a reply as sent: { replyNote, via: 'sms'|'email'|'copy' }
 *                            If Twilio env vars are set, via 'sms' is sent by Twilio.
 *                            If SMTP env vars are set, via 'email' is sent by SMTP.
 *                            Without them, the reply is recorded as sent via the
 *                            phone's SMS / email app (sent_via 'sms-app' / 'email-app')
 *                            and the inbox opens that app for the staff member.
 *  - GET  /uploads/<file>    view a photo a client uploaded with a request
 *  - Live chat: POST /api/chat/start, POST/GET /api/chat/:id/messages
 *    (visitor, needs their secret token), and staff endpoints under
 *    /api/chat/conversations (list, read, reply, close/reopen).
 *    The browser checks for new messages every few seconds (polling),
 *    so no extra library is needed.
 *
 * Optional automatic sending (nothing is hard-coded, no keys in this file):
 *  - Twilio SMS: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER
 *  - SMTP email: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
 *  See README.md "Replying to a client" for how to set these. Without them,
 *  replies are NOT sent automatically — the inbox opens your SMS/email app instead,
 *  and the code never claims otherwise.
 *
 * Storage: SQLite file at db/ibss.db (created on first run from db/schema.sql).
 * Uploaded photos: server/uploads/ (created on first upload).
 *
 * Run:  node server/server.js        then open http://localhost:3000
 *       (or: npm start — see package.json; no `npm install` needed, no dependencies)
 * Needs Node.js 22 or newer (uses the built-in node:sqlite module).
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = ROOT; // index.html is at the project root (outside any folder)
const DB_DIR = path.join(ROOT, 'db');
const DB_PATH = path.join(DB_DIR, 'ibss.db');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB — enough for one phone photo

// Optional .env file in the project root (ADMIN_USERNAME, ADMIN_PASSWORD).
// Real environment variables win over .env. Never commit a real .env to GitHub.
try {
  const envText = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env file — fine */ }

// ---------- admin login ----------
// NO password is written in this code, so uploading this folder to GitHub
// never publishes your admin password.
// Permanent password: set ADMIN_USERNAME and ADMIN_PASSWORD in the
// environment or in a local .env file (see .env.example / README).
// If ADMIN_PASSWORD is not set, the server creates a fresh temporary
// password every time it starts and prints it ONLY in your terminal.
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const USING_TEMPORARY_PASSWORD = !process.env.ADMIN_PASSWORD;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ||
  'IBSS-' + crypto.randomBytes(4).toString('hex') + '-' + crypto.randomBytes(4).toString('hex');
const SESSION_COOKIE = 'ibss_session';
const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60; // 8 hours
// Email that receives forgot-password verification. Set ADMIN_EMAIL in
// .env. Reset emails are sent by SMTP when SMTP_* vars are set; until
// then the reset link + code are printed ONLY in the server terminal.
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const SITE_URL = String(process.env.SITE_URL || '').trim().replace(/\/$/, '');

// Password is stored in the database as a scrypt hash + salt, so the
// forgot-password flow can update it. Plain password is never stored.
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return {
    salt: salt.toString('hex'),
    hash: crypto.scryptSync(String(password), salt, 64).toString('hex'),
  };
}
function initAdminCredentials() {
  const row = db.prepare('SELECT * FROM admin_credentials WHERE id = 1').get();
  if (row) return;
  const { salt, hash } = hashPassword(ADMIN_PASSWORD);
  db.prepare(
    'INSERT INTO admin_credentials (id, username, password_salt, password_hash) VALUES (1, ?, ?, ?)'
  ).run(ADMIN_USERNAME, salt, hash);
}
function passwordMatches(candidate) {
  const row = db.prepare('SELECT * FROM admin_credentials WHERE id = 1').get();
  if (!row) return false;
  const hash = crypto.scryptSync(
    String(candidate || ''), Buffer.from(row.password_salt, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(row.password_hash, 'hex'));
}
function setAdminPassword(newPassword) {
  const { salt, hash } = hashPassword(newPassword);
  db.prepare(
    'UPDATE admin_credentials SET password_salt = ?, password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1'
  ).run(salt, hash);
  // Log out every existing admin session after a password change.
  db.prepare('DELETE FROM admin_sessions').run();
}
function sessionTokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function currentAdmin(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const row = db.prepare(
    'SELECT * FROM admin_sessions WHERE token_hash = ? AND expires_at > CURRENT_TIMESTAMP'
  ).get(sessionTokenHash(token));
  return row ? { username: row.username } : null;
}
function requireAdmin(req, res) {
  const admin = currentAdmin(req);
  if (!admin) {
    sendError(res, 401, 'Please log in first.');
    return null;
  }
  return admin;
}
function setSessionCookie(req, res, token) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    SESSION_COOKIE + '=' + encodeURIComponent(token) +
    '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' + SESSION_MAX_AGE_SECONDS + secure);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', SESSION_COOKIE + '=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
}
// Simple login rate limit: 10 failed tries per IP per 15 minutes.
const loginAttempts = new Map();
function loginBlocked(ip) {
  const now = Date.now();
  const rows = (loginAttempts.get(ip) || []).filter((ts) => now - ts < 15 * 60 * 1000);
  loginAttempts.set(ip, rows);
  return rows.length >= 10;
}
function recordLoginFailure(ip) {
  const rows = loginAttempts.get(ip) || [];
  rows.push(Date.now());
  loginAttempts.set(ip, rows);
}

// Optional automatic sending — all from environment variables, never hard-coded.
const TWILIO = {
  sid: process.env.TWILIO_ACCOUNT_SID || '',
  token: process.env.TWILIO_AUTH_TOKEN || '',
  from: process.env.TWILIO_FROM_NUMBER || '',
};
const SMTP = {
  host: process.env.SMTP_HOST || '',
  port: Number(process.env.SMTP_PORT || 587),
  user: process.env.SMTP_USER || '',
  pass: process.env.SMTP_PASS || '',
  from: process.env.SMTP_FROM || '',
};
const twilioConfigured = Boolean(TWILIO.sid && TWILIO.token && TWILIO.from);
const smtpConfigured = Boolean(SMTP.host && SMTP.from);

const STATUSES = ['New', 'Contacted', 'Quoted', 'Done'];
const SERVICES = [
  'Interior Renovations', 'Maintenance & Repairs', 'Exterior Repairs',
  'Snow Removal (Winter)', 'Lawn Care (Summer)', 'Something else',
];

// ---------- database ----------
fs.mkdirSync(DB_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(fs.readFileSync(path.join(DB_DIR, 'schema.sql'), 'utf8'));
// Migrate databases created by the earlier version (which had no email /
// reply_sent_* columns). CREATE TABLE IF NOT EXISTS does not add columns,
// so add any that are missing.
(function migrate() {
  const cols = db.prepare('PRAGMA table_info(quote_requests)').all().map((c) => c.name);
  const add = (name, def) => { if (!cols.includes(name)) db.exec(`ALTER TABLE quote_requests ADD COLUMN ${name} ${def}`); };
  add('email', "TEXT NOT NULL DEFAULT ''");
  add('reply_sent_at', 'TEXT');
  add('reply_sent_via', "TEXT NOT NULL DEFAULT ''");
})();

function rowToJson(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email || '',
    service: row.service,
    town: row.town,
    details: row.details,
    photoFilename: row.photo_filename,
    status: row.status,
    replyNote: row.reply_note,
    replySentAt: row.reply_sent_at || null,
    replySentVia: row.reply_sent_via || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ---------- automatic sending (Twilio SMS / SMTP email, optional) ----------
function toE164(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return '+1' + digits; // assume Canada/US
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  if (digits.length > 11) return '+' + digits;
  return null;
}

async function sendViaTwilio(toPhone, text) {
  const to = toE164(toPhone);
  if (!to) throw new Error('Client phone number is not a valid 10-digit number for Twilio');
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(TWILIO.sid)}/Messages.json`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(TWILIO.sid + ':' + TWILIO.token).toString('base64'),
    },
    body: new URLSearchParams({ To: to, From: TWILIO.from, Body: text }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error('Twilio refused the message (' + res.status + '): ' + detail.slice(0, 200));
  }
  return true;
}

// Minimal SMTP client (plain Node.js, no dependencies). Supports plain
// connections (port 25 / local test servers) and STARTTLS (port 587).
// Returns a promise that resolves when the server accepts the message.
function sendViaSmtp(toEmail, subject, text) {
  return new Promise((resolve, reject) => {
    const net = require('node:net');
    const tls = require('node:tls');
    let sock = net.connect(SMTP.port, SMTP.host);
    let buf = '';
    let stage = 'greeting';
    let ehloLines = [];
    let tlsStarted = false;
    let finished = false;
    const timer = setTimeout(() => finish(new Error('SMTP timed out')), 20000);
    function finish(err) {
      if (finished) return; finished = true; clearTimeout(timer);
      try { sock.destroy(); } catch {}
      err ? reject(err) : resolve(true);
    }
    function send(line) { sock.write(line + '\r\n'); }
    function attach(s) { s.on('data', onData); s.on('error', finish); }
    function afterEhlo() {
      if (!tlsStarted && SMTP.port === 587 && /STARTTLS/i.test(ehloLines.join('\n'))) {
        tlsStarted = true; stage = 'ehlo2'; ehloLines = [];
        sock = tls.connect({ socket: sock, servername: SMTP.host });
        attach(sock);
        send('EHLO ibss-local');
      } else if (SMTP.user) { stage = 'auth'; send('AUTH LOGIN'); }
      else { stage = 'mail'; send('MAIL FROM:<' + SMTP.from + '>'); }
    }
    function handleLine(line) {
      if (!line) return;
      const code = Number(String(line).slice(0, 3));
      if (code >= 400) return finish(new Error('SMTP server said: ' + line));
      if (stage === 'greeting' && code === 220) { stage = 'ehlo'; ehloLines = []; send('EHLO ibss-local'); }
      else if ((stage === 'ehlo' || stage === 'ehlo2') && code === 250) {
        ehloLines.push(line);
        if (/^250 /.test(line)) afterEhlo();
      }
      else if (stage === 'auth' && code === 334) { send(Buffer.from(SMTP.user).toString('base64')); stage = 'auth-pass'; }
      else if (stage === 'auth-pass' && code === 334) { send(Buffer.from(SMTP.pass).toString('base64')); stage = 'auth-done'; }
      else if (stage === 'auth-done' && code === 235) { stage = 'mail'; send('MAIL FROM:<' + SMTP.from + '>'); }
      else if (stage === 'mail' && code === 250) { stage = 'rcpt'; send('RCPT TO:<' + toEmail + '>'); }
      else if (stage === 'rcpt' && code === 250) { stage = 'data'; send('DATA'); }
      else if (stage === 'data' && code === 354) {
        stage = 'body';
        send('From: ' + SMTP.from + '\r\nTo: ' + toEmail + '\r\nSubject: ' + subject.replace(/[\r\n]/g, ' ') + '\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' + text + '\r\n.');
      }
      else if (stage === 'body' && code === 250) { stage = 'quit'; send('QUIT'); }
      else if (stage === 'quit' && code === 221) { finish(); }
    }
    function onData(chunk) {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) !== -1) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        handleLine(line);
        if (finished) return;
      }
    }
    attach(sock);
  });
}


// Delivered / seen migration for databases created before this feature.
// delivered_at = saved on server, seen_at = other side opened the chat.
{
  const chatColumns = db.prepare('PRAGMA table_info(chat_messages)').all().map((c) => c.name);
  if (!chatColumns.includes('delivered_at')) {
    db.exec('ALTER TABLE chat_messages ADD COLUMN delivered_at TEXT');
  }
  if (!chatColumns.includes('seen_at')) {
    db.exec('ALTER TABLE chat_messages ADD COLUMN seen_at TEXT');
  }
  db.exec('UPDATE chat_messages SET delivered_at = created_at WHERE delivered_at IS NULL');
}

// Seed the services table once, from the services already on the website.
// After that, the admin page CRUD controls what shows on the site.
if (db.prepare('SELECT COUNT(*) AS n FROM services').get().n === 0) {
  const seedService = db.prepare(
    'INSERT INTO services (title, category, tag, description, image, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  );
  [
    ['Interior Renovations', 'Core', '', 'Kitchens and bathrooms\nDrywall, painting and flooring\nBasements and room upgrades', 'assets/images/interior.jpg', 1],
    ['Maintenance & Repairs', 'Core', '', 'Doors, windows and fixtures\nGeneral building maintenance\nSmall fixes and ongoing upkeep', 'assets/images/maintenance.webp', 2],
    ['Exterior Repairs', 'Core', '', 'Siding and exterior fixes\nDecks, steps and entrances\nWeather and wear repairs', 'assets/images/exterior.jpg', 3],
    ['Snow Removal', 'Seasonal', 'Winter — Seasonal', 'Driveway and walkway clearing\nRegular visits through winter\nSafe access in snow and ice', 'assets/images/snow.webp', 1],
    ['Lawn Care', 'Seasonal', 'Summer — Seasonal', 'Mowing and trimming\nYard clean-up\nRegular summer visits', 'assets/images/lawn.jpg', 2],
  ].forEach((row) => seedService.run(...row));
}
initAdminCredentials();
// Clean up expired login sessions and old password resets on startup.
db.prepare('DELETE FROM admin_sessions WHERE expires_at <= CURRENT_TIMESTAMP').run();
db.prepare('DELETE FROM password_resets WHERE expires_at <= CURRENT_TIMESTAMP').run();

// ---------- helpers ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendError(res, status, message) { sendJson(res, status, { error: message }); }

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(new Error('Request too large (max 10 MB)')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Minimal multipart/form-data parser — enough for one photo + text fields.
// Returns { fields: {name: value}, file: {field, filename, contentType, data: Buffer} | null }
function parseMultipart(buffer, boundary) {
  const fields = {};
  let file = null;
  const sep = Buffer.from('--' + boundary);
  let start = buffer.indexOf(sep);
  while (start !== -1) {
    let end = buffer.indexOf(sep, start + sep.length);
    if (end === -1) break;
    let part = buffer.subarray(start + sep.length, end);
    // Drop leading CRLF and the trailing CRLF before the next boundary.
    if (part.subarray(0, 2).equals(Buffer.from('\r\n'))) part = part.subarray(2);
    if (part.subarray(part.length - 2).equals(Buffer.from('\r\n'))) part = part.subarray(0, part.length - 2);
    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd === -1) { start = end; continue; }
    const headers = part.subarray(0, headerEnd).toString('utf8');
    const body = part.subarray(headerEnd + 4);
    const nameMatch = headers.match(/name="([^"]+)"/);
    const fileMatch = headers.match(/filename="([^"]*)"/);
    if (nameMatch && fileMatch && fileMatch[1]) {
      const safeName = path.basename(fileMatch[1]).replace(/[^A-Za-z0-9._-]/g, '_') || 'photo';
      file = { field: nameMatch[1], filename: safeName, data: body };
    } else if (nameMatch) {
      fields[nameMatch[1]] = body.toString('utf8');
    }
    start = end;
    // Final boundary ends with "--"
    if (buffer.subarray(start + sep.length, start + sep.length + 2).equals(Buffer.from('--'))) break;
  }
  return { fields, file };
}

function safeFileName(original) {
  const clean = path.basename(original).replace(/[^A-Za-z0-9._-]/g, '_');
  return Date.now() + '-' + (clean || 'photo');
}

// ---------- API ----------
async function handleApi(req, res, url) {
  // GET /api/quotes[?status=New] — ADMIN ONLY (login required)
  if (req.method === 'GET' && url.pathname === '/api/quotes') {
    if (!requireAdmin(req, res)) return;
    const status = url.searchParams.get('status');
    let rows;
    if (status) {
      if (!STATUSES.includes(status)) return sendError(res, 400, 'Unknown status. Use: ' + STATUSES.join(', '));
      rows = db.prepare('SELECT * FROM quote_requests WHERE status = ? ORDER BY id DESC').all(status);
    } else {
      rows = db.prepare('SELECT * FROM quote_requests ORDER BY id DESC').all();
    }
    return sendJson(res, 200, rows.map(rowToJson));
  }

  // POST /api/quotes — JSON or multipart (with photo)
  if (req.method === 'POST' && url.pathname === '/api/quotes') {
    let fields = {};
    let photoFilename = null;
    const contentType = req.headers['content-type'] || '';
    let body;
    try { body = await readBody(req); } catch (e) { return sendError(res, 413, e.message); }

    if (contentType.startsWith('multipart/form-data')) {
      const boundary = contentType.split('boundary=')[1];
      if (!boundary) return sendError(res, 400, 'Missing multipart boundary');
      const parsed = parseMultipart(body, boundary);
      fields = parsed.fields;
      if (parsed.file && parsed.file.data.length > 0) {
        photoFilename = safeFileName(parsed.file.filename);
        fs.writeFileSync(path.join(UPLOAD_DIR, photoFilename), parsed.file.data);
      }
    } else {
      try { fields = JSON.parse(body.toString('utf8') || '{}'); }
      catch { return sendError(res, 400, 'Body must be JSON or multipart form data'); }
    }

    const name = String(fields.name || '').trim();
    const phone = String(fields.phone || '').trim();
    const email = String(fields.email || '').trim();
    const service = String(fields.service || '').trim();
    const town = String(fields.town || '').trim();
    const details = String(fields.details || '').trim();
    if (!name || !phone || !service || !details) {
      return sendError(res, 400, 'Missing required fields: name, phone, service and details are all required.');
    }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return sendError(res, 400, 'That email address does not look right — check it and try again, or leave it blank.');
    }
    if (!SERVICES.includes(service)) {
      return sendError(res, 400, 'Unknown service. Use one of: ' + SERVICES.join(', '));
    }
    const info = db.prepare(
      'INSERT INTO quote_requests (name, phone, email, service, town, details, photo_filename) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(name, phone, email, service, town, details, photoFilename);
    const saved = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(Number(info.lastInsertRowid));
    return sendJson(res, 201, rowToJson(saved));
  }

  // PATCH /api/quotes/:id — { status?, replyNote? }
  const patchMatch = url.pathname.match(/^\/api\/quotes\/(\d+)$/);
  if (req.method === 'PATCH' && patchMatch) {
    if (!requireAdmin(req, res)) return;
    const id = Number(patchMatch[1]);
    const existing = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(id);
    if (!existing) return sendError(res, 404, 'No quote request with id ' + id);
    let body;
    try { body = await readBody(req); } catch (e) { return sendError(res, 413, e.message); }
    let patch;
    try { patch = JSON.parse(body.toString('utf8') || '{}'); }
    catch { return sendError(res, 400, 'Body must be JSON'); }
    // Full CRUD update: admin can edit every field, not only status/reply.
    const pick = (key, current, max) =>
      patch[key] !== undefined ? String(patch[key]).trim().slice(0, max) : current;
    const name = pick('name', existing.name, 120);
    const phone = pick('phone', existing.phone, 60);
    const email = pick('email', existing.email, 160);
    const service = pick('service', existing.service, 120);
    const town = pick('town', existing.town, 120);
    const details = pick('details', existing.details, 4000);
    const status = patch.status !== undefined ? String(patch.status) : existing.status;
    const replyNote = patch.replyNote !== undefined ? String(patch.replyNote).slice(0, 4000) : existing.reply_note;
    if (!name || !phone || !service || !details) {
      return sendError(res, 400, 'Name, phone, service and details are all required.');
    }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return sendError(res, 400, 'That email address does not look right.');
    }
    if (!STATUSES.includes(status)) return sendError(res, 400, 'Unknown status. Use: ' + STATUSES.join(', '));
    db.prepare(
      'UPDATE quote_requests SET name = ?, phone = ?, email = ?, service = ?, town = ?, details = ?, ' +
      'status = ?, reply_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(name, phone, email, service, town, details, status, replyNote, id);
    const updated = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(id);
    return sendJson(res, 200, rowToJson(updated));
  }

  // POST /api/quotes/:id/send-reply — { replyNote, via: 'sms' | 'email' | 'copy' }
  // Records the reply as sent (reply_note, reply_sent_at, reply_sent_via) and
  // moves a New request to Contacted. It only claims the client received it
  // when an automatic provider actually sent it (Twilio SMS / SMTP email).
  // Otherwise it records sent_via 'sms-app' / 'email-app' / 'copy' — the inbox
  // then opens the staff member's SMS/email app (or copies the text) so the
  // message is actually delivered by them. A failed automatic send is NOT
  // recorded as sent: the server returns 502 and the inbox can fall back.
  const sendMatch = url.pathname.match(/^\/api\/quotes\/(\d+)\/send-reply$/);
  if (req.method === 'POST' && sendMatch) {
    if (!requireAdmin(req, res)) return;
    const id = Number(sendMatch[1]);
    const existing = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(id);
    if (!existing) return sendError(res, 404, 'No quote request with id ' + id);
    let body;
    try { body = await readBody(req); } catch (e) { return sendError(res, 413, e.message); }
    let payload;
    try { payload = JSON.parse(body.toString('utf8') || '{}'); }
    catch { return sendError(res, 400, 'Body must be JSON: {"replyNote": "...", "via": "sms" | "email" | "copy"}'); }
    const replyNote = String(payload.replyNote || '').trim();
    const via = String(payload.via || 'sms');
    if (!replyNote) return sendError(res, 400, 'Write the reply message first — the note cannot be empty.');
    if (!['sms', 'email', 'copy'].includes(via)) return sendError(res, 400, 'via must be "sms", "email" or "copy".');
    const message = replyNote;
    let sentVia = '';
    let autoSent = false;
    try {
      if (via === 'sms') {
        if (!existing.phone) return sendError(res, 400, 'No phone number on this request, so it cannot be texted.');
        if (twilioConfigured) {
          await sendViaTwilio(existing.phone, 'IBSS — Re: your quote request #' + id + ' (' + existing.service + '): ' + message);
          sentVia = 'twilio-sms'; autoSent = true;
        } else { sentVia = 'sms-app'; }
      } else if (via === 'email') {
        if (!existing.email) return sendError(res, 400, 'No email address on this request. Add one, or reply by text instead.');
        if (smtpConfigured) {
          await sendViaSmtp(existing.email, 'Re: Your IBSS quote request #' + id, 'Hi ' + existing.name + ',\n\n' + message + '\n\n— IBSS, Cochrane, ON · 187B 2nd Ave · Mon–Fri 7 AM–4 PM');
          sentVia = 'smtp-email'; autoSent = true;
        } else { sentVia = 'email-app'; }
      } else { sentVia = 'copy'; }
    } catch (e) {
      console.error('Automatic reply failed for request #' + id + ':', e.message);
      return sendError(res, 502, 'Automatic send failed (' + e.message + '). It was NOT recorded as sent — use the SMS/email app button instead.');
    }
    const status = existing.status === 'New' ? 'Contacted' : existing.status;
    const sentAt = new Date().toISOString();
    db.prepare('UPDATE quote_requests SET status = ?, reply_note = ?, reply_sent_at = ?, reply_sent_via = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(status, replyNote, sentAt, sentVia, id);
    const updated = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(id);
    const out = rowToJson(updated);
    out.autoSent = autoSent;
    out.sentVia = sentVia;
    return sendJson(res, 200, out);
  }

  return sendError(res, 404, 'Unknown API route: ' + req.method + ' ' + url.pathname);
}


// ---------- live chat API ----------
// Visitor endpoints need the conversation's secret token, so one visitor
// cannot read another visitor's chat by guessing an id.
// Staff endpoints need the admin login.
// Delivered / seen: delivered_at is set when a message is saved on the
// server; seen_at is set when the other side opens the conversation.

function chatMessageToJson(row) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    sender: row.sender,
    message: row.message,
    created_at: row.created_at,
    deliveredAt: row.delivered_at || row.created_at,
    seenAt: row.seen_at || null,
  };
}

// Mark the other side's messages as seen, then return the delivered/seen
// status of MY messages so my ticks can update from ✓ to ✓✓.
function markChatSeenAndGetStatuses(conversationId, readerSender) {
  const otherSender = readerSender === 'staff' ? 'visitor' : 'staff';
  db.prepare(
    'UPDATE chat_messages SET seen_at = CURRENT_TIMESTAMP ' +
    'WHERE conversation_id = ? AND sender = ? AND seen_at IS NULL'
  ).run(conversationId, otherSender);
  return db.prepare(
    'SELECT id, delivered_at, seen_at FROM chat_messages ' +
    'WHERE conversation_id = ? AND sender = ? ORDER BY id ASC'
  ).all(conversationId, readerSender).map((r) => ({
    id: r.id,
    deliveredAt: r.delivered_at,
    seenAt: r.seen_at || null,
  }));
}

async function readJsonBody(req) {
  const body = await readBody(req);
  try { return JSON.parse(body.toString('utf8') || '{}'); }
  catch { return null; }
}

function cleanChatText(value, maxLength) {
  return String(value == null ? '' : value).trim().slice(0, maxLength);
}

function getConversation(id) {
  return db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(id);
}

function addChatMessage(conversationId, sender, message) {
  const info = db.prepare(
    'INSERT INTO chat_messages (conversation_id, sender, message, delivered_at) ' +
    'VALUES (?, ?, ?, CURRENT_TIMESTAMP)'
  ).run(conversationId, sender, message);
  if (sender === 'visitor') {
    db.prepare(
      "UPDATE chat_conversations SET status = 'Open', unread_for_staff = unread_for_staff + 1, " +
      'last_message_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(conversationId);
  } else {
    db.prepare(
      "UPDATE chat_conversations SET status = 'Open', unread_for_visitor = unread_for_visitor + 1, " +
      'last_message_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(conversationId);
  }
  return db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(Number(info.lastInsertRowid));
}

async function handleChatApi(req, res, url) {
  // POST /api/chat/start — visitor starts a conversation
  if (req.method === 'POST' && url.pathname === '/api/chat/start') {
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const name = cleanChatText(payload.name, 60);
    const message = cleanChatText(payload.message, 1000);
    if (!name) return sendError(res, 400, 'Please write your name first.');
    if (!message) return sendError(res, 400, 'Please write a message first.');
    const token = crypto.randomBytes(24).toString('hex');
    const info = db.prepare(
      'INSERT INTO chat_conversations (visitor_name, visitor_token) VALUES (?, ?)'
    ).run(name, token);
    const conversationId = Number(info.lastInsertRowid);
    const first = addChatMessage(conversationId, 'visitor', message);
    return sendJson(res, 201, {
      id: conversationId,
      token,
      visitorName: name,
      status: 'Open',
      messages: [chatMessageToJson(first)],
    });
  }

  // Staff: GET /api/chat/conversations — list, newest activity first (ADMIN ONLY)
  if (req.method === 'GET' && url.pathname === '/api/chat/conversations') {
    if (!requireAdmin(req, res)) return;
    const rows = db.prepare(
      'SELECT c.*, (SELECT message FROM chat_messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1) AS last_message ' +
      'FROM chat_conversations c ORDER BY c.last_message_at DESC, c.id DESC'
    ).all();
    return sendJson(res, 200, rows.map((c) => ({
      id: c.id,
      visitorName: c.visitor_name,
      status: c.status,
      unreadForStaff: c.unread_for_staff,
      lastMessage: c.last_message || '',
      lastMessageAt: c.last_message_at,
      createdAt: c.created_at,
    })));
  }

  // Staff: GET /api/chat/conversations/:id/messages?after=<lastMessageId>
  let match = url.pathname.match(/^\/api\/chat\/conversations\/(\d+)\/messages$/);
  if (req.method === 'GET' && match) {
    if (!requireAdmin(req, res)) return;
    const conversation = getConversation(Number(match[1]));
    if (!conversation) return sendError(res, 404, 'No chat conversation with id ' + match[1]);
    const after = Number(url.searchParams.get('after') || 0);
    const rows = db.prepare(
      'SELECT * FROM chat_messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC'
    ).all(conversation.id, after);
    db.prepare('UPDATE chat_conversations SET unread_for_staff = 0 WHERE id = ?').run(conversation.id);
    // Staff opened this conversation: visitor messages are now Seen.
    const statuses = markChatSeenAndGetStatuses(conversation.id, 'staff');
    // Re-read new rows so their seen_at is included in the response.
    const freshRows = db.prepare(
      'SELECT * FROM chat_messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC'
    ).all(conversation.id, after);
    return sendJson(res, 200, {
      id: conversation.id,
      visitorName: conversation.visitor_name,
      status: conversation.status,
      messages: freshRows.map(chatMessageToJson),
      statuses,
    });
  }

  // Staff: POST /api/chat/conversations/:id/reply
  match = url.pathname.match(/^\/api\/chat\/conversations\/(\d+)\/reply$/);
  if (req.method === 'POST' && match) {
    if (!requireAdmin(req, res)) return;
    const conversation = getConversation(Number(match[1]));
    if (!conversation) return sendError(res, 404, 'No chat conversation with id ' + match[1]);
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const message = cleanChatText(payload.message, 1000);
    if (!message) return sendError(res, 400, 'Please write a reply first.');
    const saved = addChatMessage(conversation.id, 'staff', message);
    return sendJson(res, 201, { message: chatMessageToJson(saved) });
  }

  // Staff: PATCH /api/chat/conversations/:id — { status: 'Open' | 'Closed' }
  match = url.pathname.match(/^\/api\/chat\/conversations\/(\d+)$/);
  if (req.method === 'DELETE' && match) {
    if (!requireAdmin(req, res)) return;
    const conversation = getConversation(Number(match[1]));
    if (!conversation) return sendError(res, 404, 'No chat conversation with id ' + match[1]);
    db.prepare('DELETE FROM chat_messages WHERE conversation_id = ?').run(conversation.id);
    db.prepare('DELETE FROM chat_conversations WHERE id = ?').run(conversation.id);
    return sendJson(res, 200, { deleted: true, id: conversation.id });
  }
  if (req.method === 'PATCH' && match) {
    if (!requireAdmin(req, res)) return;
    const conversation = getConversation(Number(match[1]));
    if (!conversation) return sendError(res, 404, 'No chat conversation with id ' + match[1]);
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const status = String(payload.status || '');
    if (!['Open', 'Closed'].includes(status)) {
      return sendError(res, 400, 'Status must be Open or Closed.');
    }
    db.prepare(
      'UPDATE chat_conversations SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(status, conversation.id);
    return sendJson(res, 200, { id: conversation.id, status });
  }

  // Visitor: GET /api/chat/:id/messages?token=...&after=<lastMessageId>
  match = url.pathname.match(/^\/api\/chat\/(\d+)\/messages$/);
  if (req.method === 'GET' && match) {
    const conversation = getConversation(Number(match[1]));
    const token = url.searchParams.get('token') || '';
    if (!conversation || token !== conversation.visitor_token) {
      return sendError(res, 403, 'This chat link is not valid. Please start a new chat.');
    }
    const after = Number(url.searchParams.get('after') || 0);
    const rows = db.prepare(
      'SELECT * FROM chat_messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC'
    ).all(conversation.id, after);
    const unreadForVisitor = conversation.unread_for_visitor;
    // Seen only counts when the visitor actually has the chat panel open.
    // The browser sends seen=1 only then; background polling for the
    // unread badge does NOT mark IBSS replies as seen.
    const panelOpen = url.searchParams.get('seen') === '1';
    let statuses = [];
    let freshRows = rows;
    if (panelOpen) {
      statuses = markChatSeenAndGetStatuses(conversation.id, 'visitor');
      db.prepare('UPDATE chat_conversations SET unread_for_visitor = 0 WHERE id = ?').run(conversation.id);
      freshRows = db.prepare(
        'SELECT * FROM chat_messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC'
      ).all(conversation.id, after);
    } else {
      statuses = db.prepare(
        'SELECT id, delivered_at, seen_at FROM chat_messages ' +
        "WHERE conversation_id = ? AND sender = 'visitor' ORDER BY id ASC"
      ).all(conversation.id).map((r) => ({
        id: r.id, deliveredAt: r.delivered_at, seenAt: r.seen_at || null,
      }));
    }
    return sendJson(res, 200, {
      id: conversation.id,
      status: conversation.status,
      unreadForVisitor,
      messages: freshRows.map(chatMessageToJson),
      statuses,
    });
  }

  // Visitor: POST /api/chat/:id/messages — { token, message }
  if (req.method === 'POST' && match) {
    const conversation = getConversation(Number(match[1]));
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    if (!conversation || String(payload.token || '') !== conversation.visitor_token) {
      return sendError(res, 403, 'This chat link is not valid. Please start a new chat.');
    }
    const message = cleanChatText(payload.message, 1000);
    if (!message) return sendError(res, 400, 'Please write a message first.');
    const saved = addChatMessage(conversation.id, 'visitor', message);
    return sendJson(res, 201, { message: chatMessageToJson(saved) });
  }

  return sendError(res, 404, 'Unknown chat route: ' + req.method + ' ' + url.pathname);
}


// ---------- admin login API ----------
async function handleAuthApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/auth/me') {
    const admin = currentAdmin(req);
    if (!admin) return sendError(res, 401, 'Please log in first.');
    return sendJson(res, 200, { username: admin.username });
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (loginBlocked(ip)) {
      return sendError(res, 429, 'Too many failed login tries. Wait 15 minutes and try again.');
    }
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const username = String(payload.username || '').trim();
    const password = String(payload.password || '');
    if (username !== ADMIN_USERNAME || !passwordMatches(password)) {
      recordLoginFailure(ip);
      return sendError(res, 401, 'Wrong username or password.');
    }
    loginAttempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000)
      .toISOString().replace('T', ' ').slice(0, 19);
    db.prepare(
      'INSERT INTO admin_sessions (token_hash, username, expires_at) VALUES (?, ?, ?)'
    ).run(sessionTokenHash(token), username, expires);
    setSessionCookie(req, res, token);
    return sendJson(res, 200, { username });
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/forgot-password') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (loginBlocked(ip)) {
      return sendError(res, 429, 'Too many tries. Wait 15 minutes and try again.');
    }
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const email = String(payload.email || '').trim().toLowerCase();
    // Always give the same answer, so nobody can test which email is the
    // admin email. The reset is only created for the real admin email.
    const generic = {
      ok: true,
      message: 'If that email matches the admin email, a verification code and reset link have been sent. Check your inbox (and spam folder). The code expires in 30 minutes.',
    };
    if (!ADMIN_EMAIL) {
      console.log('[forgot-password] ADMIN_EMAIL is not set in .env, so no reset email can be sent.');
      return sendJson(res, 200, generic);
    }
    if (email !== ADMIN_EMAIL) {
      recordLoginFailure(ip);
      return sendJson(res, 200, generic);
    }
    // One active reset at a time.
    db.prepare('DELETE FROM password_resets WHERE email = ? AND used_at IS NULL').run(email);
    const token = crypto.randomBytes(32).toString('hex');
    const code = String(crypto.randomInt(100000, 1000000)); // 6-digit code
    const expires = new Date(Date.now() + 30 * 60 * 1000)
      .toISOString().replace('T', ' ').slice(0, 19);
    db.prepare(
      'INSERT INTO password_resets (token_hash, code_hash, email, expires_at) VALUES (?, ?, ?, ?)'
    ).run(sessionTokenHash(token), sessionTokenHash(code), email, expires);
    const origin = SITE_URL || ('http://' + (req.headers.host || ('localhost:' + PORT)));
    const resetLink = origin + '/reset-password.html?token=' + token;
    const text = [
      'IBSS admin password reset',
      '',
      'Your verification code is: ' + code,
      '',
      'Or open this reset link (expires in 30 minutes, works once):',
      resetLink,
      '',
      'If you did not ask for this, ignore this email. Your password has not changed.',
    ].join('\n');
    if (smtpConfigured) {
      try {
        await sendViaSmtp(ADMIN_EMAIL, 'IBSS admin password reset code: ' + code, text);
        console.log('[forgot-password] Reset email sent to the admin email.');
      } catch (err) {
        console.log('[forgot-password] SMTP failed: ' + err.message);
        console.log('[forgot-password] Reset link (terminal only): ' + resetLink);
        console.log('[forgot-password] Verification code (terminal only): ' + code);
      }
    } else {
      console.log('[forgot-password] SMTP not configured. Reset link (terminal only): ' + resetLink);
      console.log('[forgot-password] Verification code (terminal only): ' + code);
    }
    return sendJson(res, 200, generic);
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/reset-password') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (loginBlocked(ip)) {
      return sendError(res, 429, 'Too many tries. Wait 15 minutes and try again.');
    }
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const token = String(payload.token || '').trim();
    const email = String(payload.email || '').trim().toLowerCase();
    const code = String(payload.code || '').trim();
    const newPassword = String(payload.newPassword || '');
    if (newPassword.length < 10 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return sendError(res, 400, 'New password must be at least 10 characters and include a letter and a number.');
    }
    let row = null;
    if (token) {
      row = db.prepare(
        'SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP'
      ).get(sessionTokenHash(token));
    } else if (email && code) {
      row = db.prepare(
        'SELECT * FROM password_resets WHERE email = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP ORDER BY id DESC'
      ).get(email);
      if (row && sessionTokenHash(code) !== row.code_hash) {
        db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?').run(row.id);
        if (row.attempts + 1 >= 5) {
          db.prepare('UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = ?').run(row.id);
        }
        row = null;
      }
    }
    if (!row) {
      recordLoginFailure(ip);
      return sendError(res, 401, 'That reset link or code is wrong or expired. Request a new one from Forgot Password.');
    }
    db.prepare('UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = ?').run(row.id);
    setAdminPassword(newPassword);
    loginAttempts.delete(ip);
    console.log('[forgot-password] Admin password was reset. All admin sessions logged out.');
    return sendJson(res, 200, { ok: true, message: 'Password updated. Log in with your new password.' });
  }
  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    const token = parseCookies(req)[SESSION_COOKIE];
    if (token) db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(sessionTokenHash(token));
    clearSessionCookie(res);
    return sendJson(res, 200, { loggedOut: true });
  }
  return sendError(res, 404, 'Unknown auth route: ' + req.method + ' ' + url.pathname);
}

// ---------- services CRUD API ----------
// GET is public (website shows active services). Create/update/delete
// are admin-only. ?all=1 (admin) also returns inactive services.
function serviceToJson(row) {
  return {
    id: row.id, title: row.title, category: row.category, tag: row.tag,
    description: row.description, image: row.image,
    sortOrder: row.sort_order, active: Boolean(row.active),
    created_at: row.created_at, updated_at: row.updated_at,
  };
}
function cleanService(payload, existing) {
  const pick = (key, current, max) =>
    payload[key] !== undefined ? String(payload[key]).trim().slice(0, max) : current;
  return {
    title: pick('title', existing ? existing.title : '', 120),
    category: pick('category', existing ? existing.category : 'Core', 20),
    tag: pick('tag', existing ? existing.tag : '', 80),
    description: pick('description', existing ? existing.description : '', 2000),
    image: pick('image', existing ? existing.image : '', 300),
    sortOrder: payload.sortOrder !== undefined
      ? Math.max(0, Math.min(999, Number(payload.sortOrder) || 0))
      : (existing ? existing.sort_order : 0),
    active: payload.active !== undefined
      ? (payload.active ? 1 : 0)
      : (existing ? existing.active : 1),
  };
}
async function handleServicesApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/services') {
    const wantAll = url.searchParams.get('all') === '1';
    if (wantAll && !requireAdmin(req, res)) return;
    const rows = wantAll
      ? db.prepare('SELECT * FROM services ORDER BY category, sort_order, id').all()
      : db.prepare('SELECT * FROM services WHERE active = 1 ORDER BY category, sort_order, id').all();
    return sendJson(res, 200, rows.map(serviceToJson));
  }
  if (req.method === 'POST' && url.pathname === '/api/services') {
    if (!requireAdmin(req, res)) return;
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const s = cleanService(payload, null);
    if (!s.title) return sendError(res, 400, 'Service title is required.');
    if (!['Core', 'Seasonal'].includes(s.category)) {
      return sendError(res, 400, 'Category must be Core or Seasonal.');
    }
    const info = db.prepare(
      'INSERT INTO services (title, category, tag, description, image, sort_order, active) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(s.title, s.category, s.tag, s.description, s.image, s.sortOrder, s.active);
    const saved = db.prepare('SELECT * FROM services WHERE id = ?').get(Number(info.lastInsertRowid));
    return sendJson(res, 201, serviceToJson(saved));
  }
  const match = url.pathname.match(/^\/api\/services\/(\d+)$/);
  if (match && (req.method === 'PATCH' || req.method === 'DELETE')) {
    if (!requireAdmin(req, res)) return;
    const existing = db.prepare('SELECT * FROM services WHERE id = ?').get(Number(match[1]));
    if (!existing) return sendError(res, 404, 'No service with id ' + match[1]);
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM services WHERE id = ?').run(existing.id);
      return sendJson(res, 200, { deleted: true, id: existing.id });
    }
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const s = cleanService(payload, existing);
    if (!s.title) return sendError(res, 400, 'Service title is required.');
    if (!['Core', 'Seasonal'].includes(s.category)) {
      return sendError(res, 400, 'Category must be Core or Seasonal.');
    }
    db.prepare(
      'UPDATE services SET title = ?, category = ?, tag = ?, description = ?, image = ?, ' +
      'sort_order = ?, active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(s.title, s.category, s.tag, s.description, s.image, s.sortOrder, s.active, existing.id);
    const saved = db.prepare('SELECT * FROM services WHERE id = ?').get(existing.id);
    return sendJson(res, 200, serviceToJson(saved));
  }
  return sendError(res, 404, 'Unknown services route: ' + req.method + ' ' + url.pathname);
}

// ---------- admin CRUD extras: dashboard, manual quote create, quote read/delete ----------
async function handleAdminApi(req, res, url) {
  if (!requireAdmin(req, res)) return;

  if (req.method === 'GET' && url.pathname === '/api/admin/stats') {
    const count = (sql) => db.prepare(sql).get().n;
    return sendJson(res, 200, {
      totalQuotes: count('SELECT COUNT(*) AS n FROM quote_requests'),
      newQuotes: count("SELECT COUNT(*) AS n FROM quote_requests WHERE status = 'New'"),
      openChats: count("SELECT COUNT(*) AS n FROM chat_conversations WHERE status = 'Open'"),
      unreadChats: count('SELECT COALESCE(SUM(unread_for_staff), 0) AS n FROM chat_conversations'),
      totalServices: count('SELECT COUNT(*) AS n FROM services'),
      activeServices: count('SELECT COUNT(*) AS n FROM services WHERE active = 1'),
    });
  }

  // Admin creates a quote request manually (e.g. a phone call).
  if (req.method === 'POST' && url.pathname === '/api/admin/quotes') {
    const payload = await readJsonBody(req);
    if (!payload) return sendError(res, 400, 'Body must be JSON');
    const name = String(payload.name || '').trim().slice(0, 120);
    const phone = String(payload.phone || '').trim().slice(0, 60);
    const email = String(payload.email || '').trim().slice(0, 160);
    const service = String(payload.service || '').trim().slice(0, 120);
    const town = String(payload.town || '').trim().slice(0, 120);
    const details = String(payload.details || '').trim().slice(0, 4000);
    const status = STATUSES.includes(payload.status) ? payload.status : 'New';
    if (!name || !phone || !service || !details) {
      return sendError(res, 400, 'Name, phone, service and details are all required.');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendError(res, 400, 'That email address does not look right.');
    }
    const info = db.prepare(
      'INSERT INTO quote_requests (name, phone, email, service, town, details, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(name, phone, email, service, town, details, status);
    const saved = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(Number(info.lastInsertRowid));
    return sendJson(res, 201, rowToJson(saved));
  }

  const quoteMatch = url.pathname.match(/^\/api\/admin\/quotes\/(\d+)$/);
  if (quoteMatch && req.method === 'GET') {
    const row = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(Number(quoteMatch[1]));
    if (!row) return sendError(res, 404, 'No quote request with id ' + quoteMatch[1]);
    return sendJson(res, 200, rowToJson(row));
  }
  if (quoteMatch && req.method === 'DELETE') {
    const row = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(Number(quoteMatch[1]));
    if (!row) return sendError(res, 404, 'No quote request with id ' + quoteMatch[1]);
    db.prepare('DELETE FROM quote_requests WHERE id = ?').run(row.id);
    return sendJson(res, 200, { deleted: true, id: row.id });
  }

  return sendError(res, 404, 'Unknown admin route: ' + req.method + ' ' + url.pathname);
}

// ---------- static files ----------
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  // Admin page needs login; login page sends logged-in staff to admin.
  if (rel === '/admin.html' && !currentAdmin(req)) {
    res.writeHead(302, { Location: '/login.html' });
    return res.end();
  }
  if (rel === '/login.html' && currentAdmin(req)) {
    res.writeHead(302, { Location: '/admin.html' });
    return res.end();
  }
  // Uploaded photos live under /uploads/
  let filePath;
  if (rel.startsWith('/uploads/')) {
    filePath = path.join(UPLOAD_DIR, path.basename(rel));
  } else {
    // Only public website files are served. Backend and database
    // folders (server/, db/) and project files are never served.
    const isPublic =
      rel === '/index.html' || rel === '/admin.html' || rel === '/login.html' ||
      rel === '/forgot-password.html' || rel === '/reset-password.html' ||
      rel.startsWith('/css/') || rel.startsWith('/js/') ||
      rel.startsWith('/assets/');
    if (!isPublic) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found: ' + rel); }
    filePath = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found: ' + rel); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/auth/')) return await handleAuthApi(req, res, url);
    if (url.pathname.startsWith('/api/chat/')) return await handleChatApi(req, res, url);
    if (url.pathname.startsWith('/api/services')) return await handleServicesApi(req, res, url);
    if (url.pathname.startsWith('/api/admin/')) return await handleAdminApi(req, res, url);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendError(res, 500, 'Server error: ' + err.message);
  }
});

server.listen(PORT, () => {
  console.log('IBSS website running at http://localhost:' + PORT);
  console.log('Public site:  http://localhost:' + PORT + '/');
  console.log('Staff inbox:  http://localhost:' + PORT + '/admin.html');
  console.log('Live chat:    chat bubble on the website, replies in the staff inbox page');
  console.log('Admin login:  http://localhost:' + PORT + '/login.html  (username: ' + ADMIN_USERNAME + ')');
  if (USING_TEMPORARY_PASSWORD) {
    console.log('');
    console.log('  ADMIN TEMPORARY PASSWORD (only shown here, changes every restart):');
    console.log('    Username: ' + ADMIN_USERNAME);
    console.log('    Password: ' + ADMIN_PASSWORD);
    console.log('  For a permanent password, copy .env.example to .env,');
    console.log('  set ADMIN_PASSWORD to your own password, and restart.');
    console.log('  Never upload your real .env file to GitHub.');
    console.log('');
  }
  console.log('Database:     ' + DB_PATH);
  console.log('Auto SMS:     ' + (twilioConfigured ? 'Twilio configured — replies by text are sent automatically' : 'not configured — "Send by Text" opens your SMS app instead (see README)'));
  console.log('Auto email:   ' + (smtpConfigured ? 'SMTP configured — replies by email are sent automatically' : 'not configured — "Send by Email" opens your email app instead (see README)'));
});
