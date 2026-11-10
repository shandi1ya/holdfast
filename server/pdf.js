/* A small PDF writer (A4, Helvetica, automatic line wrapping and pages). No libraries needed. */
function latin(s) {
  return String(s == null ? '' : s).replace(/₹/g, 'Rs ').replace(/[—–]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...')
    .replace(/→/g, '->').replace(/[•·]/g, '-').replace(/✓/g, 'v').replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, '?');
}
function esc(s) { return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
function wrapLine(text, size, width) {
  const max = Math.max(10, Math.floor(width / (size * 0.5)));
  const out = [];
  String(text).split('\n').forEach((para) => {
    let line = '';
    para.split(/\s+/).forEach((w) => {
      while (w.length > max) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, max)); w = w.slice(max); }
      if ((line + ' ' + w).trim().length > max) { out.push(line); line = w; } else line = (line ? line + ' ' : '') + w;
    });
    out.push(line);
  });
  return out;
}
// blocks: [{ text, size=10, bold=false, gap=4, color=[r,g,b] }]
function buildPdf(blocks, { title = 'Document' } = {}) {
  const W = 595, H = 842, M = 50, pages = [];
  let ops = [], y = H - M;
  const newPage = () => { if (ops.length) pages.push(ops.join('\n')); ops = []; y = H - M; };
  blocks.forEach((b) => {
    const size = b.size || 10, lead = size * 1.35;
    y -= b.gap == null ? 4 : b.gap;
    wrapLine(latin(b.text), size, W - 2 * M - (b.indent || 0)).forEach((ln) => {
      if (y - lead < M) newPage();
      y -= lead;
      const c = b.color || [0.06, 0.09, 0.16];
      ops.push(`BT /${b.bold ? 'F2' : 'F1'} ${size} Tf ${c.join(' ')} rg ${M + (b.indent || 0)} ${y.toFixed(1)} Td (${esc(ln)}) Tj ET`);
    });
  });
  newPage();
  pages.forEach((p, i) => { pages[i] = p + `\nBT /F1 8 Tf 0.4 0.43 0.5 rg ${M} 30 Td (${esc(latin(title))} - page ${i + 1} of ${pages.length}) Tj ET`; });
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  const kids = [];
  pages.forEach((content, i) => {
    const pid = 5 + i * 2, cid = pid + 1;
    kids.push(pid + ' 0 R');
    objs[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`;
    objs[cid] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  const info = objs.length;
  objs[info] = `<< /Title (${esc(latin(title))}) /Producer (Holdfast) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`;
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) { offsets[i] = Buffer.byteLength(out, 'latin1'); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

const rs = (n) => 'Rs ' + Number(n || 0).toLocaleString('en-IN');
const when = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
function contractPdf(exp) {
  const c = exp.contract, B = [];
  const H1 = (t) => B.push({ text: t, size: 20, bold: true, gap: 0 });
  const H2 = (t) => B.push({ text: t, size: 13, bold: true, gap: 16 });
  const P = (t, o) => B.push(Object.assign({ text: t, size: 10 }, o || {}));
  H1(c.title);
  P('Contract record exported from Holdfast on ' + when(exp.exportedAt) + ' by ' + exp.exportedBy, { color: [0.36, 0.4, 0.47] });
  P('Status: ' + c.status.replace(/_/g, ' ') + '    Total: ' + rs(c.total) + '    Released: ' + rs(c.released) + '    In escrow: ' + rs(c.escrowHeld));
  P('Client: ' + c.client.name + '    Freelancer: ' + (c.freelancer ? c.freelancer.name : (c.invitedEmail || 'none')));
  if (c.description) P(c.description);
  H2('Agreed terms (version ' + (c.termsVersion || 1) + ')');
  P('Freelancer deposit: ' + c.terms.stakePct + '%    Review window: ' + c.terms.reviewDays + ' days    Inactivity limit: ' + c.terms.inactivityDays + ' days    Cancellation fee: ' + c.terms.cancelFeePct + '%');
  P('Terms fingerprint (SHA-256): ' + c.termsHash, { size: 8 });
  (c.agreements || []).forEach((g) => P('Agreed by ' + g.name + ' (' + g.role + ') on ' + when(g.at) + ', version ' + g.version + ', fingerprint ' + g.hash.slice(0, 16) + '...', { size: 9, indent: 10 }));
  H2('Milestones');
  c.milestones.forEach((m, i) => {
    P((i + 1) + '. ' + m.title + ' - ' + rs(m.amount) + ' - ' + m.status.replace(/_/g, ' '), { bold: true, gap: 8 });
    m.checklist.forEach((it) => P((it.confirmed ? '[paid] ' : it.done ? '[done] ' : '[ ] ') + it.text, { indent: 14, size: 9, gap: 1 }));
    if (m.dispute && m.dispute.outcome) P('Dispute outcome: ' + m.dispute.outcome.how + ', ' + m.dispute.outcome.freelancerPct + '% to freelancer', { indent: 14, size: 9 });
  });
  if ((c.changes || []).length) { H2('Changes'); c.changes.forEach((x) => P(when(x.at) + '  ' + x.summary + ' (' + x.outcome + ')', { size: 9 })); }
  H2('Activity log');
  P('Each entry is chained to the previous one with SHA-256. Verification at export: ' + (exp.verification.ok ? 'INTACT (' + exp.verification.entries + ' entries)' : 'BROKEN at entry ' + exp.verification.brokenAt), { bold: true });
  c.log.forEach((e) => { P('#' + e.seq + '  ' + when(e.at) + '  ' + e.actorName + ': ' + e.detail, { size: 9, gap: 3 }); P(e.hash, { size: 7, indent: 14, gap: 0, color: [0.45, 0.48, 0.55] }); });
  return buildPdf(B, { title: 'Holdfast - ' + c.title });
}

module.exports = { buildPdf, contractPdf };
