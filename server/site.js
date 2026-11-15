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

function siteVars(opts) {
  const o = opts || {};
  let email = String(o.contactEmail || DEFAULT_CONTACT_EMAIL).trim();
  if (!/^[^@\s<>"']+@[^@\s<>"']+\.[^@\s<>"']+$/.test(email)) email = '';
  return {
    SITE_URL: String(o.siteUrl || '').replace(/\/+$/, ''),
    ANALYTICS: ['server', 'vercel'].includes(o.analytics) ? o.analytics : 'off',
    CONTACT_EMAIL: esc(email),
    CONTACT_LINK: email
      ? '<a href="mailto:' + esc(email) + '">' + esc(email) + '</a>'
      : '<a href="' + FALLBACK_CONTACT_URL + '" rel="noopener">our GitHub page</a>'
  };
}

function render(text, vars) {
  return String(text).replace(/%(SITE_URL|ANALYTICS|CONTACT_EMAIL|CONTACT_LINK)%/g, (m, k) => vars[k]);
}

module.exports = { siteVars, render, TEMPLATED };
