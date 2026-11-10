# Putting Holdfast online

Holdfast is one Node.js program with no packages to install. It needs three things from a host:

1. **Node.js 22 or newer** (or Docker)
2. **A disk that survives restarts** for the `data` folder (database, uploaded files, backups, logs)
3. **HTTPS** (most hosts add it for you)

Payments are still practice money. Keep `PRACTICE_MONEY=true` until a licensed escrow partner is connected (see README).

---

## Step 1: get the settings ready

Copy `.env.example` to `.env` (or type the same values into your host's "Environment variables" screen). For a real launch, set at least:

| Setting | Value |
|---|---|
| `PUBLIC_URL` | Your address, e.g. `https://holdfast.yourname.com` (must start with `https://`) |
| `DEMO_MODE` | `false` (this is automatic once PUBLIC_URL is a real address; it turns off demo accounts, the demo clock and the on-screen mailbox) |
| `ADMIN_EMAILS` | Your email. Sign up with it and you get the Admin console. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | From your email provider (below) |
| `DATA_DIR` | The path of the persistent disk, e.g. `/data` |
| `TRUST_PROXY` | `true` on Render, Railway, Fly, or behind Caddy/Nginx |

Optional: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (README, "Turn on Google sign-in"; set the redirect URI to `PUBLIC_URL` + `/auth/google/callback`), `ANTHROPIC_API_KEY` for AI dispute summaries, `ALERT_WEBHOOK_URL` for error alerts.

### Email provider

Any SMTP service works. Two easy choices:

- **Brevo** (free tier): Settings → SMTP & API → create an SMTP key. Use `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, your Brevo login as `SMTP_USER`, the key as `SMTP_PASS`. Verify your sender address or domain in Brevo.
- **Gmail** (for small tests only): turn on 2-step verification, create an **app password**, then `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, your Gmail address and the app password.

For a real domain, add the SPF and DKIM records your provider shows you, or emails will land in spam.

---

## Step 2: choose a host

### Option A: Render (simplest, about 15 minutes)

1. Put this folder in a GitHub repository (without `.env` and `data`; the `.gitignore` already skips them).
2. On render.com: **New → Web Service**, pick the repository.
3. Runtime **Node**, build command: *(leave empty)*, start command: `node server.js`.
4. **Disks → Add disk**: mount path `/data`, 1 GB is plenty to start. (Disks need a paid instance. Without one, data is wiped on every deploy.)
5. **Environment**: add the settings from Step 1, with `DATA_DIR=/data` and `TRUST_PROXY=true`.
6. Deploy. Health check path: `/api/healthz`.
7. Add your own domain under **Settings → Custom domains**; Render handles HTTPS.

### Option B: Railway

Same idea: new project from the GitHub repo, start command `node server.js`, add a **Volume** mounted at `/data`, set the variables, add a domain.

### Option C: your own server (any Linux VPS)

```bash
# 1. Install Node.js 22 and Caddy (Ubuntu example)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs caddy
# optional virus scanning of uploads:
sudo apt install -y clamav clamav-daemon && sudo systemctl enable --now clamav-daemon

# 2. Copy the folder to /opt/holdfast, create /opt/holdfast/.env, then:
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
- **Updates:** replace the code files and restart. The `data` folder is kept; the database upgrades itself.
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
