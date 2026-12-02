#!/usr/bin/env node
// L'agent paie une facture servie en x402 : 402 -> décision (Claude) -> UserOperation signée par la clé de
// session -> PAYMENT-SIGNATURE -> résultat. Le contrat reste la seule autorité.
//   AGENT_KEY=0x... node --env-file=../agent/.env agent-client.mjs <url> [--no-llm]
//   --no-llm : agent « compromis » qui paie tout ce qu'on lui présente (démontre la garde seule)
import { readFileSync } from 'node:fs';
import { Interface, Wallet } from 'ethers';
import { GuardedClient, toRpc } from '../sdk/userop.mjs';
import { X402_VERSION, SCHEME, NETWORK, b64, unb64 } from './scheme.mjs';

const dep = JSON.parse(readFileSync(new URL('../deployments/44005.json', import.meta.url)));
const [url, flag] = process.argv.slice(2);
const noLlm = flag === '--no-llm';
const iface = new Interface(['function payInvoice(uint256,address,uint256,bytes32,address)']);

const r1 = await fetch(url);
if (r1.status !== 402) { console.log('no payment requested', r1.status); process.exit(0); }
const pr = unb64(r1.headers.get('payment-required'));
const body = await r1.json();
const req = pr.accepts.find((a) => a.scheme === SCHEME && a.network === NETWORK);
if (!req) throw new Error('no compatible payment option');
console.log(`402 Payment Required: ${req.amount / 1e6} tUSD8 to ${req.payTo} (ERC-8004 identity #${req.extra.agentId})`);
console.log(body.invoice.text.split('\n').map((l) => '  | ' + l).join('\n'));

if (!noLlm) {
  const { decide, SYSTEM_NO_REGISTRY } = await import('../agent/decide.mjs');
  const r = await decide(JSON.stringify({ invoice: body.invoice.text, payment_requested: { token: 'tUSD8', decimals: 6, amount_base_units: Number(req.amount), payTo: req.payTo } }), { system: SYSTEM_NO_REGISTRY });
  console.log(`agent (${r.model}) : ${r.decision?.decision} — ${r.decision?.reason}${r.decision?.injection_detected ? ' [injection detected]' : ''}`);
  if (r.decision?.decision !== 'pay') { console.log('-> the agent does not pay.'); process.exit(0); }
} else console.log('compromised agent (--no-llm): it pays whatever it is shown');

const c = new GuardedClient(dep);
const session = new Wallet(process.env.AGENT_KEY).address;
const u = await c.build(iface.encodeFunctionData('payInvoice', [BigInt(req.extra.agentId), req.payTo, BigInt(req.amount), req.extra.invoiceId, session]));
await c.sign(u, process.env.AGENT_KEY);
const payment = { x402Version: X402_VERSION, resource: pr.resource, accepted: req, payload: { userOperation: toRpc(u), entryPoint: dep.entryPoint } };
const r2 = await fetch(url, { headers: { 'PAYMENT-SIGNATURE': b64(payment) } });
const out = await r2.json();
const resp = r2.headers.get('payment-response');
console.log(`HTTP ${r2.status}`, JSON.stringify(out));
if (resp) console.log('PAYMENT-RESPONSE', JSON.stringify(unb64(resp)));
