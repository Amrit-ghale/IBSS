/**
 * IBSS website backend — plain Node.js, zero dependencies.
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
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = ROOT; // index.html is at the project root (outside any folder)
const DB_DIR = path.join(ROOT, 'db');
const DB_PATH = path.join(DB_DIR, 'ibss.db');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB — enough for one phone photo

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
  // GET /api/quotes[?status=New]
  if (req.method === 'GET' && url.pathname === '/api/quotes') {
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
    const id = Number(patchMatch[1]);
    const existing = db.prepare('SELECT * FROM quote_requests WHERE id = ?').get(id);
    if (!existing) return sendError(res, 404, 'No quote request with id ' + id);
    let body;
    try { body = await readBody(req); } catch (e) { return sendError(res, 413, e.message); }
    let patch;
    try { patch = JSON.parse(body.toString('utf8') || '{}'); }
    catch { return sendError(res, 400, 'Body must be JSON: {"status": "...", "replyNote": "..."}'); }
    const status = patch.status !== undefined ? String(patch.status) : existing.status;
    const replyNote = patch.replyNote !== undefined ? String(patch.replyNote) : existing.reply_note;
    if (!STATUSES.includes(status)) return sendError(res, 400, 'Unknown status. Use: ' + STATUSES.join(', '));
    db.prepare('UPDATE quote_requests SET status = ?, reply_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(status, replyNote, id);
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

// ---------- static files ----------
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  // Uploaded photos live under /uploads/
  let filePath;
  if (rel.startsWith('/uploads/')) {
    filePath = path.join(UPLOAD_DIR, path.basename(rel));
  } else {
    // Only public website files are served. Backend and database
    // folders (server/, db/) and project files are never served.
    const isPublic =
      rel === '/index.html' || rel === '/admin.html' ||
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
  console.log('Database:     ' + DB_PATH);
  console.log('Auto SMS:     ' + (twilioConfigured ? 'Twilio configured — replies by text are sent automatically' : 'not configured — "Send by Text" opens your SMS app instead (see README)'));
  console.log('Auto email:   ' + (smtpConfigured ? 'SMTP configured — replies by email are sent automatically' : 'not configured — "Send by Email" opens your email app instead (see README)'));
});
