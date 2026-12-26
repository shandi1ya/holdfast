<div align="center">

<img src="docs/logo.svg" alt="Holdfast logo" width="70" height="56">

# Holdfast

**Milestone escrow for freelancers and clients, so neither side gets ghosted.**

[![CI](https://github.com/shandi1ya/holdfast/actions/workflows/ci.yml/badge.svg)](https://github.com/shandi1ya/holdfast/actions/workflows/ci.yml)
![Node.js 22.16+](https://img.shields.io/badge/node-%E2%89%A522.16-002FA7)

[Open the browser demo](https://holdfast-escrow.vercel.app) · [Run it locally](#run-it-locally) · [Deploy](docs/DEPLOY.md) · [API](docs/API.md) · [Security](.github/SECURITY.md)

<img src="docs/screenshots/home.png" alt="Holdfast home page: a milestone strip showing money locked in escrow for the first milestone" width="860">

</div>

The public demo stores changes in your browser and uses simulated payments.

<details>
<summary><strong>Try a missed review deadline</strong></summary>

Open the [demo](https://holdfast-escrow.vercel.app) and choose a demo account. Find a submitted milestone awaiting review. Use the demo clock to advance past the review deadline, then check the milestone status and payment history.

[More scenarios](docs/SETUP.md) · [Test suite](tests/)

</details>

## The problem

Freelance deals break in two ways. Freelancers take an advance and disappear. Clients receive the work and stop replying. Platforms usually protect one side by exposing the other.

Holdfast closes both gaps with rules that run on their own:

- **No advances.** Each milestone's money is locked in escrow before work starts, so the freelancer can see it is there.
- **A deposit from the freelancer** (5% in the builder, held at first funding unless waived) goes to the client if the freelancer abandons funded work.
- **Silence means approval.** If the client doesn't review a submission within the review window, the payment releases automatically.
- **Locked deliverables.** The client sees previews; full files and links unlock only when the milestone is paid.
- **A dispute ladder:** negotiation, then an automated evidence review, then an anonymous jury of arbitrators.

## Screenshots

| Client dashboard | Contract, waiting for review |
|---|---|
| <img src="docs/screenshots/dashboard.png" alt="Client dashboard with a 'Your turn' action and one active contract" width="420"> | <img src="docs/screenshots/contract.png" alt="Contract page showing where the money is, the submitted milestone and the review countdown" width="420"> |
| **Dark theme, freelancer's view** | **Mobile** |
| <img src="docs/screenshots/contract-dark.png" alt="The same contract in dark theme from the freelancer's side" width="420"> | <img src="docs/screenshots/mobile.png" alt="Client dashboard on a phone" width="200"> |

## Features

| Area | What it does |
|---|---|
| **Escrow rules** | Milestones funded in order, the fund-next rule, "done when" checklists, revision rounds, review windows, cancellation fee, heartbeat check-ins and abandonment, handover packs |
| **Disputes** | Offers and counter-offers, a rule-based evidence review explained point by point, random conflict-checked juries with a median vote, optional AI summary of the evidence |
| **Reputation** | Two-sided trust scores: freelancers on on-time rate and abandonments, clients on approval speed and ghosting; reviews after each contract |
| **Accounts** | Email + password or Google sign-in, email confirmation, password reset, device list, account lockout, data export, account deletion |
| **Records** | A SHA-256 hash-chained activity log anyone can verify, PDF and JSON contract records |
| **Live app** | Pages update on their own (server-sent events), messages with attachments and read receipts, in-app and email notifications |
| **Operations** | SQLite with verified daily backups, upload quotas and required ClamAV scanning on public backends, rate limits, security headers, logs and alerts, admin console |
| **Site basics** | A title and description for every page, link-preview image, icons, `robots.txt` and sitemap, a page-not-found page, privacy policy and terms, a cookie notice, and anonymous visit counts that need the visitor's OK |

## Try the project workflow

On the static demo, choose **Try a scenario**. Explore the six sample projects in memory without modifying your saved demo. Compare draft versions and pin feedback under **Files**. In **Messages**, turn an extra request into a priced milestone. Both parties must agree, then the client funds the work.

The builder has nine templates and saves drafts in that browser. Use fictional data in the public demo. See [backend security and release gates](docs/DEPLOY.md#account-security-and-practice-ledger) before inviting testers.

## Run it locally

You need [Node.js 22.16 or newer](https://nodejs.org). Use Node 24 for the same runtime as CI.

```bash
git clone https://github.com/shandi1ya/holdfast.git
cd holdfast
npm ci --ignore-scripts
npm start
```

Open http://localhost:3000, click **Log in** and pick a demo account (password `demo123`). The demo clock in the sidebar fast-forwards days, so you can watch auto-release and abandonment happen.

On Windows or macOS without a terminal, double-click `start-windows.bat` or `start-mac.command` in the `scripts` folder. [docs/SETUP.md](docs/SETUP.md) walks through every step, plus Google sign-in and scenarios to try.

## Tests and security check

```bash
npm test            # 12 suites including Google, recovery and API checks
npm run test:load   # disposable local server and eight concurrent clients
npm run security    # the security checklist plus every test
npm run security -- --live https://your-address   # check a deployed site from outside
```

GitHub Actions runs both on main pushes and pull requests.

## How it's built

```
holdfast/
├── public/      frontend: pages/, index.html, ui.js, styles.css, and core.js (the rules engine,
│                shared by the server and the in-browser demo); privacy, terms and
│                page-not-found pages; icons, robots.txt and sitemap
├── server/      backend: index.js (HTTP server and API), database, Google sign-in,
│                email, files, PDFs, logs, AI summary
├── tests/       twelve test suites, including attack tests
├── scripts/     security check, the static-demo build, and double-click launchers
├── deploy/      Render Blueprint and Dockerfile
├── docs/        setup, deployment, API reference, design notes, screenshots
└── .github/     CI, issue templates, security policy, contributing guide
```

The lockfile pins dependencies for Argon2id, optional caching and tracing, WebAuthn, authenticator codes, PDF previews and the optional PostgreSQL practice mirror. Keep Node, the operating system, container image and any external tools patched.

## Deploy

- **Show the project for free on Vercel.** The included `vercel.json` builds and publishes the frontend, which runs the whole app in each visitor's browser in demo mode. Import the repo on vercel.com and click Deploy.
- **Run the full version with the backend** on Render (Blueprint in `deploy/`), Railway, a Linux server or Docker. Public backends refuse demo mode and require HTTPS, encrypted email and a private persistent directory. See the [release checklist](docs/DEPLOY.md#release-gates).

Both are explained step by step in [docs/DEPLOY.md](docs/DEPLOY.md).

## Status

Holdfast is a complete working product with **practice money**. Before it handles real payments it needs a licensed escrow or payment partner, KYC, terms of service written with a lawyer, and a professional security review. See [SECURITY.md](.github/SECURITY.md).

## License

Copyright © 2026 shandi1ya. All rights reserved. See [LICENSE](LICENSE).

See the [production readiness checklist](docs/READINESS.md) for the browser demo, backend protections and optional scaling setup.

See the [resilience checklist](docs/RESILIENCE.md) for browser behavior, failure recovery, monitoring and optional scaling.
