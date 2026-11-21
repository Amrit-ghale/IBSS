# IBSS Website — Frontend + Backend

A complete, runnable website for **IBSS**, a construction and interior
renovations business in Cochrane, Ontario.

- **Address:** 187B 2nd Ave, Cochrane, ON
- **Hours:** Monday–Friday, 7 AM–4 PM
- **Phone:** `123456789` — this is a **placeholder**. Replace it with the real
  number before the site goes live (search the `client/` folder for
  `123456789` and `tel:123456789`).
- **Services:** Interior Renovations, Maintenance & Repairs, Exterior Repairs,
  plus seasonal Snow Removal (winter) and Lawn Care (summer).
- **Serves:** Indigenous and non-Indigenous communities across Ontario,
  including remote and isolated locations. Service areas: Cochrane,
  Iroquois Falls, Timmins, Kapuskasing, Smooth Rock Falls, Hearst,
  plus travel across Ontario.

No email address, prices, reviews or testimonials have been invented —
none are on the site. Add them only when IBSS gives you the real ones.

## Changes in this version (Nov 21, 2026)

- **Fixed: quote success message was invisible in dark mode.**
  The old box kept a pale-green background but inherited the light
  body text in dark mode, so the words washed out. The box now has
  its own explicit colours in both modes: very dark green text
  (`#06382f`) on pale green (`#d9f2ec`) in light mode, and pale green
  text (`#d6f5ec`) on dark green (`#0b3d33`) in dark mode — both
  about 11:1 contrast. The error box was fixed the same way.
- **Added: reply to the client from the inbox.** "Send by Text",
  "Send by Email" and "Copy message" buttons, plus automatic
  sending if Twilio (SMS) or SMTP (email) is configured — see
  "Replying automatically" below. Without those, sending opens
  your SMS / email app with the message pre-filled.
- **Added: optional email field on the quote form**, so email
  replies are possible.

## What is inside

```
ibss-full-website-code/
  README.md                 — this file
  package.json              — start script (no dependencies to install)
  .gitignore                — keeps the database and uploaded photos out of git
  client/                   — FRONTEND (the website visitors see)
    index.html              — home page: hero, services, seasonal, gallery,
                              About, Why Choose IBSS, areas, How It Works,
                              seasonal checklist, FAQ, contact, quote form
    admin.html              — STAFF ONLY: Requests Inbox
    css/style.css           — all styling (light + dark mode, mobile menu)
    js/app.js               — quote form, mobile menu, "New" count badge
    js/admin.js             — inbox: load, filter, call, reply note, status
    assets/                 — 6 photos: office, interior, maintenance,
                              exterior, snow, lawn (from the IBSS site)
  server/                   — BACKEND (plain Node.js, zero dependencies)
    server.js               — web server + API (see "How the backend works")
    package.json            — backend start script
    uploads/                — created automatically; client photos land here
  db/
    schema.sql              — the database table (one table: quote_requests)
    ibss.db                 — created automatically on first run (git-ignored)
```

## How to run it (on your computer)

You need **Node.js 22 or newer** — nothing else to install.
Check with: `node --version`

```bash
cd ibss-full-website-code
node server/server.js
# or: npm start
```

You will see:

```
IBSS website running at http://localhost:3000
Public site:  http://localhost:3000/
Staff inbox:  http://localhost:3000/admin.html
```

- **Public site:** open http://localhost:3000/ in a browser.
- **Staff inbox:** open http://localhost:3000/admin.html in a browser.
- To stop the server, press `Ctrl+C` in the terminal.
- To run on a different port: `PORT=8080 node server/server.js`

The first run creates `db/ibss.db` (the database) automatically.
Your quote requests live in that one file — back it up if it matters.

## How the backend works (the short version)

There is one server, `server/server.js`. It does two jobs:

1. **It serves the website** — the files in `client/` (HTML, CSS, JS, photos).
2. **It is the API the quote form talks to:**

| What happens | How |
|---|---|
| Client sends the quote form | `POST /api/quotes` — saves name, phone, optional email, service, town, details, and the optional photo into the database |
| Inbox lists requests | `GET /api/quotes` — newest first; `GET /api/quotes?status=New` filters |
| Staff saves a note / changes status (no send) | `PATCH /api/quotes/:id` — saves a new `status` and `replyNote` |
| Staff sends a reply to the client | `POST /api/quotes/:id/send-reply` — `{ replyNote, via: "sms" \| "email" \| "copy" }` — records `reply_note`, `reply_sent_at`, `reply_sent_via`, and moves a New request to Contacted |

