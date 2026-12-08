<h1><img src="public/notebook-icon-v3.svg" width="40" height="40" align="absmiddle" alt="Notebook icon">&nbsp;Notebook</h1>

A private, installable notebook built with React, Cloudflare Workers, and Cloudflare D1. It runs independently of ChatGPT or OpenAI and synchronizes notes between devices through one Cloudflare-hosted database.

## Features

- Topics, notecards, and sticky notes
- Drag-and-drop topic organization
- Cloud synchronization through D1
- Email-code access through Cloudflare Access
- Installable as an app on desktop, iPhone, and Android
- JSON backup and restore page

## Requirements

- A Cloudflare account
- Node.js 22.13 or newer
- npm

Check your Node.js version:

```bash
node --version
```

## Install the project

Clone the repository, open a terminal in its folder, and install the dependencies:

```bash
npm install
```

Sign in to Cloudflare:

```bash
npx wrangler login
```

## Configure the D1 database

If this project is already connected to your existing D1 database, keep the current `database_id` in `wrangler.jsonc` and skip database creation.

For a completely new deployment, create a database:

```bash
npx wrangler d1 create notebook-db
```

Copy the returned `database_id` into the D1 entry in `wrangler.jsonc`. Keep the binding name as `DB`:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "notebook-db",
    "database_id": "YOUR-DATABASE-ID",
    "migrations_dir": "migrations"
  }
]
```

Create the local tables:

```bash
npm run db:local
```

Create the tables in the deployed database:

```bash
npm run db:remote
```

Migrations are safe to keep in Git. The actual notebook contents stored in D1 are not included in the repository.

## Configure local variables

Create a file named `.dev.vars` beside `package.json` and `wrangler.jsonc`:

```env
ALLOWED_EMAIL="you@example.com"
DEV_USER_EMAIL="you@example.com"
```

Use the same address you intend to allow through Cloudflare Access. The `.dev.vars` file is ignored by Git and must not be committed.

Do not place personal email addresses, passwords, tokens, or API keys in `wrangler.jsonc` when publishing the repository.

## Run locally

```bash
npm run dev
```

Open the local URL printed in the terminal. Local development uses `DEV_USER_EMAIL`, so Cloudflare Access is not required on localhost.

## Deploy

```bash
npm run deploy
```

Wrangler will print an address resembling:

```text
https://notebook-app.YOUR-SUBDOMAIN.workers.dev
```

### Configure the production email

For an existing deployment that already has an `ALLOWED_EMAIL` variable in the Cloudflare dashboard, it can remain as-is.

For a new deployment, add `ALLOWED_EMAIL` under:

**Workers & Pages → notebook-app → Settings → Variables and Secrets**

Use the exact email address permitted by the Cloudflare Access policy. A secret is recommended for keeping the value hidden in the dashboard, although an email address is not an authentication credential.

You can create the secret from the terminal when no variable with that name already exists:

```bash
npx wrangler secret put ALLOWED_EMAIL
```

Cloudflare cannot create a secret named `ALLOWED_EMAIL` while a regular variable with that same name already exists. There is no need to convert a working existing variable solely for this project.

## Protect the notebook with Cloudflare Access

Complete this before storing private notes.

1. Open **Cloudflare Zero Trust**.
2. Go to **Integrations → Identity providers**.
3. Add **One-time PIN** if it is not already listed.
4. Go to **Access controls → Applications** and create an application.
5. Choose **Worker**, then **Self-hosted private**.
6. Select `notebook-app` with the destination type **Worker production and preview URLs**.
7. Name the application `Notebook` and set its session duration to **1 month**.
8. Add an **Allow** policy whose Include rule is **Emails** with only your exact email address.
9. Under the application's login methods, select **One-time PIN**. Instant authentication may be enabled when it is the only login method.
10. Leave Cloudflare One Client/WARP authentication off unless you intentionally use it.
11. Save the application.

Test the deployed URL in a private or incognito window. It should request your email address and send a one-time code. Cloudflare intentionally displays a generic “code sent” message even for addresses that are not allowed, so verify the email in the Allow policy exactly if no message arrives.

## Install it like an app

### iPhone or iPad

1. Open the deployed URL in Safari.
2. Tap **Share**.
3. Choose **Add to Home Screen**.
4. Enable **Open as Web App**, if shown.
5. Tap **Add**.

### Android

1. Open the deployed URL in Chrome.
2. Open the three-dot menu.
3. Choose **Install app** or **Add to Home screen**.

### Windows or macOS

Open the deployed URL in Chrome or Edge and choose the browser's **Install app** option.

Every installed copy connects to the same D1 database, so notes synchronize between devices when online.

## Backup and restore

Open the backup page at:

```text
https://YOUR-WORKER-URL/backup
```

- **Export JSON** downloads a complete notebook backup.
- **Import JSON** replaces the current notebook data for the signed-in email address.

Keep exported backups somewhere private because they contain the text of your notes.

## Useful commands

```bash
npm run dev          # Start local development
npm run typecheck    # Check TypeScript
npm run cf-typegen   # Regenerate Cloudflare binding types
npm run build        # Create a production build
npm run deploy       # Build and deploy to Cloudflare
npm run db:local     # Apply migrations to the local D1 database
npm run db:remote    # Apply migrations to the deployed D1 database
```

## Publishing to GitHub

Before committing, verify that local variables are ignored:

```bash
git check-ignore .dev.vars
git ls-files .dev.vars
```

The first command should print `.dev.vars`. The second command should print nothing.

Keep these out of Git:

```gitignore
node_modules/
dist/
.vite/
.wrangler/
.dev.vars
.dev.vars.*
.env
.env.*
*.log
*.tsbuildinfo
.DS_Store
Thumbs.db
```

Commit the application source, migrations, `wrangler.jsonc`, `package.json`, and `package-lock.json`.

## Troubleshooting

### `ERESOLVE` during `npm install`

Use the dependency versions included in `package.json` and run:

```bash
npm install
```

Do not add `@cloudflare/workers-types`; this project uses `wrangler types` instead.

### Unsupported compatibility date

Keep the `compatibility_date` in `wrangler.jsonc` at a date supported by the installed Wrangler/runtime version, or update Wrangler before choosing a newer date.

### Database binding not found

The D1 binding is named `DB`, even though the database itself is named `notebook-db`:

```bash
npm run db:local
npm run db:remote
```

### `no such table: topics`

Apply the migrations to the appropriate database:

```bash
npm run db:local
npm run db:remote
```

### One-time code does not arrive

- Confirm One-time PIN is enabled under **Integrations → Identity providers**.
- Confirm the application permits One-time PIN as a login method.
- Confirm the Allow policy uses **Emails** with the exact address.
- Check spam for mail from `noreply@notify.cloudflare.com`.
- Request a fresh code; requesting another code invalidates the previous one.

### `Cloudflare Access sign-in required`

Confirm that the Worker production URL is included in the Access application's destinations and that the application has been saved.

### `This account is not allowed`

The authenticated Cloudflare Access email must exactly match the deployed `ALLOWED_EMAIL` value.

## Security notes

- Cloudflare Access is the login barrier for the deployed application.
- The Worker also compares the authenticated address with `ALLOWED_EMAIL`.
- The D1 database ID is not a password and does not grant database access by itself.
- Wrangler login credentials and local D1 state are stored under `.wrangler`, which is ignored by Git.
- Never commit `.dev.vars`, `.env` files, exported notebook backups, API tokens, or Cloudflare credentials.
