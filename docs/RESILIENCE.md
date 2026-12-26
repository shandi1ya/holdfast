# Holdfast readiness checklist

The Vercel demo runs in the browser with practice money. It has no shared API or database. Server controls apply to the separate Node deployment. See [deployment and recovery](DEPLOY.md) before changing that deployment.

## Browser and API

| Item | Implementation and limits |
|---|---|
| 1. Browser caching | Six fingerprinted public scripts and styles plus four lazy page modules have immutable URLs. Private API reads use no-store. |
| 2. Parallel calls | Independent dashboard, account settings and admin requests use Promise.all. Identity and authorization checks still come first. |
| 3. Virtual scrolling | More than 40 wallet entries use a scrolling window. Show all opens a searchable table of the returned history, up to 200 rows. |
| 4. Duplicate requests | Concurrent server reads of the same path share a promise. A write or sign-in change invalidates it. Mutation IDs protect supported submissions. |
| 5. Recovery | Screen-level retry buttons reload data. Check activity before resubmitting an unconfirmed write. |
| 6–8. Feedback, tokens and contrast | Buttons have pressed and busy states. Shared field, focus and muted colors improve visibility in light and dark themes. |
| 9–11. Navigation | Left, Right, Home and End move between filters or tabs. Enter or Space activates. Reduced-motion mode skips smooth movement. In-memory history restores scroll after rendering and clears at logout. |
| 12–13. CSRF and CSP | Browser writes require the custom header, check supplied origins and reject cross-site fetches. The Node server and Vercel send content security policies. |
| 14. Validation | Shared contract rules reject fractional amounts, invalid deadlines and invalid checklist values. Node enforces these independently of the form. |
| 15. Credential rotation | Holdfast uses opaque sessions without a refresh token. The HTTP server renews browser cookies on password and MFA or passkey changes, retaining the session lifetime. |
| 16–18. Files, recovery links and HTTPS | The server checks decoded size and file signatures before scanning and rechecks before writing. New reset links supersede older ones. Use HTTPS at the production edge and configure proxy trust as described in DEPLOY.md. |
| 21. Retry policy | Transient GET failures get up to two retries with exponential backoff and jitter. Long Retry-After values stop automatic retry. No transport retries for writes. |
| 24–26. Capacity, shutdown and errors | Four upload bodies can be in flight. Slow event streams disconnect for later reconnection. Shutdown stops accepting work, drains HTTP and allows bounded SMTP and snapshot completion. The plain JavaScript app catches page import and render errors without a React dependency. |
| 27. Failed mail | SMTP holds at most 100 jobs in memory and makes up to three attempts. SQLite keeps up to 500 failure records with random ID, time, attempts and category. Admin shows totals. After fixing delivery, request a fresh link. Message bodies and recipients are excluded from this queue. A hard crash can lose pending deliveries. |
| 29. Database changes | Back up first. On startup SQLite applies ordered migrations in a transaction and refuses unknown future versions. Restore the matching pre-upgrade snapshot for rollback. |

## Operational checks

**28. Uptime alerts.** On an independent monitoring host, schedule `npm run uptime` every five minutes. Set `UPTIME_URL` to the full HTTPS URL ending in `/healthz.json` for the static demo or `/api/readyz` for Node. Set `ALERT_WEBHOOK_URL` privately and configure `ALERT_SIGNING_KEY` for a receiver that verifies signatures. Three failed checks produce an error and a nonzero exit. The command can send one alert per failing invocation. Configure deduplication at the receiver and verify delivery during a staged outage. A successful static probe confirms only that the demo health file is served.

**30. Load testing.** Run `npm ci --ignore-scripts`, `node scripts/vendor.js` and `npm run test:load`. This launches a disposable loopback server, creates five contracts and measures 200 reads at concurrency eight across the dashboard, account, wallet and JavaScript bundle. It reports latency, throughput and failures. No external target is accepted. Use a representative staging workload before making capacity decisions.

## Optional infrastructure

These examples require separately provisioned resources. Keep the default single writer until usage measurements justify a different design.

- **19. Autoscaling.** For a self-hosted public web tier, replace the image and origin placeholders in [web-autoscale.yaml](../deploy/web-autoscale.yaml). Use the deployment image pinned by digest, a cluster with CPU metrics and an HTTPS ingress. Route /api and /auth to one Node writer with persistent storage. Only the stateless web tier scales from two to six pods. Verify readiness and scaling in staging.
- **20. Replica reads.** For the optional practice ledger, run [mirror.sql](../deploy/mirror.sql) as the owner and grant a dedicated reader login only holdfast_mirror_reader. Point PRACTICE_REPLICA_URL at a TLS read replica using that login. After import and replication catch-up, compare the same frozen SQLite snapshot with `npm run reconcile -- --verify-replica`. Lag or drift fails the comparison. No balance or authorization decisions read from replicas.
- **22. Object storage.** The existing restic integration supports encrypted copies of verified snapshots and attachments in private object storage. Set RESTIC_REPOSITORY to the provider's S3 repository, follow the off-site recovery procedure and verify a restore. Live downloads still use authorized local files. Primary object storage requires a separate migration and access-control review.
- **23. Partitioning.** For a new, large practice mirror only, run `SET holdfast.partition_mirror = 'on'` in the same database session before applying mirror.sql. This creates four hash partitions by transaction ID. Existing tables are left intact. Measure queries and verify reconciliation before relying on the mirror.
