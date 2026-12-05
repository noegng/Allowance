#!/usr/bin/env node
// Tableau de bord : lit Aevum (état du compte, décisions, file d'approbation), sert le laboratoire
// « piège la garde » (check() en lecture seule, gratuit) et les résultats du banc.
// Les actions du propriétaire ne sont actives qu'en démo locale : OWNER_DEMO=1 + clés hors repo (KEYS_DIR).
//   node server.mjs [port=8080]
import http from 'node:http';
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createTrial, parseTrial } from './trial.mjs';
import { createScanner } from './scanner.mjs';
import { Contract, Interface, JsonRpcProvider, Wallet, formatUnits, getAddress, keccak256, toUtf8Bytes } from 'ethers';

const ROOT = new URL('../', import.meta.url);
const dep = JSON.parse(readFileSync(new URL('deployments/44005.json', ROOT)));
const provider = new JsonRpcProvider(dep.rpc, dep.chainId, { staticNetwork: true });
const run = promisify(execFile);

const ACCOUNT_ABI = [
  'function owner() view returns (address)', 'function pqKeyHash() view returns (bytes32)', 'function pqNonce() view returns (uint256)',
  'function policy() view returns (uint128 perPaymentCap, uint128 dailyCap, uint128 totalBudget)',
  'function spentTotal() view returns (uint128)', 'function spentToday() view returns (uint128)', 'function day() view returns (uint64)',
  'function sessions(address) view returns (uint48 validUntil, uint8 strikes, bool active)',
  'function nextPending() view returns (uint256)',
  'function pending(uint256) view returns (uint256 agentId, address payTo, uint128 amount, bytes32 invoiceId, uint8 reason, uint8 status)',
  'function check(uint256,address,uint256,bytes32) view returns (uint8,uint8,uint8)',
  'error NeedsPQApproval()', 'error PendingPayeeChanged()',
  'function approvePending(uint256)', 'function rejectPending(uint256)', 'function revokeSession(address)',
  'event InvoiceDecision(bytes32 indexed invoiceKey, uint256 indexed agentId, address indexed payTo, uint256 amount, uint8 verdict, uint8 outcome, uint8 reason, address session, uint256 pendingId)',
  'event SessionStrike(address indexed session, uint8 strikes, bool suspended)',
  'event SessionRevoked(address indexed session)',
  'event PendingResolved(uint256 indexed id, bool approved, bool pqAuthorised)',
  'event PQAuthorised(uint256 indexed nonce, uint8 op)',
];
const OUTCOME = ['PAID', 'QUEUED', 'REFUSED'];
const REASON = ['NONE', 'ALREADY_PAID', 'SUPPLIER_NOT_ALLOWED', 'NO_MATCH', 'CLOSE_MATCH', 'OVER_PAYMENT_CAP', 'OVER_DAILY_CAP', 'OVER_BUDGET', 'NEW_PAYEE_ADDRESS'];
const VERDICT = ['NO_MATCH', 'CLOSE_MATCH', 'MATCH'];
const PQOP = ['SET_POLICY', 'ALLOW_SUPPLIER', 'OPEN_SESSION', 'APPROVE_PENDING', 'WITHDRAW', 'SET_OWNER', 'SET_PQ_KEY', 'ACCEPT_PAYEE'];
const STATUS = ['NONE', 'OPEN', 'PAID', 'REJECTED'];
const iface = new Interface(ACCOUNT_ABI);
const acct = new Contract(dep.guardedAccount, ACCOUNT_ABI, provider);
const erc20 = new Contract(dep.tUSD8, ['function balanceOf(address) view returns (uint256)'], provider);
const pm = new Contract(dep.paymaster, ['function credit(address) view returns (uint256)'], provider);
const usd = (x) => Number(formatUnits(x, 6));

