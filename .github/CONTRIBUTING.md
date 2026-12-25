# Contributing

Thanks for helping with Holdfast.

1. Fork the repository and create a branch from `main`.
2. Use Node 24, run `npm ci --ignore-scripts`, then `npm start`.
3. Prefer the Node.js standard library. Document and pin necessary dependencies, update the lockfile and run the security checks.
4. Escrow rules live in `public/core.js`, which runs on both the server and in the browser. Add a test in `tests/` for any rule you change.
5. Run `npm test` and `npm run security` before opening a pull request. CI runs both too.

Security problems: please report them privately as described in [SECURITY.md](SECURITY.md), not in an issue.
