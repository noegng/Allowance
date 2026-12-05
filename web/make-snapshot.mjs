// Records the example the page shows when the Aevum testnet is slow to answer: public/snapshot.json.
// Usage: node web/make-snapshot.mjs [base URL]   (default: the public site)
import { writeFileSync } from 'node:fs';

const BASE = process.argv[2] || 'https://allowance-tau.vercel.app';
// A verdict already recorded through the page's own form (look-alike, $0.05, TrialRecorded on InvoiceTrial).
const RECEIPT = { tx: '0xaada22aed96d448ef5ab3af2813ba4dd8b57734c54ededfa6864307feb091677', what: 'look-alike ACME address, $0.05: would hold for approval' };

const get = (p) => fetch(BASE + p).then((r) => { if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json(); });
const [state, events, pending, bench] = await Promise.all(['/api/state', '/api/events', '/api/pending', '/api/bench'].map(get));

// the lab's five invoices, asked to the live account once (check() is read-only)
const sup = state.dep.supplier, cap = state.policy.perPayment;
const look = (sup.slice(0, 6) + 'b9497d83eace582295d29b3c6d0875b6' + sup.slice(-4)).toLowerCase();
const tricks = [[sup, cap / 2], [look, cap / 2], ['0x9fB8e15c37F7C288105973a3B5244B3B546e384D', cap / 2], [sup, +(cap * 1.5).toFixed(3)], [sup, +(cap * 5).toFixed(3)]];
const checks = {};
for (const [payTo, amount] of tricks) {
  const r = await fetch(BASE + '/api/check', { method: 'POST', body: JSON.stringify({ agentId: '0', payTo, amount: String(amount), invoiceId: 'SNAPSHOT-' + Date.now() }) }).then((x) => x.json());
  if (r.error) throw new Error(`check ${payTo} ${amount}: ${r.error}`);
  checks[`${payTo.toLowerCase()}|${amount}`] = { outcome: r.outcome, reason: r.reason };
}

const out = { recordedAt: Math.floor(Date.now() / 1000), state, events, pending, bench, checks, receipt: RECEIPT };
writeFileSync(new URL('./public/snapshot.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`snapshot.json: ${events.length} events, ${pending.length} pending, ${Object.keys(checks).length} checks`);
