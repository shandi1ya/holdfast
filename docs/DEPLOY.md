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

### Google for the static demo

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/clients) and choose a dedicated Holdfast project. Configure Branding and Audience with a support email you control. Use Testing with named testers while validating sign-in.
2. Create a **Web application** OAuth client. Add the exact **Authorized JavaScript origin** `https://holdfast-escrow.vercel.app` for the existing demo. Use your own origin for other deployments. Omit paths, fragments and trailing slashes. The static flow needs no callback URL.
3. Set `GOOGLE_CLIENT_ID` in Vercel for Production and redeploy. Use only the public value ending in `.apps.googleusercontent.com`. Never set a client secret on the static project. Set `REQUIRE_GOOGLE=true` once provisioned to reject builds with a missing or malformed ID.
4. Confirm the real button appears at `/#login`. Test a new profile, choose a role, sign out and sign in again on the same origin. Preview domains require their own approved origins. Keep each test account within the configured audience until ready for release.

A build without a client ID offers email and demo accounts. A load failure offers a retry. For an origin error, compare the browser origin with the Google client settings. Google identity on this demo only selects a local profile. Cross-device accounts require the backend.

If you add your own domain later, Vercel uses it automatically for the sitemap and link previews. To force a particular address, add `SITE_URL` (for example `https://holdfast.yourname.com`) the same way.

What visitors get: the full app with demo accounts, the demo clock and every escrow rule. What they don't get: real sign-ups shared between people, emails, server-side Google sessions, file storage or PDFs from the server, because those need the backend. Each visitor's data stays in their own browser, and the **Reset demo** button clears it.

Vercel can't run the full backend as it is: Vercel runs code as short-lived functions without a disk that keeps files, and Holdfast's database is a file. When you want real users, use one of the hosts below; complete the release gates before admitting users.

---

## The full version

Use Node 24. Run `npm ci --ignore-scripts` on each release and `node scripts/vendor.js` before starting the backend directly. It needs three things from a host:

1. **Node.js 22.16 or newer** (or Docker)
2. **A disk that survives restarts** for the `data` folder (database, uploaded files, backups, logs)
3. **HTTPS** (most hosts add it for you)

