# Putting Holdfast online

There are two ways to put Holdfast online:

- **A free demo on Vercel**: the whole app runs in each visitor's browser. Best for showing the project.
- **The full version** with the backend (accounts, email, database): needs a host with a disk.

## Just showing the project? Use Vercel (free, 5 minutes)

If you only want a live link for your portfolio, you don't need a server at all. Holdfast's frontend has a **browser demo mode**: the same rules engine (`public/core.js`) runs inside each visitor's browser and saves to their browser's storage. The included `vercel.json` publishes just the `public` folder, after filling in your site's address for search engines and link previews.

1. Sign up at **vercel.com** with your GitHub account (the free Hobby plan is enough).
2. Click **Add New → Project**, import `holdfast`, and click **Deploy**. There's nothing to change: `vercel.json` already says how to build the site and which folder to publish.
3. Your site is live at `https://holdfast-xxxx.vercel.app`. Every push to `main` redeploys it.
4. Optional, to see how many people visit: open the project's **Analytics** tab in Vercel and click **Enable**, then redeploy. Visits are counted only for people who choose "Allow" on the cookie notice.
5. Optional, to show a contact email in the footer, privacy policy and terms: under **Settings → Environment Variables**, add `CONTACT_EMAIL` with your address, then redeploy. Until then the contact link points to the GitHub page.
6. Optional, to switch on **Continue with Google** on the demo (about 10 minutes):
   1. Go to **https://console.cloud.google.com**, sign in, and create a project called `Holdfast` (project picker at the top → **New project**).
   2. Open **Google Auth Platform → Branding** (older screens call it **APIs & Services → OAuth consent screen**). Choose **External**, enter the app name `Holdfast` and your email, and save. Then, under **Audience**, click **Publish app** so anyone with a Google account can sign in. While it stays in "Testing", only the test users you list can.
   3. Open **Google Auth Platform → Clients** (or **APIs & Services → Credentials**) → **Create client** → **Web application**. Under **Authorized JavaScript origins** add your site's address exactly, for example `https://holdfast-xxxx.vercel.app`, with no `/` at the end. Leave the redirect URIs empty. Click **Create** and copy the **Client ID**. It ends in `.apps.googleusercontent.com`.
   4. In Vercel, open **Settings → Environment Variables**, add `GOOGLE_CLIENT_ID` with that ID, then redeploy.

   The client ID is public, so it is safe in Vercel's settings. The demo never needs the client *secret*; don't put it anywhere. In the demo, Google confirms who the person is, the page checks Google's signature, and the account is saved in that visitor's browser like every other demo account.

If you add your own domain later, Vercel uses it automatically for the sitemap and link previews. To force a particular address, add `SITE_URL` (for example `https://holdfast.yourname.com`) the same way.

What visitors get: the full app with demo accounts, the demo clock and every escrow rule. What they don't get: real sign-ups shared between people, emails, Google sign-in, file storage or PDFs from the server, because those need the backend. Each visitor's data stays in their own browser, and the **Reset demo** button clears it.

Vercel can't run the full backend as it is: Vercel runs code as short-lived functions without a disk that keeps files, and Holdfast's database is a file. When you want real users, use one of the hosts below; the code is ready for them.

---

## The full version

The backend is one Node.js program with no packages to install. It needs three things from a host:

1. **Node.js 22 or newer** (or Docker)
2. **A disk that survives restarts** for the `data` folder (database, uploaded files, backups, logs)
3. **HTTPS** (most hosts add it for you)