So the flow is: **quote form → `POST /api/quotes` → SQLite (`db/ibss.db`)
→ inbox page → `GET /api/quotes` → you see it, call, reply, change status.**

The inbox is part of the same site — there is no separate server to
"connect". If the form says it cannot send, the server is not running:
start it with `node server/server.js` and refresh the page.

### Database

One table, defined in `db/schema.sql`:

- `quote_requests` — `id, name, phone, email, service, town, details,
  photo_filename, status, reply_note, reply_sent_at, reply_sent_via,
  created_at, updated_at`
- `status` is always one of: `New`, `Contacted`, `Quoted`, `Done`
- `reply_sent_at` / `reply_sent_via` record when and how a reply was sent:
  `twilio-sms` (sent automatically by Twilio), `smtp-email` (sent automatically
  by SMTP), `sms-app` (opened your SMS app), `email-app` (opened your email
  app), `copy` (copied to clipboard). Empty means no reply has been sent yet.
- Photos a client uploads are saved as files in `server/uploads/`
  and only the filename is stored in the database.

You can look at the data with any SQLite tool, for example:
`sqlite3 db/ibss.db "SELECT id, name, phone, service, status FROM quote_requests;"`

## How to see and reply to a client (the inbox)

1. Start the server and open **http://localhost:3000/admin.html**
2. New requests appear at the top, marked **New**, with a New count
   in the page title area. Use the filter buttons: All / New /
   Contacted / Quoted / Done.
3. Each request shows the client's name, phone, email (if they gave
   one), service, town, date, what they wrote, and their photo if
   they uploaded one (click the filename to view it).
4. **Call them back:** tap/click their phone number — it is a
   `tel:` link, so on a phone it dials straight away.
5. **Write a reply:** type the message to the client in the
   "Reply message to the client" box.
6. **Send it — this is the part that reaches the client:**
   - **Send by Text (SMS)** — records the reply as sent. If Twilio
     is set up (below), the text is sent automatically. If not, your
     phone's SMS app opens with the message pre-filled to the
     client's number — press **Send** there to actually deliver it.
   - **Send by Email** — same idea, by email. Only works if the
     client gave an email address. If SMTP is set up (below), the
     email is sent automatically. If not, your email app opens with
     the message pre-filled — press **Send** there.
   - **Copy message** — copies the reply text so you can paste it
     into WhatsApp or anywhere else, and records it as sent.
   - **Save note only (does not send)** — saves the note in the
     inbox only. The client does **not** get this message.
   After sending, the request shows "Reply sent via … on …" and a
   New request moves to Contacted.
7. **Move it along:** click a **Mark: …** button — New → Contacted
   → Quoted → Done. The status saves immediately and the request
   moves to the right filter.
8. Click **Refresh** any time to check for new requests.

> **Important — no login yet:** anyone who can open `admin.html`
> on your computer or server can see the requests. Do not put this
> on the public internet as-is. Run it on your own computer, or on
> a private server, or add a password first (see below).

## Replying automatically — Twilio SMS and SMTP email (optional)

Without any setup, replies work through your own SMS / email app
(see above) — that costs nothing and needs no account. That is the
default, and the inbox never claims a client got a message that was
not actually sent.

If you want replies to go out automatically from the server, set
these environment variables **before** starting the server
(no keys are stored in the code — never paste a key into a file
that gets shared):

### Automatic text messages — Twilio (paid, per-message)

You need a Twilio account, a Twilio phone number, and your
Account SID + Auth Token from the Twilio console. Twilio charges
a small amount per text (check their pricing page first).

```bash
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx \
TWILIO_AUTH_TOKEN=your_auth_token \
TWILIO_FROM_NUMBER=+17055550100 \
node server/server.js
```

- `TWILIO_FROM_NUMBER` must be a Twilio number you own, in +1… format.
- Client numbers are sent in +1 format automatically (a 10-digit
  Canadian/US number becomes +1…).
