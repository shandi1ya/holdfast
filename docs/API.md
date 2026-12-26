# Holdfast API

All endpoints are under `/api` and use JSON. Errors come back as `{ "error": "message" }` with a 4xx/5xx status.

## Signing in

- **Browser (the website):** send `X-Holdfast: 1`. Sign-in answers set an HttpOnly cookie and return `{ "cookie": true }`.
- **Other programs:** send `X-Holdfast: api` on sign-in to get `{ "token": "…" }`, then send `Authorization: Bearer <token>`.
- Every `POST` without a bearer token must include the `X-Holdfast` header, and a browser `Origin` must match `PUBLIC_URL` (CSRF protection).
- Rate limits per IP: 600 requests a minute; 30 sign-in, sign-up and reset attempts per 10 minutes; 60 uploads per 10 minutes. Over the limit: `429` with `Retry-After`.

## Public

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/healthz` | | `{ ok, db, uptime, mail, pendingEmails }` for uptime monitors |
| GET | `/health` | | Feature flags: `demo, practiceMoney, google, mail, ai, maxFileMb` |
| POST | `/register` | `name, email, password, role` (`client`, `freelancer`, `arbitrator`) | Sends a confirmation email |
| POST | `/login` | `email, password` | Locks for 15 min after 5 wrong tries |
| POST | `/verify` | `token` | From the email link `#verify-<token>` |
| POST | `/password/forgot` | `email` | Always answers `ok` |
| POST | `/password/reset` | `token, password` | Signs out all devices |
| GET | `/auth/google` | | Starts Google sign-in (not under `/api`) |
| POST | `/google/exchange`, `/google/complete` | `code`, (`role`) | Used by the page after Google redirects back |
| POST | `/visit` | `page` | Adds one to today's anonymous count for that page. Unknown page names count as `other`. Nothing about the visitor is stored |
| GET | `/dev/mailbox` | | Demo mode only: your emails and the demo accounts' |

## Account

| Method | Path | Body |
|---|---|---|
| GET | `/me` | Profile, reputation, notifications, flags |
| POST | `/logout` | |
| POST | `/verify/resend` | |
| POST | `/notifications/read` | |
| POST | `/account/profile` | `name` |
| POST | `/account/password` | `current, password` (no `current` needed for Google-only accounts) |
| POST | `/account/email` | `email, password` (sends a confirmation link to the new email) |
| GET | `/account/sessions` | |
| POST | `/account/sessions/revoke` | `id` |
| POST | `/account/logout-others` | |
| GET / POST | `/account/prefs` | `{ email: { invite, deadline, dispute, message, activity } }` |
| GET | `/account/export` (JSON) or `/account/export.json` (download) | |
| POST | `/account/delete` | `confirm: "DELETE", password` |
| GET | `/account/blocks` | |

## People and safety

| Method | Path | Body |
|---|---|---|
| GET | `/users/lookup?email=` | |
| GET | `/users/:id` | Public profile with reviews |
| POST | `/users/:id/block`, `/users/:id/unblock` | |
| POST | `/reports` | `reason` (`fraud`, `abuse`, `spam`, `non-delivery`, `non-payment`, `fake-account`, `other`), `details`, `userId` and/or `contractId` |

## Contracts

| Method | Path | Body / query |
|---|---|---|
| GET | `/contracts` | `status=open|closed|all`, `q`, `page`, `per` (max 100) → `{ contracts, total, page, pages }` |
| POST | `/contracts` | `title, description, freelancerEmail, terms { stakePct, reviewDays, inactivityDays, cancelFeePct }, milestones [{ title, amount, dueDays, revisionsAllowed, checklist[] }]` |
| GET | `/contracts/:id` | |
| POST | `/contracts/:id/action` | `{ action, … }`, see below |
| GET | `/contracts/:id/verify` | Checks the hash chain |
| GET | `/contracts/:id/export` | JSON; `/export.pdf` and `/export.json` download files |