Payments are still practice money. Keep `PRACTICE_MONEY=true` until a licensed escrow partner is connected (see the [README](../README.md#status)).

---

## Step 1: get the settings ready

Copy `.env.example` to `.env` (or type the same values into your host's "Environment variables" screen). For a real launch, set at least:

| Setting | Value |
|---|---|
| `PUBLIC_URL` | Your address, e.g. `https://holdfast.yourname.com` (must start with `https://`). On Render and Railway it defaults to the address they give you. |
| `DEMO_MODE` | `false` (this is automatic once PUBLIC_URL is a real address; it turns off demo accounts, the demo clock and the on-screen mailbox) |
| `ADMIN_EMAILS` | Your email. Sign up with it and you get the Admin console. |
| `CONTACT_EMAIL` | The address visitors can write to. Shown in the footer, privacy policy and terms. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | From your email provider (below) |
| `DATA_DIR` | The path of the persistent disk, e.g. `/data` |
| `TRUST_PROXY` | `true` behind one proxy of your own, such as Caddy or Nginx (set automatically on Render and Railway). If two of your own proxies sit in front, use `2`. Holdfast then reads the visitor's address from the part of the request your proxy wrote, never from what the visitor sent |

Optional: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` ([SETUP.md](SETUP.md#turn-on-google-sign-in-optional-about-10-minutes); set the redirect URI to `PUBLIC_URL` + `/auth/google/callback`), `ANTHROPIC_API_KEY` for AI dispute summaries, `ALERT_WEBHOOK_URL` for error alerts.

### Email provider

Any SMTP service works. Two easy choices:

- **Brevo** (free tier): Settings → SMTP & API → create an SMTP key. Use `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, your Brevo login as `SMTP_USER`, the key as `SMTP_PASS`. Verify your sender address or domain in Brevo.
- **Gmail** (for small tests only): turn on 2-step verification, create an **app password**, then `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, your Gmail address and the app password.

For a real domain, add the SPF and DKIM records your provider shows you, or emails will land in spam.

---

## Step 2: choose a host

**Which host?** Holdfast keeps its database in a file, so it needs a host with a persistent disk; free tiers that wipe the disk on every restart won't work. Prices below were checked in November 2026 and change often, so confirm on each site.

| Host | Cost to start | Good for |
|---|---|---|
| **Render** | about $7/month (Starter instance) + $0.25 per GB of disk | The easiest: the included `deploy/render.yaml` sets everything up, HTTPS included |
| **Railway** | Hobby plan, $5/month minimum, which counts towards usage; volumes about $0.15 per GB | Cheapest of the easy options for a small site |
| **Your own Linux server** | from about $4–6/month, or free cloud credit | Full control; more setup |

All of them ask for a payment card. An Indian debit card works if online international payments are switched on in your bank app.

### Option A: Render (recommended, about 15 minutes)

The repository includes a `deploy/render.yaml` Blueprint, so Render reads the settings from it.

1. Sign up at **render.com** with your GitHub account and allow it to see the `holdfast` repository.
2. Click **New → Blueprint**, pick `holdfast`, set **Blueprint Path** to `deploy/render.yaml`, and click **Apply**.
3. Render asks for the values marked in `deploy/render.yaml`:
   - `ADMIN_EMAILS`: the email you will sign up with (you get the Admin console).
   - `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`: from your email provider (Step 1).
   - `CONTACT_EMAIL`: the address visitors can write to. You can leave it empty and add it later.
4. Wait for the first deploy (a few minutes). Your site is live at `https://holdfast-xxxx.onrender.com`, with HTTPS and demo mode off.
5. Optional: under **Environment**, add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and in Google Cloud add `https://your-address/auth/google/callback` as a redirect URI.
6. Optional: under **Settings → Custom Domains**, add your own domain, then set `PUBLIC_URL` to it.

What the Blueprint sets: Node 22, the Singapore region, a 1 GB disk at `/var/data` for the database and uploads, the health check at `/api/healthz`, and automatic redeploys after each push once the GitHub tests pass. With a disk attached, each redeploy takes the site offline for a few seconds; that is normal.

### Option B: Railway

1. Sign up at **railway.com** with GitHub, choose the Hobby plan, then **New Project → Deploy from GitHub repo → holdfast**. Railway sees a Node.js app and runs `npm start`.
2. Right-click the service → **Attach volume**, mount path `/data`.
3. Under **Variables**, add `DATA_DIR=/data`, `ADMIN_EMAILS` and the `SMTP_…` settings from Step 1.
4. Under **Settings → Networking**, click **Generate Domain**. Holdfast picks up that address by itself.

### Option C: your own server (any Linux VPS)

```bash
# 1. Install Node.js 22 and Caddy (Ubuntu example)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs caddy
# optional virus scanning of uploads:
sudo apt install -y clamav clamav-daemon && sudo systemctl enable --now clamav-daemon

# 2. Get the code, create /opt/holdfast/.env, then:
sudo git clone https://github.com/shandi1ya/holdfast.git /opt/holdfast
sudo useradd -r -s /usr/sbin/nologin holdfast && sudo mkdir -p /var/lib/holdfast && sudo chown holdfast /var/lib/holdfast
```

`/etc/systemd/system/holdfast.service`:

```ini
[Unit]
Description=Holdfast
After=network.target

[Service]
User=holdfast
WorkingDirectory=/opt/holdfast
Environment=DATA_DIR=/var/lib/holdfast TRUST_PROXY=true
ExecStart=/usr/bin/node server/index.js
Restart=always

[Install]
WantedBy=multi-user.target
```

`/etc/caddy/Caddyfile` (Caddy gets the HTTPS certificate automatically):

```
holdfast.yourname.com {
    reverse_proxy 127.0.0.1:3000
}
```

```bash
sudo systemctl enable --now holdfast && sudo systemctl reload caddy
```

### Option D: Docker

```bash
docker build -f deploy/Dockerfile -t holdfast .
docker run -d --name holdfast -p 3000:3000 --env-file .env -v holdfast-data:/data --restart unless-stopped holdfast
```

Put a proxy with HTTPS in front (Caddy as above, or your host's).

---

## Step 3: check it

1. Open `https://your-address/api/healthz`. It should show `"ok": true` and `"db": "sqlite"`.
2. Sign up with the email in `ADMIN_EMAILS`. The confirmation email should arrive; click it.
3. Look for **Admin** in the sidebar.
4. Read the server's start-up message (host logs). Lines starting with `!` are settings still worth fixing.
5. On your computer, in the Holdfast folder, run `npm run security -- --live https://your-address`. Fix anything marked ✗ ([SECURITY.md](../.github/SECURITY.md) explains each item).

## Looking after it

- **Backups:** one copy of the database a day in `data/backups` (the last 14 are kept). Copy that folder somewhere else from time to time (most hosts offer disk snapshots). Uploaded files are in `data/files`.
- **Restore:** stop the server, replace `data/holdfast.db` with a backup file (rename it to `holdfast.db`), start again.
- **Logs:** `data/logs/holdfast.log` (rotated at 5 MB). Set `ALERT_WEBHOOK_URL` to hear about errors in Slack, Discord or Teams.
- **Updates:** on Render and Railway, push to GitHub and the site redeploys by itself. On your own server, run `git pull` in `/opt/holdfast` and `sudo systemctl restart holdfast`. The `data` folder is kept; the database upgrades itself.
- **Scaling:** one server handles thousands of users. The database is a single file, so run one copy of the app, not several behind a load balancer.

## Launch checklist

- [ ] `npm run security -- --live https://your-address` shows no ✗
- [ ] `DEMO_MODE=false`
- [ ] `PUBLIC_URL` starts with `https://`
- [ ] Email arrives (sign-up confirmation, password reset)
- [ ] `ADMIN_EMAILS` set and the Admin console opens
- [ ] `CONTACT_EMAIL` set, and it shows at the bottom of the home page
- [ ] `/robots.txt` and `/sitemap.xml` show your real address, and a made-up address such as `/xyz` shows the page-not-found page
- [ ] `data` folder is on a persistent disk, and backups are copied off the server
- [ ] Google sign-in redirect URI matches `PUBLIC_URL/auth/google/callback` (if used)
- [ ] Terms of use and privacy policy (`public/terms.html`, `public/privacy.html`) reviewed by a lawyer. The ones included describe the prototype accurately but are not legal advice
- [ ] Wallet still says practice money until a licensed escrow partner is connected
