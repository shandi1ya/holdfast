/*
 * Details the public pages need: the site's address, how visits are counted, and who to contact.
 * The pages in public/ contain markers like %SITE_URL%. The server fills them in when it serves a page,
 * and scripts/build-static.js fills them in when it builds the static demo (Vercel).
 */

// Shown in the footer, privacy policy and terms. Set CONTACT_EMAIL (in .env or on your host) to override.
const DEFAULT_CONTACT_EMAIL = '';
// Where "contact" points while no email is set.
const FALLBACK_CONTACT_URL = 'https://github.com/shandi1ya';

const TEMPLATED = /\.(html|txt|xml|webmanifest)$/;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Only a plain http(s) address is ever written into a page.
function cleanUrl(v) {
  try {
    const u = new URL(String(v || ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return esc(u.origin + u.pathname.replace(/\/+$/, ''));
  } catch (e) { return ''; }
}
// A Google client ID is public (it is not the secret), but it still has to look like one before it goes into a page.
const GOOGLE_ID = /^[0-9]{6,}-[A-Za-z0-9_-]{10,}\.apps\.googleusercontent\.com$/;

function siteVars(opts) {
  const o = opts || {};
  let email = String(o.contactEmail || DEFAULT_CONTACT_EMAIL).trim();
  if (!/^[^@\s<>"']+@[^@\s<>"']+\.[^@\s<>"']+$/.test(email)) email = '';
  return {
    SITE_URL: cleanUrl(o.siteUrl),
    // 'static' tells the app there is no server to ask, so it starts the in-browser demo straight away
    MODE: o.mode === 'static' ? 'static' : 'server',
    GOOGLE_CLIENT_ID: GOOGLE_ID.test(String(o.googleClientId || '').trim()) ? String(o.googleClientId).trim() : '',
    ANALYTICS: ['server', 'vercel'].includes(o.analytics) ? o.analytics : 'off',
    CONTACT_EMAIL: esc(email),
    CONTACT_LINK: email
      ? '<a href="mailto:' + esc(email) + '">' + esc(email) + '</a>'
      : '<a href="' + FALLBACK_CONTACT_URL + '" rel="noopener">our GitHub page</a>'
  };
}

function render(text, vars) {
  return String(text).replace(/%(SITE_URL|ANALYTICS|CONTACT_EMAIL|CONTACT_LINK|GOOGLE_CLIENT_ID|MODE)%/g, (m, k) => vars[k]);
}

module.exports = { validGoogleId: id => GOOGLE_ID.test(id), siteVars, render, TEMPLATED };
