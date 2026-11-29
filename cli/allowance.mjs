#!/usr/bin/env node
// allowance : créer et utiliser un compte Allowance sur le testnet Aevum, sans Foundry ni configuration.
import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { id as keccakId } from 'ethers';
import { runInit, loadKeys, loadState, parseUsd, formatUsd } from './core.mjs';
import { aevum, DEP } from './chain.mjs';

const HELP = `allowance: give your AI agent an allowance, not your wallet (Aevum testnet)

  allowance init     [--per 0.10] [--daily 0.50] [--total 1] [--supplier 0 ...] [--no-wait]
                     create your keys and your account, set the limits, allow suppliers, open the agent's session
  allowance fund     <amount> [--gas 0.05]   send tUSD8 from your owner address to the account (+ gas credit)
  allowance status                            limits, spending, balance, payments waiting for you
  allowance check    --to <0x..> --amount <tUSD8> [--supplier 0] [--invoice <id>]   what would happen (free)
  allowance pay      --to <0x..> --amount <tUSD8> [--supplier 0] --invoice <id>     pay as the agent
  allowance approve  <id>       allowance reject <id>        decide on a payment that waits for you
  allowance env                                print the lines your agent needs (.env)

  --name <n>  use another account (default: "default"); keys live in ~/.allowance/<n>/, never in your project.
  Supplier #0 is the demo supplier ACME Hosting, registered in the on-chain directory.`;

const { values: o, positionals: [cmd, ...rest] } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string', default: 'default' },
    per: { type: 'string', default: '0.10' }, daily: { type: 'string', default: '0.50' }, total: { type: 'string', default: '1' },
    supplier: { type: 'string', multiple: true }, 'no-wait': { type: 'boolean', default: false },
    gas: { type: 'string', default: '0.05' }, to: { type: 'string' }, amount: { type: 'string' }, invoice: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

const dir = join(process.env.ALLOWANCE_HOME ?? join(homedir(), '.allowance'), o.name);
const tx = (h) => `${DEP.explorer}/tx/${h}`;
const usd = (v) => `$${formatUsd(v)}`;
const chain = aevum();

function need() {
  const st = loadState(dir);
  if (!st?.account || !st.done.includes('session')) throw new Error(`no account yet for "${o.name}": run  allowance init`);
  return { st, keys: loadKeys(dir) };
}
const query = () => {
  if (!o.to || !o.amount) throw new Error('--to and --amount are required');
  return { agentId: BigInt(o.supplier?.[0] ?? 0), payTo: o.to, amount: parseUsd(o.amount), invoiceId: keccakId(o.invoice ?? `check-${Date.now()}`) };
};

async function main() {
  if (o.help || !cmd) return console.log(HELP);

  if (cmd === 'init') {
    if (existsSync(join(dir, 'account.json'))) console.log(`Resuming the account in ${dir}`);
    const st = await runInit({ dir, chain, noWait: o['no-wait'], opts: { per: o.per, daily: o.daily, total: o.total, suppliers: o.supplier ?? ['0'] } });
    console.log(`\nYour account is ready: ${st.account}`);
    console.log(`  ${DEP.explorer}/address/${st.account}`);
    console.log(`Keys (keep them safe, never commit them): ${dir}`);
    console.log(`Next: put tUSD8 on it with  allowance fund 0.50 , then give your agent the lines from  allowance env`);
    return;
  }

  const { st, keys } = need();
  if (cmd === 'env') {
    console.log(`ALLOWANCE_ACCOUNT=${st.account}\nAGENT_KEY=${keys.agent.privateKey}`);
  } else if (cmd === 'status') {
    const s = await chain.status(st);
    const left = s.session.validUntil ? new Date(Number(s.session.validUntil) * 1000).toISOString().slice(0, 10) : '-';
    console.log(`account  ${st.account}`);
    console.log(`limits   ${usd(s.policy.perPaymentCap)} per invoice · ${usd(s.policy.dailyCap)} a day · ${usd(s.policy.totalBudget)} in total`);
    console.log(`spent    ${usd(s.spentToday)} today · ${usd(s.spentTotal)} in total`);
    console.log(`balance  ${usd(s.balance)} tUSD8 · gas credit ${usd(s.credit)}`);
    console.log(`agent    ${st.agent} · session ${s.session.active ? `open until ${left}` : 'closed'}${s.session.strikes ? ` · ${s.session.strikes} suspicious request(s)` : ''}`);
    console.log(`owner    ${st.owner} · ${(Number(s.ownerGas) / 1e18).toFixed(4)} tQDAY · ${usd(s.ownerUsd)} tUSD8`);
    if (!s.open.length) console.log('waiting  nothing');
    for (const p of s.open) console.log(`waiting  #${p.id}  ${usd(p.amount)} to ${p.payTo} (supplier #${p.agentId}) · ${p.reason}  → allowance approve ${p.id} | allowance reject ${p.id}`);
  } else if (cmd === 'fund') {
    if (!rest[0]) throw new Error('usage: allowance fund <amount> [--gas 0.05]');
    const r = await chain.fund(st, keys, { amount: parseUsd(rest[0]), gas: parseUsd(o.gas) });
    for (const [k, h] of Object.entries(r)) console.log(`${k.padEnd(9)} ${tx(h)}`);
  } else if (cmd === 'check') {
    const r = await chain.check(st, query());
    console.log(`${r.outcome}${r.reason !== 'NONE' ? ` (${r.reason})` : ''} · payee ${r.verdict}`);
  } else if (cmd === 'pay') {
    if (!o.invoice) throw new Error('--invoice is required: each invoice is paid at most once');
    const r = await chain.pay(st, keys, query());
    console.log(`${r.outcome}${r.reason !== 'NONE' ? ` (${r.reason})` : ''} · payee ${r.verdict}${r.outcome === 'QUEUED' ? ` · waiting for you: allowance approve ${r.pendingId}` : ''}`);
    console.log(tx(r.txHash));
  } else if (cmd === 'approve' || cmd === 'reject') {
    if (!rest[0]) throw new Error(`usage: allowance ${cmd} <id>`);
    const r = await chain.resolve(st, keys, rest[0], cmd === 'approve');
    console.log(`${cmd === 'approve' ? 'approved' : 'rejected'} #${rest[0]} · ${tx(r.hash)}`);
  } else {
    console.log(HELP);
    process.exitCode = 2;
  }
}

main().catch((e) => { console.error(`allowance: ${e.shortMessage ?? e.message}`); process.exit(1); });
