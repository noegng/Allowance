// Logique de `allowance init` sans réseau : montants, plan des étapes, clés locales, exécution reprenable.
// La chaîne est injectée (chain.balance / chain.deploy / chain.ownerOp) : tests avec un faux, CLI avec Aevum.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Wallet } from 'ethers';
import { makeKey } from '../pq/cli.mjs';

export const FAUCET = 'https://faucet.qday.info/en';
export const MIN_GAS = 2n * 10n ** 16n; // 0,02 tQDAY : déploiement (~3M gas) + 3 à 5 opérations ML-DSA-65 (~1,8M chacune) à 1 gwei

export function parseUsd(s) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(s).trim());
  if (!m) throw new Error(`not an amount in tUSD8 (up to 6 decimals): ${s}`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
}

export function formatUsd(v) {
  const n = BigInt(v);
  const f = (n % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${n / 1_000_000n}${f ? '.' + f.padEnd(2, '0') : ''}`;
}

export function initPlan({ per, daily, total, suppliers, agent, validUntil }) {
  const p = parseUsd(per), d = parseUsd(daily), t = parseUsd(total);
  if (p > d) throw new Error('the per-invoice limit is above the daily limit');
  if (d > t) throw new Error('the daily limit is above the total budget');
  if (!suppliers?.length) throw new Error('allow at least one supplier (its ERC-8004 identity id, e.g. --supplier 0)');
  return [
    { id: 'deploy', what: 'deploy your account' },
    { id: 'policy', kind: 'SET_POLICY', args: [p, d, t].map(String), what: `limits: $${formatUsd(p)} per invoice, $${formatUsd(d)} a day, $${formatUsd(t)} in total` },
    ...suppliers.map((s) => ({ id: `supplier:${s}`, kind: 'ALLOW_SUPPLIER', args: [String(s), 'true'], what: `allow supplier #${s}` })),
    { id: 'session', kind: 'OPEN_SESSION', args: [agent, String(validUntil)], what: `open the agent's session until ${new Date(Number(validUntil) * 1000).toISOString().slice(0, 10)}` },
  ];
}

const writeSecret = (f, obj) => writeFileSync(f, JSON.stringify(obj, null, 2), { mode: 0o600, flag: 'wx' });

export function createKeys(dir) {
  if (existsSync(join(dir, 'owner.json'))) throw new Error(`keys already exist in ${dir}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const owner = Wallet.createRandom(), agent = Wallet.createRandom();
  writeSecret(join(dir, 'owner.json'), { address: owner.address, privateKey: owner.privateKey });
  writeSecret(join(dir, 'owner-pq.json'), makeKey());
  writeSecret(join(dir, 'agent.json'), { address: agent.address, privateKey: agent.privateKey });
  return loadKeys(dir);
}

export function loadKeys(dir) {
  const r = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  return { owner: r('owner.json'), pq: r('owner-pq.json'), agent: r('agent.json') };
}

export function loadState(dir) {
  const f = join(dir, 'account.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}

const saveState = (dir, st) => writeFileSync(join(dir, 'account.json'), JSON.stringify(st, null, 2));

/**
 * Crée le compte pas à pas. Chaque étape réussie est notée dans account.json : relancer reprend où on s'est arrêté.
 * @param {{dir: string, chain: object, opts: object, log?: Function, noWait?: boolean, pollMs?: number, now?: number}} a
 */
export async function runInit({ dir, chain, opts, log = console.log, noWait = false, pollMs = 10_000, now = Math.floor(Date.now() / 1000) }) {
  const keys = existsSync(join(dir, 'owner.json')) ? loadKeys(dir) : createKeys(dir);
  let st = loadState(dir) ?? {
    owner: keys.owner.address, agent: keys.agent.address, pqKeyHash: keys.pq.keyHash,
    validUntil: now + 30 * 86400, account: null, done: [], txs: {},
  };
  const plan = initPlan({ ...opts, agent: keys.agent.address, validUntil: st.validUntil });
  saveState(dir, st);

  if (plan.some((s) => !st.done.includes(s.id))) {
    let bal = await chain.balance(keys.owner.address);
    if (bal < MIN_GAS) {
      log(`Your owner address needs a little tQDAY (testnet gas, free): ${keys.owner.address}`);
      log(`Get some at ${FAUCET}, then this continues by itself.`);
      if (noWait) throw new Error(`no tQDAY on ${keys.owner.address} yet: fund it at ${FAUCET} and run init again`);
      while ((bal = await chain.balance(keys.owner.address)) < MIN_GAS) await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  for (const step of plan) {
    if (st.done.includes(step.id)) continue;
    log(`… ${step.what}`);
    if (step.id === 'deploy') {
      const d = await chain.deploy({ owner: keys.owner, pqKeyHash: keys.pq.keyHash });
      st.account = d.address; st.txs.deploy = d.hash;
    } else {
      const r = await chain.ownerOp(st.account, step.kind, step.args, keys);
      if (r.status !== 1) throw new Error(`${step.kind} failed (tx ${r.hash})`);
      st.txs[step.id] = r.hash;
    }
    st.done.push(step.id);
    saveState(dir, st);
  }
  return st;
}

/** Ids of queued payments: GuardedAccount does `pid = ++nextPending`, so 1..nextPending included. */
export const pendingIds = (next) => Array.from({ length: Number(next) }, (_, i) => BigInt(i + 1));