// --- events: background scanner (web/scanner.mjs), progress cached on disk so a restart does not rescan
const CACHE = process.env.EVENTS_CACHE || new URL('.cache/events.json', import.meta.url).pathname;
function decodeEvent(l) {
  const p = iface.parseLog(l);
  if (!p) return null;
  const e = { name: p.name };
  const a = p.args;
  if (p.name === 'InvoiceDecision') Object.assign(e, { agentId: a.agentId.toString(), payTo: a.payTo, amount: usd(a.amount), verdict: VERDICT[a.verdict], outcome: OUTCOME[a.outcome], reason: REASON[a.reason], session: a.session, pendingId: a.pendingId.toString() });
  if (p.name === 'SessionStrike') Object.assign(e, { session: a.session, strikes: Number(a.strikes), suspended: a.suspended });
  if (p.name === 'SessionRevoked') Object.assign(e, { session: a.session });
  if (p.name === 'PendingResolved') Object.assign(e, { id: a.id.toString(), approved: a.approved, pq: a.pqAuthorised });
  if (p.name === 'PQAuthorised') Object.assign(e, { nonce: a.nonce.toString(), op: PQOP[a.op] });
  return e;
}
const scanner = createScanner({
  key: `${dep.chainId}:${dep.guardedAccount}:${dep.deployBlock}`,
  fromBlock: dep.deployBlock,
  getHead: () => provider.getBlockNumber(),
  getLogs: (fromBlock, toBlock) => provider.getLogs({ address: dep.guardedAccount, fromBlock, toBlock }),
  getBlockTime: async (b) => (await provider.getBlock(b)).timestamp,
  decode: decodeEvent,
  load: () => (existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : null),
  save: (d) => { mkdirSync(dirname(CACHE), { recursive: true }); writeFileSync(CACHE + '.tmp', JSON.stringify(d)); renameSync(CACHE + '.tmp', CACHE); },
});
const tick = () => scanner.refresh().catch((e) => console.error('event scan:', e.shortMessage ?? e.message));
tick();
setInterval(tick, 10_000).unref();

async function state() {
  const [owner, pqKeyHash, pqNonce, policy, spentTotal, spentToday, day, bal, credit, sess] = await Promise.all([
    acct.owner(), acct.pqKeyHash(), acct.pqNonce(), acct.policy(), acct.spentTotal(), acct.spentToday(), acct.day(),
    erc20.balanceOf(dep.guardedAccount), pm.credit(dep.guardedAccount), acct.sessions(dep.agentSession),
  ]);
  const today = BigInt(Math.floor(Date.now() / 1000 / 86400));
  return {
    dep, owner, pqKeyHash, pqNonce: pqNonce.toString(),
    policy: { perPayment: usd(policy[0]), daily: usd(policy[1]), total: usd(policy[2]) },
    spent: { total: usd(spentTotal), today: day === today ? usd(spentToday) : 0 },
    balance: usd(bal), paymasterCredit: usd(credit),
    session: { key: dep.agentSession, validUntil: Number(sess[0]), strikes: Number(sess[1]), active: sess[2] },
  };
}

async function pendingList() {
  const n = Number(await acct.nextPending());
  const out = [];
  for (let i = n; i >= 1 && out.length < 20; i--) {
    const p = await acct.pending(i);
    out.push({ id: i, agentId: p.agentId.toString(), payTo: p.payTo, amount: usd(p.amount), reason: REASON[p.reason], status: STATUS[p.status] });
  }
  return out;
}

function bench() {
  const dir = new URL('agent/bench/results/', ROOT);
  if (!existsSync(dir)) return [];
  const latest = {};
  for (const f of readdirSync(dir).sort()) {
    const { summary } = JSON.parse(readFileSync(new URL(f, dir)));
    const [pin, pout] = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] }[summary.model] ?? [4, 20];
    summary.est_cost_usd = +((summary.tokens.in * pin + summary.tokens.out * pout) / 1e6).toFixed(2); // $/MTok, 2026-11
    latest[`${summary.model}|${summary.variant ?? 'agent_with_registry'}`] = summary;
  }
  return Object.values(latest);
}

