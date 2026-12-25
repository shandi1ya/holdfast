#!/usr/bin/env node
/*
 * Builds the static demo: a copy of the "public" folder with the site's address filled in,
 * ready for a static host such as Vercel (see vercel.json). No server is involved; the app
 * then runs in each visitor's browser in demo mode.
 *
 *   node scripts/build-static.js            writes to ./dist
 *   node scripts/build-static.js some/dir   writes somewhere else
 *
 * Settings (all optional, read from the environment):
 *   SITE_URL        the public address, e.g. https://holdfast.example.com
 *                   (on Vercel this is worked out from the project's production domain)
 *   CONTACT_EMAIL   the address shown in the footer, privacy policy and terms
 *   GOOGLE_CLIENT_ID  turns on "Continue with Google" in the demo. This is the public client ID, never the secret.
 *                   In Google Cloud, add the site's address under "Authorized JavaScript origins".
 *   ANALYTICS       "vercel" to load Vercel Web Analytics, "off" for none (default: vercel on Vercel, otherwise off)
 */
const fs = require('fs');
const path = require('path');
require('./vendor');
const site = require('../server/site.js');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'public');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'dist'));
const env = process.env;

if (OUT === ROOT || OUT === SRC || SRC.startsWith(OUT + path.sep)) {
  console.error('Refusing to build into ' + OUT + ': choose an empty folder such as dist.');
  process.exit(1);
}

const siteUrl = env.SITE_URL
  || (env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL : '')
  || (env.VERCEL_URL ? 'https://' + env.VERCEL_URL : '');
const analytics = env.ANALYTICS !== undefined ? env.ANALYTICS : (env.VERCEL ? 'vercel' : 'off');
const googleClientId = (env.GOOGLE_CLIENT_ID || env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID || '').trim();
if ((googleClientId || env.REQUIRE_GOOGLE === 'true') && !site.validGoogleId(googleClientId)) {
  throw new Error('Set GOOGLE_CLIENT_ID to the public Google Web client ID for this origin and redeploy.');
}
const vars = site.siteVars({ siteUrl, analytics, contactEmail: env.CONTACT_EMAIL, googleClientId, mode: 'static' });

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(SRC, OUT, { recursive: true });

let filled = 0;
(function walk(dir) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) { walk(p); continue; }
    if (!site.TEMPLATED.test(p)) continue;
    const before = fs.readFileSync(p, 'utf8');
    const after = site.render(before, vars);
    if (after !== before) { fs.writeFileSync(p, after); filled++; }
  }
})(OUT);

console.log('Built the static demo in ' + path.relative(ROOT, OUT) + ' (' + filled + ' pages filled in).');
console.log('  Site address:  ' + (vars.SITE_URL || 'not set'));
console.log('  Visit counts:  ' + (vars.ANALYTICS === 'vercel' ? 'Vercel Web Analytics (turn it on under Analytics in the Vercel dashboard)' : 'off'));
console.log('  Google sign-in: ' + (vars.GOOGLE_CLIENT_ID ? 'on' : env.GOOGLE_CLIENT_ID ? 'off (GOOGLE_CLIENT_ID does not look like a Google client ID)' : 'off (register the JavaScript origin in Google Cloud, then set GOOGLE_CLIENT_ID and redeploy)'));
console.log('  Contact:       ' + (vars.CONTACT_EMAIL || 'GitHub page (set CONTACT_EMAIL to show an email address)'));
if (!vars.SITE_URL) console.log('  ! SITE_URL is not set, so link previews and the sitemap will not have full addresses.');