Payments are still practice money. Keep `PRACTICE_MONEY=true` until a licensed escrow partner is connected (see the [README](../README.md#status)).

---

## Step 1: get the settings ready

Use `deploy/production.env.example` as the starting point for a private `.env` or your host settings. The root example is for local use only. Use Node 24 LTS with built-in SQLite. Set `NODE_ENV=production`. For a real launch, set at least:

| Setting | Value |
|---|---|
| `PUBLIC_URL` | Your address, e.g. `https://holdfast.yourname.com` (must start with `https://`). On Render and Railway it defaults to the assigned address. Backend Google sign-in must start on this exact origin so the callback can read its binding cookie. |
| `DEMO_MODE` | `false` (public services refuse demo mode or a database containing seeded accounts or a shifted clock) |
| `ADMIN_EMAILS` | Your email. Sign up with it and you get the Admin console. |
| `CONTACT_EMAIL` | The address visitors can write to. Shown in the footer, privacy policy and terms. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | From your email provider (below) |
| `DATA_DIR` | Dedicated, absolute persistent directory. Use `/var/data` for Render, `/data` for Docker or Railway, `/var/lib/holdfast` for the VPS |
| `TRUST_PROXY` | `true` behind one proxy of your own, such as Caddy or Nginx (set automatically on Render and Railway). If two of your own proxies sit in front, use `2`. Restrict direct access and ensure your edge overwrites forwarded headers. Use the same trusted hop count on every route |

Optional: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` ([SETUP.md](SETUP.md#turn-on-google-sign-in-optional-about-10-minutes); set the redirect URI to `PUBLIC_URL` + `/auth/google/callback`), `AI_SUMMARIES=true` and `ANTHROPIC_API_KEY` for optional summaries of counts and delivery indicators, `ALERT_WEBHOOK_URL` for error alerts.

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

What the Blueprint sets: Node 24, the Singapore region, a 1 GB disk at `/var/data` for the database and uploads, the health check at `/api/healthz`, and automatic redeploys after each push once the GitHub tests pass. With a disk attached, each redeploy takes the site offline for a few seconds; that is normal.

### Option B: Railway

1. Sign up at **railway.com** with GitHub, choose the Hobby plan, then **New Project → Deploy from GitHub repo → holdfast**. Railway sees a Node.js app and runs `npm start`.
2. Right-click the service → **Attach volume**, mount path `/data`.
3. Under **Variables**, add `DATA_DIR=/data`, `ADMIN_EMAILS` and the `SMTP_…` settings from Step 1.
4. Under **Settings → Networking**, click **Generate Domain**. Holdfast picks up that address by itself.

### Option C: your own server (any Linux VPS)

```bash
# 1. Install Node.js 24 and Caddy (Ubuntu example)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs caddy
# Required to accept uploads. Maintain an updated signature database.
sudo apt install -y clamav clamav-daemon && sudo systemctl enable --now clamav-daemon

# 2. Get the code, create /opt/holdfast/.env, then:
sudo git clone https://github.com/shandi1ya/holdfast.git /opt/holdfast
cd /opt/holdfast && sudo npm ci --ignore-scripts && sudo node scripts/vendor.js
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
Environment=NODE_ENV=production HOST=127.0.0.1 DATA_DIR=/var/lib/holdfast TRUST_PROXY=true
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
docker run -d --name holdfast -p 127.0.0.1:3000:3000 --env-file .env \
  -v holdfast-data:/data -v /var/lib/clamav:/var/lib/clamav:ro --restart unless-stopped holdfast
```

Use a same-host HTTPS proxy such as Caddy. Never publish port 3000 on all host interfaces. Mount updated ClamAV definitions from the host and confirm a scan succeeds. Use one application process per database. Configure the hosting environment to restart failed processes.

---

## Step 3: check it

1. Open `https://your-address/api/healthz`. It should show `"ok": true` and `"db": "sqlite"`.
2. Sign up with the email in `ADMIN_EMAILS`. The confirmation email should arrive; click it.
3. Look for **Admin** in the sidebar.
4. Read the server's start-up message (host logs). Lines starting with `!` are settings still worth fixing.
5. On your computer, in the Holdfast folder, run `npm run security -- --live https://your-address`. Fix anything marked ✗ ([SECURITY.md](../.github/SECURITY.md) explains each item).

## Looking after it

- **Storage.** Set `USER_STORAGE_MB` (100 by default), `MAX_UPLOAD_MB` (10) and `MIN_FREE_MB` (64) to suit the volume. Leave room for database growth and backup copies. Public uploads require a working scanner. Render's native runtime may have none. Use a scanner-equipped host for uploads, or `VIRUS_SCAN=disabled-uploads` to run without them. Test an upload before inviting users.
- **Health.** Monitor `/api/healthz` from a separate system. Storage failure or insufficient space returns 503. Failed commits stop writes and terminate the process. Investigate disk errors before restarting from committed state. Alert on repeated restarts, low disk, 5xx rates and missing backups. Configure `ALERT_WEBHOOK_URL` in private host settings. Check `uploads` separately with a real test file.
- **Backups.** A worker snapshots SQLite after startup and daily. The database is published after an integrity check and comparison of immutable attachments. Keep the newest `BACKUP_KEEP` snapshot pairs (14 by default). Files are shared across snapshots. Pre-upgrade database copies without manifests are left alone. Monitor their space and apply an explicit retention policy.
- **Encrypted off-site copies.** Provision an independent restic repository and recovery password outside this app. Install restic on the server. Set `OFFSITE_BACKUPS=true`, `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE` and the storage provider credentials privately. Mount the password file read-only outside DATA_DIR. The worker runs restic after local verification. Independently check remote freshness, schedule retention with the storage administrator and keep recovery credentials separately. The default is local only.
- **Recovery.** Recover the matching `.db`, `.db.json` manifest and `files/` from the same snapshot into an isolated directory. Run `node scripts/restore.js /recovered/holdfast-TIMESTAMP.db /new/private-directory` with the server account. Verification rejects missing or changed files and existing destinations. Check accounts, contract history and downloads in isolation. Stop the old service, retain its entire directory including WAL files, switch to the restored directory or fresh volume and start one process. Recheck readiness before opening traffic. Never mix database sidecars from different snapshots.

## Release gates

1. **Private backend.** Require green CI, a clean persistent volume, correct origin, HTTPS, restricted proxy access and verified SMTP. Protect main with required CI and review in GitHub settings.
2. **Practice beta.** Verify Google sign-in on each approved origin, test scan success and failure, exercise quotas, receive an alert, restore from remote storage and review retention. Keep AI disabled unless approved.
3. **Public service.** Obtain an independent security assessment. Exercise representative traffic and recovery on staging. Agree on recovery time and acceptable data loss, then record measured results and rollback steps. The app keeps its state in memory and uses synchronous password hashing. Measure login latency and event-loop delay before making capacity commitments.
4. **Real payments.** Keep the practice product isolated. Require a licensed partner, KYC process, legal and privacy review, external security sign-off, a durable ledger, provider event verification, idempotency, reconciliation and tested refunds before launch. Changing `PRACTICE_MONEY` cannot enable real payment processing.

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

## Account security and practice ledger

These controls apply to the Node backend with `DEMO_MODE=false`. The static build has no trusted authentication or payment service. Keep Google disabled while setup is on hold.

1. Use a stable HTTPS origin in `PUBLIC_URL`. Set a private `MFA_KEY` in the host secret manager. Generate it once with `openssl rand -base64 32`. Keep a separate protected recovery copy for database restores. Changing it prevents validation of previously enrolled authenticators.
2. Verify the administrator email, set a password and enroll under **Settings → Account security**. Save the eight single-use recovery codes. The account gains admin access after enrollment. A new 30-second code or recovery code confirms sensitive actions. Add auditors to both `ADMIN_EMAILS` and `READ_ONLY_ADMINS`. A passkey requires a compatible browser and user verification. A new browser signature can trigger an alert even on a familiar device.
3. Set `JUROR_EMAILS` to a comma-separated list of vetted, verified arbitrator accounts. Allow for at least six eligible people across the original and appeal panels, plus substitutes for conflicts. Rehearse recusal and timeout. Three votes are required per backend panel. Funds remain frozen if no quorum is available. Demo panels can be smaller.
4. Test scanner availability before inviting users. New deliveries require a shareable preview and separate final file or HTTPS link. A viewer watermark does not protect the raw preview. Upload only a safe, reduced review copy. Do not send a protected original through messages or check-ins.
5. After a backup restore, point `DATA_DIR` at the restored directory and run `npm run reconcile`. This reads one SQLite snapshot and compares each running balance, wallet and contract hold to the posting journal. Investigate any nonzero exit before reopening. Check attachments separately with the restore drill.
6. Optional staging exercise only. Provision a dedicated PostgreSQL database with verified TLS. [Install the restricted mirror schema](READINESS.md#run-the-optional-postgresql-practice-mirror) before the first import. Provide `PRACTICE_MIRROR_URL` to the CLI only and run `npm run reconcile -- --mirror`. Use a PostgreSQL URL without query options. The command appends missing practice postings, checks every destination row, and rolls back on divergence. It sends internal transaction and account IDs, amounts and times. Never point multiple environments at the same destination. SQLite remains authoritative.

### Evidence required before handling money

Keep live settlement disabled. Record the staging commit, restore and reconciliation results, backup age, monitoring alerts, measured recovery time, load test and rollback results. Obtain independent review of account recovery, permissions, ledger integrity and dispute handling. A production database migration needs a tested cutover and rollback. Confirm a licensed provider arrangement, identity checks, applicable legal terms, privacy, retention, refunds and escalation procedures with qualified reviewers before any real funds are accepted. No live provider is wired into this repository.

## Performance and operations

Follow [the readiness checklist](READINESS.md) for password migration, latency reporting, the optional public cache and replica rollout. Keep one API writer.
