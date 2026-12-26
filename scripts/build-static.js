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

const staging = env.VERCEL_ENV === 'preview' || env.HOLDFAST_STAGING === 'true';
const siteUrl = env.SITE_URL
  || (env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL : '')
  || (env.VERCEL_URL ? 'https://' + env.VERCEL_URL : '');
const analytics = staging ? 'off' : env.ANALYTICS !== undefined ? env.ANALYTICS : (env.VERCEL ? 'vercel' : 'off');
const googleClientId = staging ? '' : (env.GOOGLE_CLIENT_ID || env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID || '').trim();
if (!staging && (googleClientId || env.REQUIRE_GOOGLE === 'true') && !site.validGoogleId(googleClientId)) {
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

// Only content-addressed public modules receive a long-lived CDN cache policy.
const {createHash}=require('node:crypto');
const chunks=path.join(OUT,'chunks');
fs.mkdirSync(chunks);
const entry=path.join(OUT,'ui.js');
let ui=fs.readFileSync(entry,'utf8');
for (const name of fs.readdirSync(path.join(OUT,'pages'))) {
  if(!name.endsWith('.mjs')) continue;
  const file=path.join(OUT,'pages',name);
  const hash=createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0,20);
  const version=hash+'-'+name;
  const specifier='./pages/'+name;
  if(!ui.includes(specifier)) throw Error('Missing page loader for '+name);
  ui=ui.replaceAll(specifier,'./chunks/'+version);
  fs.renameSync(file,path.join(chunks,version));
}
fs.writeFileSync(entry,ui);
// Fingerprint only public, fully rendered assets. HTML is always revalidated.
const assets=path.join(OUT,'assets');
fs.mkdirSync(assets);
const versions=new Map();
for (const name of ['core.js','ui.js','site.js','theme.js','styles.css','studio.css']) {
  let source=fs.readFileSync(path.join(OUT,name),'utf8');
  if (name==='ui.js') source=source.replaceAll("import('./chunks/","import('../chunks/");
  if (name.endsWith('.css')) source=source.replaceAll('url(guilloche.svg)','url(/guilloche.svg)');
  const hash=createHash('sha256').update(source).digest('hex').slice(0,20);
  const version=hash+'-'+name;
  fs.writeFileSync(path.join(assets,version),source);
  versions.set(name,'/assets/'+version);
}
const webp=!/^(0|off|no|false)$/i.test(env.REVIEW_WEBP || '');
for (const filename of fs.readdirSync(OUT).filter(n=>n.endsWith('.html'))) {
  const file=path.join(OUT,filename);
  const metadata=(staging?'<meta name="hf-stage" content="preview"><meta name="robots" content="noindex,nofollow">':'')+
    (!webp?'<meta name="hf-webp" content="off">':'');
  let html=fs.readFileSync(file,'utf8');
  if (metadata) html=html.replace('</head>',metadata+'\n</head>');
  html=html.replace(/(src|href)="\/?([\w.-]+)"/g,(match,key,name)=>
    versions.has(name)?key+'="'+versions.get(name)+'"':match);
  fs.writeFileSync(file,html);
}
if(staging) fs.writeFileSync(path.join(OUT,'robots.txt'),'User-agent: *\nDisallow: /\n');
fs.writeFileSync(path.join(OUT,'healthz.json'),JSON.stringify({app:'holdfast',ok:true,mode:staging?'preview':'demo'}));

console.log('Built the static demo in ' + path.relative(ROOT, OUT) + ' (' + filled + ' pages filled in).');
console.log('  Site address:  ' + (vars.SITE_URL || 'not set'));
console.log('  Visit counts:  ' + (vars.ANALYTICS === 'vercel' ? 'Vercel Web Analytics (turn it on under Analytics in the Vercel dashboard)' : 'off'));
console.log('  Google sign-in: ' + (vars.GOOGLE_CLIENT_ID ? 'on' : env.GOOGLE_CLIENT_ID ? 'off (GOOGLE_CLIENT_ID does not look like a Google client ID)' : 'off (register the JavaScript origin in Google Cloud, then set GOOGLE_CLIENT_ID and redeploy)'));
console.log('  Contact:       ' + (vars.CONTACT_EMAIL || 'GitHub page (set CONTACT_EMAIL to show an email address)'));
if (!vars.SITE_URL) console.log('  ! SITE_URL is not set, so link previews and the sitemap will not have full addresses.');
