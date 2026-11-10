# Holdfast — milestone escrow for freelancers and clients

*A holdfast is a clamp that grips work firmly in place. Holdfast does the same with money: it holds each payment firmly until the work is done.*

Holdfast stops two problems:
- **Freelancers taking an advance and disappearing.** There is no advance. Money for each milestone is locked in escrow, and the freelancer places a small deposit that goes to the client if they abandon funded work.
- **Clients ghosting after delivery.** If the client doesn't respond within the review window, payment releases automatically. The finished files stay locked until the client pays.

## How to run it (no coding needed)

1. **Install Node.js 22 or newer** (one time). Go to https://nodejs.org, download the **LTS** version and install it with the default options.
2. **Unzip** this folder anywhere, for example your Desktop.
3. **Start it**
   - **Windows:** double-click `start-windows.bat`
   - **Mac:** right-click `start-mac.command` → Open (the first time macOS asks you to confirm)
   - **Any computer:** open a terminal in this folder and type `node server.js`
4. Open **http://localhost:3000** in your browser.
5. Click **Log in**, then pick a demo account (password `demo123` for all of them). Use the account menu at the bottom left to switch between client, freelancer, arbitrator and admin, and see the same contract from each side.
6. Use **+1 day / +1 week** on the demo clock to fast-forward. Review windows and inactivity limits take days, and the clock lets you watch auto-release and abandonment happen in seconds.

To stop the app, close the black window (or press Ctrl+C in it). To start over with fresh data, delete the `data` folder.

**Putting it online for real users:** follow [DEPLOY.md](DEPLOY.md). In short: set PUBLIC_URL to your https address (demo mode then switches off by itself), add an email provider, and keep the `data` folder on a disk that survives restarts. Then run `node security-check.js --live https://your-address` and fix anything marked ✗.

## Turn on Google sign-in (optional, about 10 minutes)

The "Continue with Google" button works once you give Holdfast a free Google **client ID**. Only you can create one, because it's tied to your Google account.

