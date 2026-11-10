# Putting Holdfast online

Holdfast is one Node.js program with no packages to install. It needs three things from a host:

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
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | From your email provider (below) |
| `DATA_DIR` | The path of the persistent disk, e.g. `/data` |
| `TRUST_PROXY` | `true` behind Caddy, Nginx or Fly (set automatically on Render and Railway) |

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
| **Render** | about $7/month (Starter instance) + $0.25 per GB of disk | The easiest: the included `render.yaml` sets everything up, HTTPS included |
| **Railway** | Hobby plan, $5/month minimum, which counts towards usage; volumes about $0.15 per GB | Cheapest of the easy options for a small site |
| **Your own Linux server** | from about $4–6/month, or free cloud credit | Full control; more setup |

All of them ask for a payment card. An Indian debit card works if online international payments are switched on in your bank app.

### Option A: Render (recommended, about 15 minutes)

The repository includes a `render.yaml` Blueprint, so Render reads the settings from it.

1. Sign up at **render.com** with your GitHub account and allow it to see the `holdfast` repository.
2. Click **New → Blueprint**, pick `holdfast`, and click **Apply**.
3. Render asks for the values marked in `render.yaml`:
   - `ADMIN_EMAILS`: the email you will sign up with (you get the Admin console).
   - `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`: from your email provider (Step 1).
4. Wait for the first deploy (a few minutes). Your site is live at `https://holdfast-xxxx.onrender.com`, with HTTPS and demo mode off.
5. Optional: under **Environment**, add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and in Google Cloud add `https://your-address/auth/google/callback` as a redirect URI.
6. Optional: under **Settings → Custom Domains**, add your own domain, then set `PUBLIC_URL` to it.

What the Blueprint sets: Node 22, the Singapore region, a 1 GB disk at `/var/data` for the database and uploads, the health check at `/api/healthz`, and automatic redeploys after each push once the GitHub tests pass. With a disk attached, each redeploy takes the site offline for a few seconds; that is normal.

### Option B: Railway

1. Sign up at **railway.com** with GitHub, choose the Hobby plan, then **New Project → Deploy from GitHub repo → holdfast**. Railway builds it with the included `Dockerfile`.
2. Right-click the service → **Attach volume**, mount path `/data`.
3. Under **Variables**, add `ADMIN_EMAILS` and the `SMTP_…` settings from Step 1. If the logs say the data folder can't be written, also add `RAILWAY_RUN_UID=0`.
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
ExecStart=/usr/bin/node server.js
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
docker build -t holdfast .
docker run -d --name holdfast -p 3000:3000 --env-file .env -v holdfast-data:/data --restart unless-stopped holdfast
```

Put a proxy with HTTPS in front (Caddy as above, or your host's).

---

## Step 3: check it

1. Open `https://your-address/api/healthz`. It should show `"ok": true` and `"db": "sqlite"`.
2. Sign up with the email in `ADMIN_EMAILS`. The confirmation email should arrive; click it.
3. Look for **Admin** in the sidebar.
4. Read the server's start-up message (host logs). Lines starting with `!` are settings still worth fixing.
5. On your computer, in the Holdfast folder, run `node security-check.js --live https://your-address`. Fix anything marked ✗ (SECURITY.md explains each item).

## Looking after it

- **Backups:** one copy of the database a day in `data/backups` (the last 14 are kept). Copy that folder somewhere else from time to time (most hosts offer disk snapshots). Uploaded files are in `data/files`.
- **Restore:** stop the server, replace `data/holdfast.db` with a backup file (rename it to `holdfast.db`), start again.
- **Logs:** `data/logs/holdfast.log` (rotated at 5 MB). Set `ALERT_WEBHOOK_URL` to hear about errors in Slack, Discord or Teams.
- **Updates:** on Render and Railway, push to GitHub and the site redeploys by itself. On your own server, run `git pull` in `/opt/holdfast` and `sudo systemctl restart holdfast`. The `data` folder is kept; the database upgrades itself.
- **Scaling:** one server handles thousands of users. The database is a single file, so run one copy of the app, not several behind a load balancer.

## Launch checklist

- [ ] `node security-check.js --live https://your-address` shows no ✗
- [ ] `DEMO_MODE=false`
- [ ] `PUBLIC_URL` starts with `https://`
- [ ] Email arrives (sign-up confirmation, password reset)
- [ ] `ADMIN_EMAILS` set and the Admin console opens
- [ ] `data` folder is on a persistent disk, and backups are copied off the server
- [ ] Google sign-in redirect URI matches `PUBLIC_URL/auth/google/callback` (if used)
- [ ] Terms of service and privacy policy written with a lawyer
- [ ] Wallet still says practice money until a licensed escrow partner is connected
