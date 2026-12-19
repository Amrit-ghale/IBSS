# IBSS Website — Professional Version

Website for **IBSS**, Cochrane, Ontario — renovations, maintenance,
exterior repairs, snow removal and lawn care.

- Address: 187B 2nd Ave, Cochrane, ON
- Hours: Monday–Friday, 7 AM–4 PM
- Phone: `123456789` — **placeholder**. Replace it with the real number
  before the site goes live. Search the whole folder for `123456789`.

## What is professional in this version

- **New professional theme** — deep navy + amber, modern spacing,
  sticky header, strong hero, cards with hover, clean forms.
- **Admin login system** — staff must log in to open the dashboard.
  Quote requests, live chat and services are protected by the server.
- **Admin dashboard** — stat cards, tabs, search and filters.
- **Full CRUD in admin** (Create, Read, Update, Delete):
  - **Quote Requests** — add manually, read/search, edit every field,
    change status, reply by text/email, delete.
  - **Services** — add, edit, turn on/off, delete. Active services
    show on the website right away.
  - **Live Chat** — read conversations, reply, close/reopen, delete.
- **Live chat** — visitor chat bubble on the website, staff replies
  in the dashboard.

## Admin login

Open the admin page and you will be sent to the login page:

- Login page: `login.html`
- Dashboard: `admin.html` (login required)
- **First login — Username:** `admin`
- **First login — Password:** `IBSS@2026`

> **Change the password before going live.** Copy `.env.example` to a
> new file named `.env` in the project root and set your own:
>
> ```text
> ADMIN_USERNAME=admin
> ADMIN_PASSWORD=your-strong-password-here
> ```
>
> `.env` is in `.gitignore`, so GitHub will not upload your password.
> Restart the server after changing it. Sessions last 8 hours.
> After 10 wrong login tries from the same computer, login is blocked
> for 15 minutes.

## Folder structure

The main page is **outside, at the top**. Everything else has its own folder.

```text
ibss-website/
├── index.html          ← MAIN PAGE (home page)
├── login.html          ← Admin login page
├── admin.html          ← Admin dashboard (login required)
├── css/
│   ├── style.css       ← Website theme (colours, layout, design)
│   ├── chat.css        ← Live chat design
│   └── admin.css       ← Dashboard + login design
├── js/
│   ├── app.js          ← Home page: services from admin, quote form
│   ├── chat.js         ← Live chat: visitor side
│   ├── login.js        ← Admin login behaviour
│   ├── admin.js        ← Dashboard: stats, quote CRUD, services CRUD
│   └── admin-chat.js   ← Live chat: staff side
├── assets/
│   └── images/         ← All photos
├── server/
│   ├── server.js       ← Backend: login, CRUD APIs, chat, quote API
│   └── uploads/        ← Client photos (not saved to GitHub)
├── db/
│   └── schema.sql      ← Database tables
├── .env.example        ← Copy to .env to set admin password
├── package.json
├── .gitignore
└── README.md
```

### Where do I update what?

| I want to change… | Edit this file |
|---|---|
| Website words / headings | `index.html` |
| Website theme / colours | `css/style.css` (top: `--navy`, `--amber`) |
| Dashboard / login design | `css/admin.css` |
| Live chat design | `css/chat.css` |
| Services on the website | **Admin dashboard → Services tab** (no code needed) |
| Quote requests | **Admin dashboard → Quote Requests tab** |
| Live chat replies | **Admin dashboard → Live Chat tab** |
| Admin username / password | `.env` file (see “Admin login” above) |
| Backend / APIs / login logic | `server/server.js` |
| Database tables | `db/schema.sql` |

## How to run it on your computer

You need **Node.js 22 or newer**. Nothing else to install.

```bash
cd ibss-website
node server/server.js
```

Then open in Chrome:

- Website: http://localhost:3000/
- Admin login: http://localhost:3000/login.html
- Dashboard: http://localhost:3000/admin.html (after login)

Stop the server with `Ctrl+C`. The database `db/ibss.db` is created
automatically on first run and is **not** uploaded to GitHub.

## CRUD — how it works in admin

CRUD means **Create, Read, Update, Delete**.

**Quote Requests tab**
- **Create:** “+ Add Request Manually” (for phone/in-person requests)
- **Read:** list, search, filter by status
- **Update:** Edit button, status buttons, reply note, Send by Text/Email
- **Delete:** Delete button (asks to confirm first)

**Services tab**
- **Create:** “+ Add Service”
- **Read:** list of all services, active and inactive
- **Update:** Edit, or Turn Off / Turn On
- **Delete:** Delete button (asks to confirm first)
- Active services appear on the home page automatically.
  Description: one bullet point per line.

**Live Chat tab**
- **Read:** conversation list + messages, auto-updates every few seconds
- **Update:** reply, Close Chat / Reopen Chat
- **Delete:** Delete Chat button

## Live chat

Visitor: tap **Chat with IBSS** (bottom right), write name + message.
Staff: log in, open **Live Chat** tab, pick a conversation, reply.
The visitor sees the reply within a few seconds.

## How to update it in GitHub

Replace the files in your GitHub repo folder with the files inside the
new zip — keep your hidden `.git` folder — then:

```bash
git add -A
git commit -m "Professional theme, admin login and CRUD"
git push
```

Or on github.com: **Add file → Upload files**, drag everything inside
the `ibss-website` folder in, then **Commit changes**.
Do not upload the zip itself, and never upload your real `.env`.

### GitHub Pages note

GitHub Pages can show the website files, but it cannot run
`server/server.js`. So on GitHub Pages alone, admin login, CRUD,
live chat and quote saving will not work — those need a server
running Node.js. The home page still shows its built-in service
cards as a fallback.

## Languages used

- **HTML** — page structure (`index.html`, `login.html`, `admin.html`)
- **CSS** — theme and design (`css/`)
- **JavaScript** — frontend (`js/`) and backend (`server/server.js`, Node.js)
- **SQLite** — database (`db/`)
