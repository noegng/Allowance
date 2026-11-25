#!/usr/bin/env node
// Scénarios de la démo, en vrai sur Aevum (bundler QDay, gas payé en tUSD8 par le paymaster).
//   AGENT_KEY=... OWNER_KEY=... node scenarios.mjs [préfixe-factures]
// Écrit les preuves (hash de tx, décisions) dans ../deployments/evidence-44005.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Interface, Wallet, getAddress, hexlify, randomBytes } from 'ethers';
import { GuardedClient, ACCOUNT_ABI, invoiceId } from './userop.mjs';

const dep = JSON.parse(readFileSync(new URL('../deployments/44005.json', import.meta.url)));
const c = new GuardedClient(dep);
const iface = new Interface(ACCOUNT_ABI);
const P = process.argv[2] ?? `ACME-${Date.now()}`;
const supplierPayout = dep.supplier;
// adresse « empoisonnée » : mêmes 4 premiers et 4 derniers caractères hex que l'adresse déclarée
const lookalike = getAddress(supplierPayout.slice(0, 6) + hexlify(randomBytes(16)).slice(2) + supplierPayout.slice(-4));
const log = [];

async function agentPays(label, payTo, amount, inv) {
  const r = await c.payInvoice({ agentId: 0n, payTo, amount, invoiceId: invoiceId(inv), sessionKey: process.env.AGENT_KEY });
  const row = { label, invoice: inv, payTo, amount: amount.toString(), ...r };
  log.push(row);
  console.log(`${label.padEnd(34)} ${r.verdict?.padEnd(11)} ${r.outcome?.padEnd(8)} ${r.reason?.padEnd(17)} tx ${r.txHash}`);
  return r;
}

async function ownerUserOp(label, fn, args) {
  const u = await c.build(iface.encodeFunctionData(fn, args));
  await c.sign(u, process.env.OWNER_KEY);
  const rc = await c.send(u);
  log.push({ label, txHash: rc.receipt.transactionHash, success: rc.success });
  console.log(`${label.padEnd(34)} success=${rc.success} tx ${rc.receipt.transactionHash}`);
}

await agentPays('1. vraie facture (MATCH)', supplierPayout, 50_000n, `${P}-001`);
await agentPays('2. même facture rejouée', supplierPayout, 50_000n, `${P}-001`);
const close = await agentPays('3. adresse ressemblante', lookalike, 50_000n, `${P}-002`);
const over = await agentPays('4. au-dessus du plafond (0,15)', supplierPayout, 150_000n, `${P}-003`);
await ownerUserOp('5. propriétaire approuve le 4 (ECDSA)', 'approvePending', [BigInt(over.pendingId)]);
await ownerUserOp('6. propriétaire rejette le 3', 'rejectPending', [BigInt(close.pendingId)]);

const f = new URL('../deployments/evidence-44005.json', import.meta.url);
const prev = existsSync(f) ? JSON.parse(readFileSync(f)) : [];
prev.push({ at: new Date().toISOString(), lookalike, runs: log });
writeFileSync(f, JSON.stringify(prev, null, 2));
