#!/usr/bin/env node
// x402 v2 facilitator for the "guarded" scheme on Aevum. POST /verify (read-only: VoP + policy via
// GuardedAccount.check), POST /settle (UserOperation to the QDay bundler), GET /supported.
//   node facilitator.mjs [port=4020]
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { Contract, JsonRpcProvider } from 'ethers';
import { GuardedClient, decode } from '../sdk/userop.mjs';
import { X402_VERSION, SCHEME, NETWORK, PAYEE_VERIFICATION_EXT, b64, checkPayload } from './scheme.mjs';

const dep = JSON.parse(readFileSync(new URL('../deployments/44005.json', import.meta.url)));
const provider = new JsonRpcProvider(dep.rpc, dep.chainId);
const client = new GuardedClient(dep);
const OUTCOME = ['PAID', 'QUEUED', 'REFUSED'];
const REASON = ['NONE', 'ALREADY_PAID', 'SUPPLIER_NOT_ALLOWED', 'NO_MATCH', 'CLOSE_MATCH', 'OVER_PAYMENT_CAP', 'OVER_DAILY_CAP', 'OVER_BUDGET', 'NEW_PAYEE_ADDRESS'];
const VERDICT = ['NO_MATCH', 'CLOSE_MATCH', 'MATCH'];
const snake = (s) => s.toLowerCase();

async function evaluate(payload, reqs) {
  const c = checkPayload(dep, payload, reqs);
  if (!c.ok) return { valid: false, reason: c.reason, payer: c.payer };
  const acct = new Contract(c.payer, ['function check(uint256,address,uint256,bytes32) view returns (uint8,uint8,uint8)'], provider);
  const [o, r, v] = await acct.check(c.call.agentId, c.call.payTo, c.call.amount, c.call.invoiceId);
  const vop = { verdict: VERDICT[v], outcome: OUTCOME[o], reason: REASON[r] };
  // REFUSED is final and free: nothing goes on-chain. QUEUED is valid: settling records it for the human.
  return { valid: OUTCOME[o] !== 'REFUSED', reason: OUTCOME[o] === 'REFUSED' ? `payee_verification_${snake(REASON[r])}` : undefined, payer: c.payer, vop, op: c.op };
}

function send(res, code, body, ext) {
  const h = { 'content-type': 'application/json' };
  if (ext) h['EXTENSION-RESPONSES'] = b64({ [PAYEE_VERIFICATION_EXT]: ext });
  res.writeHead(code, h).end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/supported') {
      return send(res, 200, { kinds: [{ x402Version: X402_VERSION, scheme: SCHEME, network: NETWORK }], extensions: [PAYEE_VERIFICATION_EXT] });
    }
    if (req.method !== 'POST' || !['/verify', '/settle'].includes(req.url)) return send(res, 404, { error: 'not_found' });
    let raw = '';
    for await (const ch of req) raw += ch;
    const { paymentPayload, paymentRequirements } = JSON.parse(raw);
    const e = await evaluate(paymentPayload, paymentRequirements);
    if (req.url === '/verify') {
      return send(res, 200, { isValid: e.valid, ...(e.reason && { invalidReason: e.reason }), payer: e.payer }, e.vop);
    }
    if (!e.valid) return send(res, 200, { success: false, errorReason: e.reason, payer: e.payer, transaction: '', network: NETWORK }, e.vop);
    const rc = await client.sendRpc(e.op);
    const d = decode(rc);
    const paid = rc.success && d.outcome === 'PAID';
    send(res, 200, {
      success: paid,
      ...(!paid && { errorReason: d.outcome === 'QUEUED' ? 'pending_human_approval' : `payee_verification_${snake(d.reason ?? 'failed')}` }),
      payer: e.payer, transaction: rc.receipt.transactionHash, network: NETWORK,
    }, { ...d, userOpHash: rc.userOpHash });
  } catch (err) {
    send(res, 500, { error: 'facilitator_error', message: String(err.shortMessage ?? err.message).slice(0, 300) });
  }
});

const port = Number(process.argv[2] ?? 4020);
server.listen(port, () => console.log(`x402 facilitator (guarded, ${NETWORK}) on http://127.0.0.1:${port}`));
