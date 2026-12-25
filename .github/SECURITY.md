# Holdfast security checklist

Run `npm run security` for automated checks. Verify real Google configuration, backups, launch controls and hosting separately. After you publish, run `npm run security -- --live https://your-address` to check the live site from the outside as well.

| Checklist item | How Holdfast handles it | Checked by |
|---|---|---|
| **Hide API keys** | Every key (Google, SMTP, Anthropic, webhooks) is read from `.env` on the server only. The website code in `public/` never sees one. `.env` is made private (chmod 600) at start-up, and emails with sign-in links are never written to logs. | secret scan in `scripts/security-check.js` |
| **Passwords off GitHub** | `.gitignore` keeps `.env` and `data/` out of Git. The check scans every file and, if this is a Git repository, the whole history for keys. | `scripts/security-check.js` |
| **Lock the admin page** | Backend admin access requires an approved address, verified email and authenticator enrollment. Accounts in `READ_ONLY_ADMINS` have no admin write access. Everyone else gets "not found", so the pages don't even reveal they exist. Checked on the server for every request. | `tests/security.test.js` |
| **Proper login** | Email confirmation, password reset by email (1-hour single-use link), Google sign-in with full signature checks, tied to the browser that started it, sessions in an HttpOnly + SameSite + Secure cookie that expire after 30 idle days (90 max), sign out other devices, and sign-out everywhere after a password change. Google sign-in removes the password of anyone who registered your email before you confirmed it. | `tests/features.test.js`, `tests/security.test.js`, `tests/google.test.js` |
| **Users see only their data** | Every contract, file, message and record is checked against the signed-in person. Strangers get 403/404, search never returns other people's contracts, profiles hide emails and wallets, and you can only sign out your own devices. | `tests/security.test.js` |
| **Check every form** | Every field is checked on the server: type, length, number range and allowed values. Forms are capped at 200 KB, odd JSON is refused, and lookups can't reach JavaScript internals ("prototype pollution"). The attack test sends 2,500 junk submissions (huge text, scripts, wrong types, `__proto__`…) and none crash the server. Names and messages are escaped on screen, and a Content-Security-Policy blocks injected scripts. | `tests/security.test.js`, `tests/api.test.js`, browser XSS test |
| **Stop login spam** | Per-IP limits (the address is taken from what the host's own proxy reports, so a visitor can't fake it): 30 sign-in, sign-up or reset attempts per 10 minutes, 600 requests a minute overall, and limits on uploads, account changes and email lookups. An account locks for 15 minutes after 5 wrong passwords. Reset and confirmation emails go out at most once every 2 minutes and 6 times a day per account. | `tests/api.test.js`, `tests/security.test.js` |
| **HTTPS everywhere** | With an `https://` PUBLIC_URL: Secure cookies, HSTS for a year, plain-http visitors redirected (behind a proxy), and email sent only over encrypted SMTP. | `tests/api.test.js`, `--live` check |
| **Hash passwords** | scrypt with a unique random salt per person (stronger settings: N=32768). Older hashes upgrade automatically at the next login. Comparisons run in constant time, and an unknown email takes as long as a known one. Session and email-link tokens are stored only as SHA-256 hashes. | `tests/security.test.js` |
| **Lock the database** | SQLite file, uploads, backups and logs are readable only by the account running Holdfast (umask 077, chmod 600/700). The database is never served to browsers, and all SQL uses fixed statements with no user input. | `scripts/security-check.js` |
| **Daily backups** | One database backup at start-up and every day, with SQLite integrity and attachment checksum checks. Set up encrypted off-site copies and perform a full recovery drill using [the deployment guide](../docs/DEPLOY.md#looking-after-it). | `scripts/security-check.js` |
| **Update packages** | CI installs locked dependencies without lifecycle scripts and runs npm audit. Use Node 24. Install Node's LTS patches as they come out, or rebuild the Docker image monthly. | `scripts/security-check.js` |
| **Full security check** | `scripts/security-check.js` runs all the checks above plus every test suite (code, features, Google, attacks, live server). | — |
| ~~Debug mode~~ (off) | Demo mode (demo accounts, demo clock, on-screen mailbox) is rejected on public backends. Static builds store demo data locally. The contract builder also saves device-local drafts in backend mode. Its endpoints answer 404 when it's off. | `tests/security.test.js`, `--live` check |
| ~~Error details~~ (hidden) | Visitors only ever see "Something went wrong on our side". Details go to the private log (and optional Slack/Discord alert). No stack traces, file paths or version banners. | `tests/security.test.js`, `--live` check |
| ~~Unused code~~ (removed) | The check flags any function nothing uses. Leftover styles were removed and no test-only routes ship outside demo mode. | `scripts/security-check.js` |

## Still needed before real money moves

- A licensed escrow/payment partner (their security review comes with it).
- A professional penetration test of the deployed site.
- Terms of service and a privacy policy, written with a lawyer.

## What a hacker tries first

A second checklist, from a video on the 14 things attackers try on AI-built apps. Each one is attempted for real in `tests/hacker.test.js`, which runs with `npm test` on main pushes and pull requests.

| Attack | Why it fails on Holdfast |
|---|---|
| 1. Type `/admin` | Admin pages answer "not found" unless you are on `ADMIN_EMAILS` with a confirmed email. Checked on the server, not just hidden in the page |
| 2. Change the ID in the address | Every contract, file and action is checked against the signed-in person. Even the client can't open the full deliverable before paying |
| 3. API key in the browser | Keys live only in the server's `.env`. The test scans everything sent to browsers for key patterns |
| 4. Edit the price | Amounts come from the agreed contract, never from the request. Changing a price needs the other side to accept, and money already in escrow can't be repriced |
| 5. Order -1 items | Amounts, days, percentages and stars are whole numbers within fixed ranges. Negative, zero, huge and non-numbers are refused |
| 6. Fake a payment | Only the right person at the right step can fund, approve or submit. Extra fields such as `status`, `wallet`, `role` or `isAdmin` are ignored |
| 7. Redeem it 100 times | Each payment, acceptance, settlement and email link works once. Approving 100 times pays once |
| 8. Admin at sign-up | The sign-up form accepts only client, freelancer or arbitrator. The admin's email alone is not enough |
| 9. Guess the login code | Links carry 48+ random characters, not 6 digits. 5 wrong passwords lock the account, and every sign-in route is rate-limited |
| 10. Prompt-inject your AI | The AI dispute summary has no power: it moves no money and casts no vote. The evidence is fenced off as untrusted data, a reply that tries to decide the case is thrown away, and arbitrators are warned when evidence contains text aimed at an AI |
| 11. Script in your username | Names are escaped wherever they appear, and the Content-Security-Policy blocks inline scripts |
| 12. Upload a non-photo | The file's real contents must match its name. Web pages, SVG and programs are refused, and downloads are served sandboxed |
| 13. `.env` in Git | `.gitignore` keeps it out, and the security check scans the whole history for keys |
| 14. Query your database | Searches never become database commands: every query uses fixed statements with placeholders |

## Reporting a vulnerability

Please report security problems privately, not in a public issue: open the repository's **Security** tab and choose **Report a vulnerability**, or use [this link](https://github.com/shandi1ya/holdfast/security/advisories/new). Include the steps to reproduce it. You'll get a reply within a week.