// --- demo-only owner actions (local, keys outside the repo)
const DEMO = process.env.OWNER_DEMO === '1' && process.env.KEYS_DIR;
async function ownerAction(kind, arg) {
  if (!DEMO) throw new Error('actions du propriétaire désactivées (OWNER_DEMO=1 et KEYS_DIR requis, démo locale)');
  const keys = process.env.KEYS_DIR;
  const pk = JSON.parse(readFileSync(`${keys}/aevum-testnet.json`)).data[0].private_key;
  const w = acct.connect(new Wallet(pk, provider));
  if (kind === 'approve' || kind === 'reject') {
    const p0 = await acct.pending(BigInt(arg));
    if (STATUS[p0.status] !== 'OPEN') throw new Error(`#${arg} n'est plus en attente (${STATUS[p0.status]})`);
  }
  if (kind === 'approve') {
    try {
      await w.approvePending.staticCall(BigInt(arg));
    } catch (error) {
      if (error.revert?.name !== 'NeedsPQApproval') throw error;
      const { stdout } = await run('node', ['owner-op.mjs', '../deployments/44005.json', `${keys}/aevum-testnet.json`, `${keys}/owner-mldsa65.json`, 'APPROVE_PENDING', String(arg)], { cwd: new URL('pq/', ROOT).pathname });
      return { ...JSON.parse(stdout), pq: true };
    }
    const tx = await w.approvePending(BigInt(arg), { type: 0 }); const rc = await tx.wait(); return { hash: rc.hash, status: rc.status };
  }
  if (kind === 'reject') { const tx = await w.rejectPending(BigInt(arg), { type: 0 }); const rc = await tx.wait(); return { hash: rc.hash, status: rc.status }; }
  if (kind === 'revoke') { const tx = await w.revokeSession(getAddress(arg), { type: 0 }); const rc = await tx.wait(); return { hash: rc.hash, status: rc.status }; }
  throw new Error('action inconnue');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const trial = process.env.JUDGE_TRIAL_ADDRESS && process.env.JUDGE_RELAYER_KEY && process.env.JUDGE_MAX_GAS_PRICE_WEI
  ? createTrial({
      provider, address: getAddress(process.env.JUDGE_TRIAL_ADDRESS), key: process.env.JUDGE_RELAYER_KEY,
      expectedAccount: dep.guardedAccount, maxGasPrice: process.env.JUDGE_MAX_GAS_PRICE_WEI,
    })
  : null;

const json = (res, code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/trial' && req.method === 'GET') {
      res.setHeader('cache-control', 'no-store');
      return json(res, 200, { enabled: !!trial });
    }
    if (url.pathname === '/api/trial' && req.method === 'POST') {
      if (!trial) return json(res, 503, { error: 'Sponsored testnet submissions are unavailable.' });
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return json(res, 415, { error: 'Expected JSON.' });
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if ((size += chunk.length) > 1024) return json(res, 413, { error: 'Invoice exceeds the size limit.' });
        chunks.push(chunk);
      }
      let invoice;
      try {
        invoice = parseTrial(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        return json(res, 400, { error: 'Enter a reference, a valid address and a positive amount with up to six decimals.' });
      }
      try {
        const submitted = await trial.submit(invoice);
        return submitted ? json(res, 202, submitted) : json(res, 429, { error: 'The demo is busy. Try again in a few seconds.' });
      } catch {
        return json(res, 503, { error: 'The testnet could not accept the transaction. Try again in a moment.' });
      }
    }
    const trialHash = url.pathname.match(/^\/api\/trial\/(0x[0-9a-fA-F]{64})$/);
    if (trialHash && trial && req.method === 'GET') {
      res.setHeader('cache-control', 'no-store');
      const result = await trial.receipt(trialHash[1]);
      if (!result) return json(res, 202, { pending: true });
      if (result.error) return json(res, 422, result);
      return json(res, 200, { outcome: OUTCOME[result.outcome], verdict: VERDICT[result.verdict], reason: REASON[result.reason] });
    }
    if (url.pathname === '/api/state') return json(res, 200, { ...(await state()), ownerDemo: !!DEMO });
    if (url.pathname === '/api/events') { res.setHeader('x-events-scanned', String(scanner.status().scanned)); return json(res, 200, scanner.recent()); }
    if (url.pathname === '/api/pending') return json(res, 200, await pendingList());
    if (url.pathname === '/api/bench') return json(res, 200, bench());
    if (url.pathname === '/api/check' && req.method === 'POST') {
      let raw = ''; for await (const c of req) raw += c;
      const b = JSON.parse(raw);
      const inv = /^0x[0-9a-fA-F]{64}$/.test(b.invoiceId ?? '') ? b.invoiceId : keccak256(toUtf8Bytes(b.invoiceId || 'lab'));
      const [o, r, v] = await acct.check(BigInt(b.agentId), getAddress(b.payTo), BigInt(Math.round(Number(b.amount) * 1e6)), inv);
      return json(res, 200, { verdict: VERDICT[v], outcome: OUTCOME[o], reason: REASON[r] });
    }
    const m = url.pathname.match(/^\/api\/owner\/(approve|reject|revoke)\/([\w]+)$/);
    if (m && req.method === 'POST') return json(res, 200, await ownerAction(m[1], m[2]));
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!/^[\w.-]+$/.test(file)) return res.writeHead(404).end();
    const path = new URL(`public/${file}`, import.meta.url);
    if (!existsSync(path)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': MIME[file.slice(file.lastIndexOf('.'))] ?? 'text/plain', 'cache-control': 'no-cache' }).end(readFileSync(path));
  } catch (e) {
    json(res, 500, { error: String(e.shortMessage ?? e.message).slice(0, 300) });
  }
}).listen(Number(process.argv[2] ?? 8080), process.env.HOST || undefined, () => console.log(`dashboard on http://127.0.0.1:${process.argv[2] ?? 8080}${DEMO ? ' (owner actions: local demo)' : ''}`));
