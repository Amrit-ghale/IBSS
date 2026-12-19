# IBSS Website

Website for **IBSS**, Cochrane, Ontario — renovations, maintenance,
exterior repairs, snow removal and lawn care.

- Address: 187B 2nd Ave, Cochrane, ON
- Hours: Monday–Friday, 7 AM–4 PM
- Phone: `123456789` — **placeholder**. Replace it with the real number
  before the site goes live. Search the whole folder for `123456789`.

## Folder structure

The main page is **outside, at the top** — this is what GitHub Pages
and browsers look for first. Everything else is in its own folder.

```text
ibss-website/
├── index.html          ← MAIN PAGE (home page — edit text here)
├── admin.html          ← Staff only: Requests Inbox page
├── css/
│   └── style.css       ← All colours, layout and design
├── js/
│   ├── app.js          ← Home page: quote form, mobile menu
│   └── admin.js        ← Inbox page: load, reply, change status
├── assets/
│   └── images/         ← All photos
│       ├── office.webp
│       ├── interior.jpg
│       ├── maintenance.webp
│       ├── exterior.jpg
│       ├── snow.webp
│       └── lawn.jpg
├── server/
│   ├── server.js       ← Backend (Node.js — serves the site + quote API)
│   └── uploads/        ← Client photos land here (not saved to GitHub)
├── db/
│   └── schema.sql      ← Database table definition
├── package.json        ← Start command: npm start
├── .gitignore          ← Files GitHub should NOT save
└── README.md           ← This file
```

### Where do I edit what?

| I want to change… | Edit this file |
|---|---|
| Words, headings, services, phone number | `index.html` |
| Colours, spacing, fonts, layout | `css/style.css` |
| Quote form behaviour | `js/app.js` |
| Inbox behaviour | `js/admin.js` |
| A photo | Replace the file in `assets/images/` (keep the same name) |
| Backend / saving quotes | `server/server.js` |

## How to run it on your computer

You need **Node.js 22 or newer**. Nothing else to install.

```bash
cd ibss-website
node server/server.js
```

Then open in Chrome:

- Website: http://localhost:3000/
- Staff inbox: http://localhost:3000/admin.html

Stop the server with `Ctrl+C`.

The quote form saves requests into `db/ibss.db` (created automatically
on first run). That file is private — it is in `.gitignore`, so GitHub
will not upload it.

## How to update it in GitHub

After you change any file:

```bash
git add .
git commit -m "Describe your change here"
git push
```

Example commit messages: `"Change phone number"`, `"Update services"`,
`"New office photo"`.

### GitHub Pages note

Because `index.html` is at the top, GitHub Pages can show the website
(HTML + CSS + JS + images). But GitHub Pages is **static only** — it
cannot run `server/server.js`, so on GitHub Pages the quote form and
the Requests Inbox will not save anything. For the form and inbox to
work live, the site needs a server that runs Node.js.

## Languages used

- **HTML** — page structure (`index.html`, `admin.html`)
- **CSS** — design (`css/style.css`)
- **JavaScript** — frontend behaviour (`js/`) and backend (`server/server.js`, Node.js)
- **SQLite** — database for quote requests (`db/`)