Actions: `accept` (`agree: true` required), `decline`, `fund`, `submit` (`milestoneId, checked[], note, link, previewFileId, fullFileId`), `approve` (`fundNext` or `endAfter`), `revise` (`note`), `dispute` (`reason`), `propose` / `vote` (`freelancerPct, note`), `acceptOffer`, `escalate`, `acceptReview`, `recuse` (`reason`), `checkin` (`note, link, fileId`), `message` (`text, fileId`), `markRead`, `withdraw`, `cancel`, `endGhosted`, `reassign` (`email`), `proposeChange` (`change { type: add|edit|remove|extend, milestoneId, title, amount, dueDays, revisionsAllowed, checklist[], extraDays }, note`), `respondChange` (`accept: true|false`), `withdrawChange`, `review` (`stars 1-5, text`).

## Files

| Method | Path | Body |
|---|---|---|
| POST | `/files` | `name, type, data` (base64). Allowed: images, PDF, ZIP/Office, PSD, MP4, text. Checked against the file's real contents and virus-scanned when ClamAV is installed |
| GET | `/files/:id` | Metadata (and permission check) |
| GET | `/files/:id/raw` | The file. `?inline=1` shows images and PDFs in the browser |

## Wallet (practice money)

`GET /wallet`, `POST /wallet/topup` (`amount`, only when `PRACTICE_MONEY=true`).

## Live updates

`GET /events` is a Server-Sent Events stream. It sends `event: change` whenever something you can see changes; reload what you show.

## Admin (accounts in `ADMIN_EMAILS`)

`GET /admin/stats`, `GET /admin/visits` (page visits per day for the last 30 days), `GET /admin/users?q=`, `POST /admin/users/:id/freeze` (`reason`), `POST /admin/users/:id/unfreeze`, `GET /admin/reports`, `POST /admin/reports/:id/resolve` (`note`), `GET /admin/disputes`, `GET /admin/contracts/:id`.

## Demo mode only

`POST /clock/advance` (`days`) moves the demo clock forward.

## Project changes and authentication

- A contract action accepts an optional `requestId` (12–64 alphanumeric or hyphen characters). Reuse it with the same action body for a retry. The response reflects current state. Reusing it with different content returns 409.
- New backend contracts require a reviewable image, PDF or plain text preview and a separate final file or HTTPS link. The builder uses the same requirements in practice mode.
- `proposeChange` accepts `type: pause` and `days` from 1 to 14. For an added milestone, `source` is the zero-based message index. With `revision` set to the originating milestone ID, the index refers to a revision note.
- `pin` accepts `milestoneId, versionId, page, x, y, text`. Use a one-based page and normalized coordinates. `resolvePin` takes both IDs plus `pinId, resolved`. The action `appeal` takes `milestoneId, reason` during the 48-hour decision window.
- With an authenticator enabled, include `otp` in a login. Sensitive writes return 428 for a missing code. Retry once with a fresh code. Authenticator setup uses POST `/account/setup-mfa` and `/account/confirm-mfa` with the password and, on confirmation, the returned ID and a code. Recovery codes are displayed once.
- Use POST `/auth/key/register` with password and any required OTP, then `/auth/key/save` with the challenge ID and WebAuthn response. Sign-in uses `/auth/key/login` and `/auth/key/verify` with the ID, response and any required OTP. Challenges expire in two minutes.

## Pagination, retries and timing

- Admin people, reports and disputes accept `page` and `per`. Pages start at 1. The default page size is 50 with a maximum of 100. Each response includes `page`, `pages` and `total` alongside the existing array.
- The Node backend adds `latency` to authorized `GET /admin/stats` responses. `samples` counts up to 1,024 recent requests and `p95Ms` is null until the first observation.
- Include a fresh UUID in `requestId` for each new contract, practice top-up or contract action. Reuse it with the same JSON fields and ordering on a retry. Replays return current state with `replay: true`. Changed details return 409. Supply a fresh authenticator code if required.
- Contract action receipts are scoped to the contract and actor. Creation and top-up receipts cover the last 100 of these keyed requests per account. A new form or reload may generate a new key. Check current state before resubmitting an uncertain result. No payment provider is connected.