1. Go to **https://console.cloud.google.com** and sign in with your Google account.
2. At the top, click the project picker → **New project**. Name it `Holdfast`, then **Create**, and make sure it's selected.
3. In the left menu open **APIs & Services → OAuth consent screen** (Google may call it **Google Auth Platform → Branding**). Choose **External**, enter the app name `Holdfast`, your email as the support and developer contact, and save. While the app is in **Testing**, add your own Gmail (and any friends who'll try it) under **Audience → Test users**.
4. Open **APIs & Services → Credentials** (or **Google Auth Platform → Clients**) → **Create credentials → OAuth client ID**.
   - Application type: **Web application**
   - **Authorized redirect URIs** → Add URI → `http://localhost:3000/auth/google/callback` (type it exactly)
   - Click **Create**. Google shows a **Client ID** and a **Client secret**.
5. In the Holdfast folder, make a copy of **`.env.example`** and name the copy **`.env`**. Open it in Notepad (or TextEdit) and paste the two values after the `=` signs:
   ```
   GOOGLE_CLIENT_ID=1234-abcd.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxx
   ```
6. Restart Holdfast. The black window now says **Google sign-in: ON**, and the button works.

Keep the secret private: never share or upload the `.env` file. If you later put Holdfast online at a real address, set `PUBLIC_URL` in `.env` to that address and add `https://your-address/auth/google/callback` as another redirect URI in Google.

How it stays secure: the server checks a random "state" value to block forged sign-ins. It then verifies Google's signed ID token: Google's signature, that it was made for *your* app, that it isn't expired, and that Google has verified the email. An existing account with the same email is linked automatically. New Google users choose client, freelancer or arbitrator before their account is created. The hosted demo page can't connect to Google, so there the button is shown greyed out.

## Try these scenarios

| Scenario | Steps |
|---|---|
| Normal job | Client creates a contract → freelancer accepts → client funds milestone 1 → freelancer submits → client approves (and funds the next one) |
| Client ghosts | Freelancer submits → switch to nobody and press **+1 week** → payment auto-releases; the client's trust score drops |
| Freelancer abandons | Client funds a milestone → press **+1 week** with no check-ins → freelancer is removed, the client gets the escrow back plus the deposit → client reassigns the work to Kabir, who gets the handover pack |
| Dispute | Client disputes a submission → both sides make offers → "Ask for evidence review" → reject it to send it to the jury → log in as Meera (arbitrator) and vote |
| Tamper-proof log | Open any contract → Records → Activity log → **Verify chain** |

## What's inside

| File | What it is |
|---|---|
| `public/core.js` | **The rules.** Escrow, deposits, timers, disputes, juries, reputation, reviews, accounts, the hash-chained log. The same file runs on the server and in the browser demo. |
| `server.js` | **The backend.** Serves the site and API, secure cookies, CSRF and rate limits, security headers, live updates, file downloads, PDF records, email, backups, Google sign-in. |
| `lib/db.js` | SQLite database (`data/holdfast.db`), saving only what changed; daily backups. |
| `lib/files.js` | Upload storage on disk with type checks and optional ClamAV virus scanning. |
| `lib/mailer.js` | Sends email through any SMTP provider, with retries. |
| `lib/pdf.js` | Makes the downloadable PDF contract record. |
| `lib/logger.js` | Log files in `data/logs`, plus alerts to Slack/Discord/Teams. |
| `lib/ai.js` | Optional AI summary of dispute evidence (advisory only). |
| `google.js` | Google sign-in: redirect, code exchange, signature checks. |
| `public/ui.js`, `index.html`, `styles.css`, `theme.js` | **The frontend.** |
| `.env.example` | Every setting, explained. Copy it to `.env`. |
| `API.md`, `DEPLOY.md` | The API reference and the guide to going live. |
| `SECURITY.md`, `security-check.js` | The security checklist and the one command that checks all of it: `node security-check.js` |
| `Dockerfile` | For hosts that run containers. |
| `test*.js` | Automated checks, including attack tests (`test-security.js`). Run `npm test` (or each file with `node`). |

No extra packages are needed; everything uses what comes with Node.js 22.

## What the backend does

- **Accounts:** email + password (8+ characters, common passwords refused) or Google; email confirmation; forgot/reset password by email; change name, email and password; see and sign out other devices; lock after 5 wrong passwords for 15 minutes; download your data; delete your account.
- **Sessions:** a random token in an HttpOnly, SameSite cookie, stored only as a hash; 30 days idle, 90 days at most.
- **Contracts:** explicit "I agree" with a recorded fingerprint of the exact terms; change requests (add, edit or remove unfunded milestones, extend a deadline) that both sides must accept; search, filters and pages; reviews after a contract ends.
- **Disputes:** random, conflict-checked, anonymous juries with a 7-day deadline; jurors can step aside; optional AI evidence summary.
- **Safety:** report people or contracts, block people, admin console (reports, disputes, people, suspensions).
- **Messages:** attachments and "Seen" receipts; notifications in the app and grouped emails, with per-type email settings.
- **Live updates:** pages refresh by themselves when the other side does something.
- **Records:** PDF and JSON contract records with the log verification result.
- **Operations:** SQLite with daily backups, upload checks and virus scanning, rate limits, security headers, logs and alerts, a health check at `/api/healthz`, graceful shutdown.

## The rules, in one place

- Milestones are funded **in order**, into escrow, **before** work starts.
- **Fund-next rule:** a milestone's payment is released only once the next milestone is funded (or the client chooses to end the contract and pays the agreed cancellation fee).
- **"Done when" checklists** and a fixed number of **revision rounds** are agreed up front.
- **Review window** (default 7 days): client silence means auto-release.
- **Locked deliverables:** the client sees previews; full files and links unlock only on payment.
- **Freelancer deposit** (default 10%): returned at the end, forfeited to the client if the freelancer abandons funded work. Waived for freelancers with 3+ clean completions.
- **Heartbeat** (default 7 days): a warning at half-time, removal at the limit. For the client: if they leave the next milestone unfunded that long, the freelancer can close the contract and collect the cancellation fee.
- **Handover pack:** all check-ins pass to the next freelancer.
- **Dispute ladder:** negotiation → automated evidence review (rule-based, explained point by point) → jury of arbitrators (median vote) → split payout.
- **Two-sided reputation:** freelancers are scored on on-time rate, completions and abandonments; clients on approval speed, ignored reviews and ghosting.
- **Tamper-evident log:** every event is SHA-256 hash-chained.

## Before this handles real money

Everything except real payments is built. The wallet still holds practice money. Before real money moves:
1. **A licensed escrow/payment partner.** In India, platforms must keep escrow funds with a licensed bank or payment aggregator (e.g. Cashfree Escrow, Castler). The wallet calls in `core.js` (`txn`) are where their API plugs in.
2. **KYC** for users who send or receive money, as the payment partner requires.
3. **Legal terms and a privacy policy** that make the deposit, auto-release, cancellation fee and arbitration enforceable. Talk to a lawyer.
4. **A professional security review** of the deployed site.
