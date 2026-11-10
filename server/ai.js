/*
 * Optional: an AI-written, neutral summary of a dispute's evidence (advisory only — it never decides).
 * Turns on when ANTHROPIC_API_KEY is set. The rule-based evidence review stays the basis for the recommendation.
 */
const SYSTEM = 'You help arbitrators read the evidence in a freelance escrow dispute. Be neutral and factual. ' +
  'Do not decide the case and do not suggest a percentage. In at most 150 words of plain English, give four short bullet lists: ' +
  '"What was agreed", "What was delivered", "Where they disagree", and "Evidence that is missing". Only use the facts provided.';

async function summarise(record, { apiKey, model, fetchFn = fetch }) {
  const res = await fetchFn('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 500, system: SYSTEM, messages: [{ role: 'user', content: 'Dispute record (JSON):\n' + JSON.stringify(record) }] })
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('AI summary failed: ' + ((j.error && j.error.message) || res.status));
  return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
}
module.exports = { summarise };