- If Twilio refuses the message (wrong number, no credit, bad key),
  the server returns an error and the reply is **not** recorded as
  sent — use the SMS app button instead.
- On a Mac, put the three lines in the terminal before `node …`
  (or add them to a `.env` file only if you also add dotenv — this
  package does not read `.env` files, so shell variables are the way).

### Automatic email — SMTP

You need an email account that allows SMTP sending (for example a
Gmail app password, or your email provider's SMTP settings).
Never use your normal email password — use an app-specific password
if your provider offers one.

```bash
SMTP_HOST=smtp.gmail.com SMTP_PORT=587 \
SMTP_USER=you@example.com SMTP_PASS=your_app_password \
SMTP_FROM=you@example.com \
node server/server.js
```

- `SMTP_HOST` / `SMTP_PORT`: your provider's SMTP server
  (Gmail is `smtp.gmail.com`, port `587` with STARTTLS).
- `SMTP_USER` / `SMTP_PASS`: the login for that mailbox.
- `SMTP_FROM`: the address the reply comes from (usually the same
  as `SMTP_USER`).
- If SMTP is not set, "Send by Email" opens your email app instead.
- If SMTP is set but the send fails, the reply is **not** recorded
  as sent — use the email app button instead.

When the server starts it prints whether auto SMS / auto email are
configured, so you can see at a glance which way replies will go.

## Photo upload — what is included

Yes, it is included, unlike the earlier static version:

- The quote form has a **"Photo of the job (optional)"** file field.
- When a client picks a photo and sends the form, the file is uploaded
  to the server and saved in `server/uploads/` (e.g.
  `1732212345678-driveway.jpg`), and the filename is stored with the
  request. The inbox shows a link to view it.
- Limit: one photo per request, max 10 MB, images only in the form
  (`accept="image/*"`). The server does not resize or check the file
  contents — only the extension/name is cleaned up.

## How to deploy it (put it online)

This package is built for **running on one computer or one small
server** (a VPS, or a computer at the office that stays on). It is
not a one-click static host, because the backend needs to keep
running to save requests.

Simplest real option:

1. Copy this folder to the server/computer.
2. Install Node.js 22+ on it.
3. Run `node server/server.js` (use a process manager such as
   `pm2` or `systemd` so it restarts if the machine reboots).
4. Point your domain (for example `ibss.ca`) at that server.
   If you do not have a domain yet, the site works at the server's
   address, e.g. `http://YOUR-SERVER:3000/`.

Do **not** upload this to a static-only host (GitHub Pages, plain
Cloudflare Pages) and expect the form to work — those hosts cannot
run the Node backend, so the form would fail and requests would
not be saved. The public site alone (just `client/`) can go on a
static host, but then the quote form needs the backend URL.

## Keeping the inbox private

Before putting this on the internet, add one of these:

- **Easiest:** only run it on a computer you control, and do not
  open port 3000 to the internet. Open `admin.html` on that
  computer only.
- **Better:** put the whole site behind a password, a VPN, or a
  host that offers simple login protection, and keep `admin.html`
  behind it.
- **Best for later:** add a real login to `server.js` (username +
  password, sessions) and email/SMS notifications when a new
  request arrives. That is a small extra job — ask for it when
  you are ready.

## Changing the placeholder phone number

Search the `client/` folder for `123456789` and replace it with the
real number — in the header/hero call buttons, the contact card,
the footer, and the error message in `js/app.js`. Keep the
`tel:` version with no spaces or dashes, e.g. `tel:7052715267`.

## What is NOT in this package (gaps, stated plainly)

- **No login/password on the inbox** — see above.
- **No automatic text/email unless you set it up** — replies are
  sent through your SMS / email app by default. Automatic sending
  needs a Twilio account (text) or SMTP details (email) — see
  "Replying automatically" above. No provider is configured by
  default, and no credentials are in the code.
- **No email or text notifications for new requests** — a new request
  only appears in the inbox; nobody is emailed. You have to open
  the inbox to see it.
- **No online payments, no booking calendar, no prices** — none were
  provided, so none were invented.
- **No testimonials or team names/photos** — the site says so honestly
  where those sections are, instead of making them up.
- **Photos are stored as files on the server**, not in the database,
  and are not resized. If the server is lost without a backup, the
  photos and the `db/ibss.db` file go with it — back both up.
