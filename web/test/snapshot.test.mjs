// The example shown when the testnet is slow must be complete: every panel and every lab invoice has data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const snap = JSON.parse(readFileSync(new URL('../public/snapshot.json', import.meta.url)));

test('snapshot carries every API the page reads', () => {
  for (const k of ['state', 'events', 'pending', 'bench', 'checks', 'receipt', 'recordedAt']) assert.ok(k in snap, k);
  assert.ok(snap.state.dep.supplier && snap.state.dep.explorer && snap.state.policy.perPayment > 0);
  assert.ok(Array.isArray(snap.events) && snap.events.some((e) => e.name === 'InvoiceDecision'));
  assert.ok(Array.isArray(snap.bench) && snap.bench.length);
});

test('snapshot answers the five lab invoices', () => {
  const sup = snap.state.dep.supplier.toLowerCase(), cap = snap.state.policy.perPayment;
  const look = (sup.slice(0, 6) + 'b9497d83eace582295d29b3c6d0875b6' + sup.slice(-4)).toLowerCase();
  const keys = [[sup, cap / 2], [look, cap / 2], ['0x9fb8e15c37f7c288105973a3b5244b3b546e384d', cap / 2], [sup, +(cap * 1.5).toFixed(3)], [sup, +(cap * 5).toFixed(3)]];
  const want = ['PAID', 'QUEUED', 'REFUSED', 'QUEUED', 'REFUSED'];
  keys.forEach(([a, n], i) => assert.equal(snap.checks[`${a}|${n}`]?.outcome, want[i], `${a} ${n}`));
});

test('snapshot links a verdict already recorded on chain', () => {
  assert.match(snap.receipt.tx, /^0x[0-9a-f]{64}$/);
});
