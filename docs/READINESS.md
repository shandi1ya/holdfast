# Holdfast production readiness

Vercel builds a browser-only practice demo. Its local data can be changed or cleared by the visitor. Use sample credentials and files. The backend controls below apply when running the Node service with persistent storage. Google sign-in remains optional and payments are simulated.

## 1. Protect accounts and test recovery

| Checklist | Implementation | Release check |
| --- | --- | --- |
| 14 · Passwords | Argon2id on the backend, 32 MiB per job, three passes, one lane. Legacy scrypt hashes migrate after successful login. Fixed demo users retain their seed format. | Snapshot before upgrading. Test sign-in and password reset on a disposable copy. Keep a release that understands Argon2id available for recovery. |
| 15–19 · Secrets, roles, SQL, throttling and cookies | Server configuration stays outside public assets. The backend checks roles and admin MFA, uses bound SQL parameters, rate limits requests and sets HttpOnly, SameSite=Lax and Secure cookies on HTTPS. | Verify TLS, proxy hops, allowed administrator emails, MFA recovery and SMTP with [deployment settings](DEPLOY.md). |
| 25 · Idempotency | The server checks request IDs for contract creation, actions and practice top-ups. | See [retry scope and limits](API.md#pagination-retries-and-timing). |
| 26 · Backups | A worker snapshots the database and attachments at startup and daily. Off-site copies require separate restic credentials. | Verify a restore to a separate directory, run reconciliation and check file access before inviting users. A local backup shares the host's failure risk. |
| 30 · Integration tests | CI runs the HTTP, storage, recovery, authorization, queue, tracing and retry tests. | Run `npm ci --ignore-scripts`, `node scripts/vendor.js`, `npm test` and `npm run security` with Node 24. |

## 2. Reduce waiting and measure it

| Checklist | Implementation |
| --- | --- |
| 2–4 · Search and photos | Contract and admin search and the invitation lookup debounce typing. Review previews load near the viewport. JPEG previews use WebP when smaller, with the long edge capped at 1,920 pixels. The submitted full file, evidence, animated images and PDFs are unchanged. |
| 5–6 · Lists | Contract and admin lists paginate. A request-local index groups relevant projects once per read and reuses reputation and review results. Large stores still require a scan. |
| 7 · Compression | Node serves Brotli variants of compressible public assets with separate ETags. API responses stay outside this cache. Vercel handles its own static responses. |
| 8–13 · Interaction | Skeletons reserve preview space, tabs and controls adapt to narrow screens, empty searches offer a next step and motion respects reduced-motion settings. Marking notifications read updates the drawer immediately and rolls back on failure. Money and approvals wait for confirmation. |
| 21, 24, 29 · Work limits | Bounded in-process queues handle password work, file scans and compression. Queued work is transient. Busy requests can return 503. Circuit breakers pause repeated cache and AI failures. Browser API requests time out after 30 seconds and files after 90 seconds. A timeout does not cancel an already committed change. |
| 27–28, 32 · Operations | JSON logs include a minute summary when traffic changes. Admin shows the nearest-rank p95 across the latest 1,024 completed or disconnected API requests per process, excluding probes and live event streams. A restart resets the sample. A p95 over one second with at least 20 samples logs a warning. |

To export traces, set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` to an approved HTTPS collector URL including `/v1/traces`. Keep exporter credentials in the host secret manager. Spans record a fixed endpoint group, method, duration and status. Review collector retention and sampling before enabling export. No collector is required for local p95 reporting.

## 3. Scale public traffic when measurements justify it

**1 · Shared cache.** The default is an in-process asset cache. Set `REDIS_URL` only when shared caching is useful. Use a dedicated TLS Redis instance with a restricted account. Only compressed public assets are cached for a day under content-derived keys. Hits are decompressed and checked against this build. On failure the service compresses locally. Loopback Redis can use plain TCP for development.

**20, 22–23, 31 · Public replicas, load balancing and rollback.** The optional [Swarm stack](../deploy/web-stack.yml) runs two stateless copies of `server/web.js`. The service virtual IP distributes traffic. Automatic rollback applies to failed rolling updates of this web service only. The API, database, Vercel project and first deployment are outside that rollback policy.

1. In staging, use a private overlay network called `holdfast-edge`. Attach the TLS proxy and one persistent backend reachable as `holdfast-api:3000`. Set the correct proxy hop count. Keep backend ports private.
2. Build the [image](../deploy/Dockerfile) at the repository root. Set `WEB_IMAGE` to the published immutable image digest, `PUBLIC_URL` to the HTTPS origin and `CONTACT_EMAIL` to the public contact. Never mount the data volume or pass API secrets to web replicas.
3. Run `docker stack deploy -c deploy/web-stack.yml holdfast` from a Swarm manager. The [Caddy example](../deploy/Caddyfile) expects `HOLDFAST_HOST` to be the bare hostname. It routes API and authentication paths to the single backend and other paths to the web service. Use the same frontend build across replicas and maintain compatibility during rolling updates.
4. Check `/readyz` on the replicas and `/api/healthz` on the backend, then test sign-in, file review and live events through the proxy. In staging, test an unhealthy update and verify the previous image is restored with `docker service ps holdfast_web`. A green health probe cannot catch every UI regression.

Keep one authoritative API process. SQLite, session state, rate limits, events and timers currently depend on a single writer. Scaling writes requires transactional shared storage, shared rate limits and events, durable job ownership and concurrency tests. The optional PostgreSQL practice mirror is for reconciliation only.
