# Contributing

Thanks for helping with Holdfast.

1. Fork the repository and create a branch from `main`.
2. Run it with `npm start` and make your change. There are no packages to install; Node.js 22.5+ is all you need.
3. Keep it dependency-free: use the Node.js standard library rather than adding npm packages.
4. Escrow rules live in `public/core.js`, which runs on both the server and in the browser. Add a test in `tests/` for any rule you change.
5. Run `npm test` and `npm run security` before opening a pull request. CI runs both too.

Security problems: please report them privately as described in [SECURITY.md](SECURITY.md), not in an issue.
